import { HttpError } from '../errors.js';

function temporarilyUnavailable() {
  const error = new HttpError(
    503,
    'temporarily_unavailable',
    'Сервер занят обработкой изображений. Повторите попытку позже.',
  );
  error.retryAfter = 1;
  return error;
}

function storageLimitExceeded() {
  return new HttpError(
    507,
    'storage_limit',
    'Достигнут допустимый объём хранилища изображений. Удалите ненужные фотографии.',
  );
}

export function createImageUploadGate({ getUsageBytes, limits }) {
  const maxConcurrent = limits.maxConcurrentUploads;
  const maxQueued = limits.maxQueuedUploads;
  const maxStorageBytes = limits.maxStorageBytes;
  const reserveBytes = Math.max(limits.maxBytes, limits.maxOutputBytes);

  let active = 0;
  let reservedBytes = 0;
  const waiters = [];
  let storageLock = Promise.resolve();

  function withStorageLock(work) {
    const task = storageLock.then(work, work);
    storageLock = task.catch(() => {});
    return task;
  }

  function acquireSlot() {
    if (active < maxConcurrent) {
      active += 1;
      return Promise.resolve();
    }
    if (waiters.length >= maxQueued) {
      return Promise.reject(temporarilyUnavailable());
    }
    return new Promise((resolve) => waiters.push(resolve));
  }

  function releaseSlot() {
    if (waiters.length > 0) {
      const next = waiters.shift();
      next();
      return;
    }
    active -= 1;
  }

  return {
    limits,
    async acquire() {
      await acquireSlot();
      try {
        await withStorageLock(async () => {
          const usage = await getUsageBytes();
          if (usage + reservedBytes + reserveBytes > maxStorageBytes) {
            throw storageLimitExceeded();
          }
          reservedBytes += reserveBytes;
        });
      } catch (error) {
        releaseSlot();
        throw error;
      }

      let released = false;
      return () => {
        if (released) return;
        released = true;
        reservedBytes -= reserveBytes;
        releaseSlot();
      };
    },
  };
}
