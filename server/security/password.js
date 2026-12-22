import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const passwordPolicy = Object.freeze({
  minCharacters: 12,
  maxUtf8Bytes: 128,
});

export const scryptDefaults = Object.freeze({
  N: 131072,
  r: 8,
  p: 1,
  keyLength: 64,
  saltLength: 16,
  maxmem: 256 * 1024 * 1024,
});

const allowedStoredParameters = Object.freeze({
  minN: 16384,
  maxN: 131072,
  r: 8,
  p: 1,
  keyLength: 64,
  saltLength: 16,
  maxmem: scryptDefaults.maxmem,
});

const base64urlPattern = /^[A-Za-z0-9_-]+$/;

export class PasswordBusyError extends Error {
  constructor() {
    super('Password hashing is busy.');
    this.name = 'PasswordBusyError';
  }
}

export function passwordProblem(password) {
  if (typeof password !== 'string') return 'Пароль должен быть строкой.';
  if ([...password].length < passwordPolicy.minCharacters) {
    return `Пароль должен содержать не менее ${passwordPolicy.minCharacters} символов.`;
  }
  if (Buffer.byteLength(password, 'utf8') > passwordPolicy.maxUtf8Bytes) {
    return `Пароль не должен превышать ${passwordPolicy.maxUtf8Bytes} байт UTF-8.`;
  }
  return null;
}

function parseStoredHash(value) {
  if (typeof value !== 'string') return null;
  const parts = value.split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt') return null;
  const fields = parts[1].split(',').map((part) => part.split('='));
  if (fields.length !== 3 || fields.some((field) => field.length !== 2)) return null;
  const params = Object.fromEntries(fields);
  if (Object.keys(params).length !== 3 ||
      !Object.hasOwn(params, 'N') || !Object.hasOwn(params, 'r') || !Object.hasOwn(params, 'p')) return null;
  const N = Number(params.N);
  const r = Number(params.r);
  const p = Number(params.p);
  if (!/^\d+$/.test(params.N) || !/^\d+$/.test(params.r) || !/^\d+$/.test(params.p)) return null;
  if (!Number.isInteger(N) || N < allowedStoredParameters.minN || N > allowedStoredParameters.maxN ||
      (N & (N - 1)) !== 0 || r !== allowedStoredParameters.r || p !== allowedStoredParameters.p) return null;
  const [saltText, hashText] = [parts[2], parts[3]];
  if (!base64urlPattern.test(saltText) || !base64urlPattern.test(hashText)) return null;
  const salt = Buffer.from(saltText, 'base64url');
  const hash = Buffer.from(hashText, 'base64url');
  if (salt.length !== allowedStoredParameters.saltLength ||
      hash.length !== allowedStoredParameters.keyLength) return null;
  return { N, r, p, salt, hash };
}

function scryptAsync(password, salt, keyLength, options) {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export function createPasswordHasher({
  params = scryptDefaults,
  maxActive = 2,
  maxQueue = 8,
  nowBytes = randomBytes,
} = {}) {
  let active = 0;
  const queue = [];

  function next() {
    if (active >= maxActive || queue.length === 0) return;
    const task = queue.shift();
    task();
  }

  function withSlot(operation) {
    return new Promise((resolve, reject) => {
      const run = () => {
        active += 1;
        Promise.resolve()
          .then(operation)
          .then((value) => {
            active -= 1;
            next();
            resolve(value);
          }, (error) => {
            active -= 1;
            next();
            reject(error);
          });
      };
      if (active < maxActive) run();
      else if (queue.length < maxQueue) queue.push(run);
      else reject(new PasswordBusyError());
    });
  }

  function formatHash(N, r, p, salt, hash) {
    return `scrypt$N=${N},r=${r},p=${p}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
  }

  function hash(password) {
    const salt = nowBytes(params.saltLength);
    return withSlot(() => scryptAsync(password, salt, params.keyLength, {
      N: params.N, r: params.r, p: params.p, maxmem: params.maxmem,
    })).then((key) => formatHash(params.N, params.r, params.p, salt, key));
  }

  function verify(password, storedHash) {
    const parsed = parseStoredHash(storedHash);
    if (!parsed) return Promise.resolve({ valid: false, needsRehash: false });
    return withSlot(() => scryptAsync(password, parsed.salt, parsed.hash.length, {
      N: parsed.N, r: parsed.r, p: parsed.p, maxmem: allowedStoredParameters.maxmem,
    })).then((key) => ({
      valid: timingSafeEqual(key, parsed.hash),
      needsRehash: parsed.N !== params.N || parsed.r !== params.r || parsed.p !== params.p ||
        parsed.hash.length !== params.keyLength,
    }));
  }

  function verifyDummy(password) {
    const salt = Buffer.alloc(params.saltLength, 0);
    const expected = Buffer.alloc(params.keyLength, 0);
    return withSlot(() => scryptAsync(password, salt, params.keyLength, {
      N: params.N, r: params.r, p: params.p, maxmem: params.maxmem,
    })).then((key) => {
      timingSafeEqual(key, expected);
      return false;
    });
  }

  return { hash, verify, verifyDummy };
}

export const passwordHasher = createPasswordHasher();
