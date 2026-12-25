import { AdminError } from './admin-contract.js';
import { categories, products } from './catalog-seed.js';

const databaseName = 'karkas-demo';
const storeName = 'state';
const stateKey = 'demo';
const listeners = new Set();
let connection;
let channel;

function initialState(generation = 0) {
  return structuredClone({
    generation,
    categories,
    products: products.map((product) => ({ ...product, updatedAt: product.createdAt })),
    requests: [],
  });
}

function storageError(error) {
  if (error?.name === 'QuotaExceededError') {
    return new AdminError('В браузере закончилось место для демоданных. Удалите лишние фотографии или сбросьте демоданные.', {
      code: 'storage_quota',
    });
  }
  return new AdminError('Не удалось открыть или сохранить демоданные. Проверьте доступ браузера к локальному хранилищу.', {
    code: 'storage_unavailable',
  });
}

function openDatabase() {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    let upgradeError;
    request.onupgradeneeded = () => {
      const transaction = request.transaction;
      transaction.onerror = (event) => { upgradeError ??= event.target.error; };
      transaction.onabort = () => { upgradeError = transaction.error ?? upgradeError; };
      try {
        request.result.createObjectStore(storeName).put(initialState(), stateKey);
      } catch (error) {
        upgradeError = error;
        transaction.abort();
      }
    };
    request.onerror = () => reject(upgradeError ?? request.error);
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        connection = undefined;
      };
      database.onclose = () => { connection = undefined; };
      resolve(database);
    };
  }).catch((error) => {
    connection = undefined;
    throw storageError(error);
  });
  return connection;
}

async function transact(mode, operation) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    let transaction;
    let store;
    let request;
    try {
      transaction = database.transaction(storeName, mode);
      store = transaction.objectStore(storeName);
      request = store.get(stateKey);
    } catch (error) {
      transaction?.abort();
      reject(storageError(error));
      return;
    }
    let result;
    let failure;
    let requestError;
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = (event) => { requestError ??= event.target.error; };
    transaction.onabort = () => reject(failure ?? storageError(transaction.error ?? requestError));

    function abortWith(error) {
      failure = error;
      transaction.abort();
    }

    request.onsuccess = () => {
      const state = request.result ?? initialState();
      // Records saved before generation tracking belong to the initial generation.
      state.generation ??= 0;
      try {
        result = operation(state);
      } catch (error) {
        abortWith(error);
        return;
      }
      if (mode === 'readwrite') {
        try {
          store.put(state, stateKey);
        } catch (error) {
          abortWith(storageError(error));
        }
      }
    };
  });
}

function notify(change) {
  for (const listener of listeners) listener(change);
}

function getChannel() {
  if (channel === undefined) {
    try {
      channel = new BroadcastChannel(databaseName);
      channel.onmessage = ({ data }) => notify(data);
    } catch {
      channel = null;
    }
  }
  return channel;
}

export function subscribeDemo(listener) {
  getChannel();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function readDemo(operation) {
  return transact('readonly', operation);
}

export function getDemoGeneration() {
  return readDemo(({ generation }) => generation);
}

export async function writeDemo(change, generation, operation) {
  const result = await transact('readwrite', (state) => {
    if (state.generation !== generation) {
      throw new AdminError('Демоданные были сброшены. Обновите страницу и повторите действие.', {
        code: 'demo_generation_conflict', status: 409,
      });
    }
    return operation(state);
  });
  try {
    getChannel()?.postMessage(change);
  } catch {
    // Cross-tab notification is independent of the committed write.
  }
  notify(change);
  return result;
}

export function resetDemo({ generation } = {}) {
  return writeDemo('reset', generation, (state) => { Object.assign(state, initialState(generation + 1)); });
}

export function demoId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),
    (byte) => byte.toString(16).padStart(2, '0')).join('');
}
