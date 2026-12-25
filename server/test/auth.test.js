import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { readConfig } from '../config.js';
import { adminRepository } from '../db/admins.js';
import { initializeDatabase, openDatabase } from '../db/database.js';
import { adminCookieName, AdminExistsError, createAuthService } from '../services/auth.js';
import { parseCookies } from '../security/cookies.js';
import { createLoginLimiter } from '../security/login-limiter.js';
import {
  createPasswordHasher,
  passwordHasher,
  PasswordBusyError,
  passwordProblem,
  scryptDefaults,
} from '../security/password.js';
import { sha256 } from '../security/tokens.js';
import { normalizeEmail, validateLogin, validateNewAdmin } from '../validation/auth.js';
import { fixture } from './fixture.js';

const appOrigin = 'http://127.0.0.1:3000';
const email = 'admin@example.invalid';
const password = 'корректный длинный пароль';
let cachedHash;

function fastHasher() {
  return createPasswordHasher({ params: { ...scryptDefaults, N: 16384, maxmem: 64 * 1024 * 1024 } });
}

async function adminHash() {
  if (!cachedHash) cachedHash = await passwordHasher.hash(password);
  return cachedHash;
}

async function createAdmin(db, { adminEmail = email, adminPassword = password, passwordHash } = {}) {
  const hash = passwordHash ?? await adminHash();
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO admins (id, email, password_hash, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, adminEmail, hash, createdAt, createdAt);
  return { id, email: adminEmail };
}

async function authFixture(t, auth = {}) {
  return fixture(t, {
    frontend: null,
    auth: { cookieSecure: false, appOrigin, ...auth },
  });
}

function sessionCookie(response) {
  const cookies = response.headers.getSetCookie();
  const header = cookies.find((item) => item.startsWith(`${adminCookieName}=`));
  assert.ok(header, 'Set-Cookie сессии должен присутствовать');
  return { header, pair: header.split(';')[0], value: header.split(';')[0].split('=')[1] };
}

async function request(url, path, {
  method = 'GET', body, cookie, origin = appOrigin, csrf, headers = {},
} = {}) {
  const requestHeaders = { ...headers };
  if (origin !== null) requestHeaders.Origin = origin;
  if (cookie) requestHeaders.Cookie = cookie;
  if (csrf) requestHeaders['X-CSRF-Token'] = csrf;
  if (body !== undefined) requestHeaders['Content-Type'] ??= 'application/json';
  return fetch(`${url}/api/admin${path}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function login(url, credentials = { email, password }, options = {}) {
  return request(url, '/auth/login', {
    method: 'POST',
    body: { email, password, ...credentials },
    origin: options.origin === undefined ? appOrigin : options.origin,
    headers: options.headers,
    cookie: options.cookie,
  });
}

test('migration 003 applies once, preserves existing data and does not seed an admin', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'karkas-legacy-'));
  const path = join(directory, 'legacy.sqlite');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const legacy = new DatabaseSync(path);
  try {
    legacy.exec(`CREATE TABLE schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ) STRICT`);
    for (const filename of ['001-initial.sql', '002-updated-at-triggers.sql']) {
      legacy.exec(await readFile(new URL(`../db/migrations/${filename}`, import.meta.url), 'utf8'));
      legacy.prepare('INSERT INTO schema_migrations (filename) VALUES (?)').run(filename);
    }
    legacy.prepare('INSERT INTO categories (id, slug, name, position) VALUES (?, ?, ?, ?)')
      .run('legacy-cat', 'legacy-cat', 'Старая категория', 0);
  } finally {
    legacy.close();
  }
  const db = openDatabase(path);
  try {
    const migrations = db.prepare('SELECT filename FROM schema_migrations ORDER BY filename').all()
      .map(({ filename }) => filename);
    assert.deepEqual(migrations, [
      '001-initial.sql', '002-updated-at-triggers.sql', '003-admin-auth.sql',
      '004-admin-panel.sql', '005-requests-cursor-indexes.sql',
    ]);
    assert.equal(db.prepare('SELECT name FROM categories WHERE id = ?').get('legacy-cat').name, 'Старая категория');
    assert.equal(db.prepare('SELECT count(*) AS total FROM admins').get().total, 0);
    assert.equal(db.prepare('SELECT count(*) AS total FROM admin_sessions').get().total, 0);
    initializeDatabase(db);
    assert.equal(db.prepare('SELECT count(*) AS total FROM schema_migrations').get().total, 5);
  } finally {
    db.close();
  }
});

test('password hashing uses scrypt N=2^17 with validation, unique salts and rehash detection', async () => {
  assert.equal(scryptDefaults.N, 131072);
  assert.equal(scryptDefaults.r, 8);
  assert.equal(scryptDefaults.p, 1);
  assert.ok(scryptDefaults.maxmem > 128 * scryptDefaults.N * scryptDefaults.r);
  assert.notEqual(passwordProblem('короткий'), null);
  assert.notEqual(passwordProblem('a'.repeat(11)), null);
  assert.equal(passwordProblem('a'.repeat(12)), null);
  assert.equal(passwordProblem('😀'.repeat(12)), null);
  assert.equal(passwordProblem('я'.repeat(64)), null);
  assert.notEqual(passwordProblem('я'.repeat(65)), null);
  assert.equal(passwordProblem('a'.repeat(128)), null);
  assert.notEqual(passwordProblem('a'.repeat(129)), null);

  const first = await passwordHasher.hash(password);
  const second = await passwordHasher.hash(password);
  assert.match(first, /^scrypt\$N=131072,r=8,p=1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
  assert.notEqual(first, second);
  assert.equal((await passwordHasher.verify(password, first)).valid, true);
  assert.equal((await passwordHasher.verify(password, first)).needsRehash, false);
  assert.equal((await passwordHasher.verify('неверный длинный пароль', first)).valid, false);

  const fast = createPasswordHasher({ params: { ...scryptDefaults, N: 16384, maxmem: 64 * 1024 * 1024 } });
  const oldHash = await fast.hash(password);
  const oldCheck = await passwordHasher.verify(password, oldHash);
  assert.equal(oldCheck.valid, true);
  assert.equal(oldCheck.needsRehash, true);

  const [prefix, , saltPart, hashPart] = first.split('$');
  for (const invalid of [
    'not-a-hash',
    `${prefix}$N=262144,r=8,p=1$${saltPart}$${hashPart}`,
    `${prefix}$N=8192,r=8,p=1$${saltPart}$${hashPart}`,
    `${prefix}$N=131072,r=16,p=1$${saltPart}$${hashPart}`,
    `${prefix}$N=131072,r=8,p=2$${saltPart}$${hashPart}`,
    `${prefix}$N=100000,r=8,p=1$${saltPart}$${hashPart}`,
    `${prefix}$N=131072,r=8,p=1$short$${hashPart}`,
    `${prefix}$N=131072,r=8,p=1$${saltPart}$short`,
    `${prefix}$N=131072,r=8,p=1$${saltPart}$${hashPart}=`,
    `bcrypt$N=131072,r=8,p=1$${saltPart}$${hashPart}`,
  ]) {
    const result = await passwordHasher.verify(password, invalid);
    assert.deepEqual(result, { valid: false, needsRehash: false }, invalid);
  }
});

test('password crypto limits concurrent work and bounded queue rejects overflow', async () => {
  const hasher = createPasswordHasher({
    params: { ...scryptDefaults, N: 16384, maxmem: 64 * 1024 * 1024 },
    maxActive: 1,
    maxQueue: 1,
  });
  const first = hasher.hash('длинный пароль один');
  const second = hasher.hash('длинный пароль два');
  await assert.rejects(hasher.hash('длинный пароль три'), PasswordBusyError);
  const results = await Promise.all([first, second]);
  assert.equal(results.length, 2);
});

test('login limiter reserves synchronously, resets on success and bounds storage', () => {
  let current = 1_000;
  const limiter = createLoginLimiter({
    now: () => current, windowMs: 1_000, maxByIp: 1, maxByEmail: 1, maxEntries: 2,
  });
  assert.equal(limiter.reserve('ip-1', 'a@example.invalid').allowed, true);
  const blocked = limiter.reserve('ip-1', 'a@example.invalid');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterMs > 0);
  limiter.reset('ip-1', 'a@example.invalid');
  assert.equal(limiter.reserve('ip-1', 'a@example.invalid').allowed, true);

  current += 1_000;
  assert.equal(limiter.reserve('ip-2', 'b@example.invalid').allowed, true);
  assert.equal(limiter.reserve('ip-3', 'c@example.invalid').allowed, true);
  assert.ok(limiter.sizes().ip <= 2);
  assert.ok(limiter.sizes().email <= 2);
  assert.equal(limiter.reserve('ip-3', 'c@example.invalid').allowed, false);
});

test('login limiter evicts the oldest entries when full and removes expired ones', () => {
  let current = 0;
  const limiter = createLoginLimiter({
    now: () => current, windowMs: 1_000, maxByIp: 1, maxByEmail: 1, maxEntries: 2,
  });
  assert.equal(limiter.reserve('ip-1', 'a@example.invalid').allowed, true);
  assert.equal(limiter.reserve('ip-2', 'b@example.invalid').allowed, true);
  assert.equal(limiter.reserve('ip-3', 'c@example.invalid').allowed, true);
  assert.deepEqual(limiter.sizes(), { ip: 2, email: 2 });
  assert.equal(limiter.reserve('ip-1', 'd@example.invalid').allowed, true);
  assert.deepEqual(limiter.sizes(), { ip: 2, email: 2 });

  current = 5_000;
  assert.equal(limiter.reserve('ip-4', 'e@example.invalid').allowed, true);
  assert.deepEqual(limiter.sizes(), { ip: 1, email: 1 });
});

test('cookie parsing ignores malformed pairs and does not pollute prototypes', () => {
  const parsed = parseCookies(
    '__proto__=polluted; constructor=shadow; karkas_admin_session=first; '
      + 'karkas_admin_session=second; empty; =value; quoted="value"; broken=%E0%A4%A',
  );
  assert.equal(Object.getPrototypeOf(parsed), null);
  assert.equal(Object.hasOwn(parsed, '__proto__'), true);
  assert.equal(parsed.__proto__, 'polluted');
  assert.equal(parsed.constructor, 'shadow');
  assert.equal(parsed.karkas_admin_session, 'first');
  assert.equal(parsed.empty, undefined);
  assert.equal(parsed.quoted, 'value');
  assert.equal(parsed.broken, '%E0%A4%A');
  assert.equal(({}).polluted, undefined);
  assert.equal(Object.getPrototypeOf(parseCookies(null)), null);
});

test('auth validation normalizes email and rejects malformed or extra input', () => {
  assert.equal(normalizeEmail('  Admin@Example.Invalid '), 'admin@example.invalid');
  for (const invalid of [
    null, 42, '', 'no-at', 'a b@c.d', 'a@b', 'a@b.c\u0000', `${'a'.repeat(252)}@b.c`,
  ]) {
    assert.equal(normalizeEmail(invalid), null, String(invalid));
  }
  assert.throws(() => validateNewAdmin({ email: 'bad', password }), /e-mail/);
  assert.throws(() => validateNewAdmin({ email, password: 'короткий' }), /не менее/);
  assert.deepEqual(validateNewAdmin({ email: ' A@B.C ', password }), {
    email: 'a@b.c', password,
  });
  for (const body of [
    { email, password, extra: true }, [email, password], { email, password: '' },
    { email, password: 'я'.repeat(65) }, { email: 1, password }, { email },
  ]) {
    assert.throws(() => validateLogin(body), (error) =>
      error.status === 400 && error.code === 'invalid_input');
  }
  assert.deepEqual(validateLogin({ email: ' A@B.C ', password: 'x' }), {
    email: 'a@b.c', password: 'x',
  });
});

test('first administrator is created once through service and CLI', async (t) => {
  const f = await authFixture(t);
  const auth = createAuthService({ repository: adminRepository(f.db) });
  const created = await auth.createFirstAdmin({ email: '  Admin@Example.Invalid ', password });
  assert.equal(created.email, 'admin@example.invalid');
  await assert.rejects(auth.createFirstAdmin({ email: 'second@example.invalid', password }), AdminExistsError);
  const stored = f.db.prepare('SELECT email, password_hash AS passwordHash FROM admins').get();
  assert.equal(stored.email, 'admin@example.invalid');
  assert.notEqual(stored.passwordHash, password);
  assert.match(stored.passwordHash, /^scrypt\$N=131072,r=8,p=1\$/);

  const directory = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  const dbPath = join(directory, 'cli.sqlite');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const runCli = (args, input) => new Promise((resolve) => {
    const child = spawn(process.execPath, ['server/scripts/create-admin.js', ...args], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_PATH: dbPath },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(`${input}\n`);
  });
  const firstRun = await runCli(['--email', 'cli@example.invalid'], password);
  assert.equal(firstRun.code, 0, firstRun.stderr);
  assert.match(firstRun.stdout, /cli@example\.invalid/);
  assert.doesNotMatch(`${firstRun.stdout}${firstRun.stderr}`, new RegExp(password));
  const secondRun = await runCli(['--email', 'other@example.invalid'], password);
  assert.notEqual(secondRun.code, 0);
  assert.match(secondRun.stderr, /уже существует/i);
  const cliDb = openDatabase(dbPath);
  try {
    assert.equal(cliDb.prepare('SELECT email FROM admins').get().email, 'cli@example.invalid');
  } finally {
    cliDb.close();
  }
});

test('login issues HttpOnly session cookie, stores token hash and restores CSRF token after reload', async (t) => {
  const f = await authFixture(t);
  await createAdmin(f.db);
  const response = await login(f.url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.equal(typeof body.admin.id, 'string');
  assert.equal(body.admin.email, email);
  assert.equal(typeof body.csrfToken, 'string');
  assert.equal(JSON.stringify(body).includes(password), false);
  assert.equal(JSON.stringify(body).includes('passwordHash'), false);
  const cookie = sessionCookie(response);
  assert.match(cookie.value, /^[A-Za-z0-9_-]{43}$/);
  assert.match(cookie.header, /HttpOnly/i);
  assert.match(cookie.header, /SameSite=Lax/i);
  assert.match(cookie.header, /Path=\//i);
  assert.match(cookie.header, /Max-Age=43200/i);
  assert.equal(/;\s*Secure/i.test(cookie.header), false);
  assert.equal(/;\s*Domain=/i.test(cookie.header), false);
  assert.equal(cookie.value.includes(body.csrfToken), false);
  assert.equal(JSON.stringify(body).includes(cookie.value), false);

  const session = f.db.prepare('SELECT token_hash AS tokenHash, csrf_token AS csrfToken FROM admin_sessions').get();
  assert.equal(session.tokenHash, sha256(cookie.value));
  assert.notEqual(session.tokenHash, cookie.value);
  assert.equal(session.csrfToken, body.csrfToken);

  const beforeCheck = f.db.prepare(`
    SELECT created_at AS createdAt, expires_at AS expiresAt FROM admin_sessions WHERE token_hash = ?
  `).get(session.tokenHash);
  const sessionResponse = await request(f.url, '/auth/session', { cookie: cookie.pair });
  assert.equal(sessionResponse.status, 200);
  const sessionBody = await sessionResponse.json();
  assert.equal(sessionBody.csrfToken, body.csrfToken);
  assert.deepEqual(sessionBody.admin, body.admin);
  assert.equal(JSON.stringify(sessionBody).includes(cookie.value), false);
  const afterCheck = f.db.prepare(`
    SELECT created_at AS createdAt, expires_at AS expiresAt FROM admin_sessions WHERE token_hash = ?
  `).get(session.tokenHash);
  assert.deepEqual(afterCheck, beforeCheck, 'Проверка сессии не должна продлевать её срок');

  await f.stop();
  await f.start();
  const afterRestart = await request(f.url, '/auth/session', { cookie: cookie.pair });
  assert.equal(afterRestart.status, 200);
  assert.equal((await afterRestart.json()).csrfToken, body.csrfToken);

  const secondLogin = await login(f.url, { email, password }, { cookie: cookie.pair });
  assert.equal(secondLogin.status, 200);
  const secondBody = await secondLogin.json();
  const secondCookie = sessionCookie(secondLogin);
  assert.notEqual(secondCookie.value, cookie.value);
  assert.equal((await request(f.url, '/auth/session', { cookie: cookie.pair })).status, 401);
  assert.equal((await request(f.url, '/auth/session', { cookie: secondCookie.pair })).status, 200);
  assert.equal((await request(f.url, '/auth/logout', {
    method: 'POST', cookie: secondCookie.pair, csrf: body.csrfToken,
  })).status, 403);
  assert.equal((await request(f.url, '/auth/session', { cookie: secondCookie.pair })).status, 200);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM admin_sessions').get().total, 1);
  assert.equal((await request(f.url, '/auth/logout', {
    method: 'POST', cookie: secondCookie.pair, csrf: secondBody.csrfToken,
  })).status, 204);
});

test('secure cookie flag is configurable and origin must match trusted application origin', async (t) => {
  const secureFixture = await authFixture(t, { cookieSecure: true });
  await createAdmin(secureFixture.db);
  const secureLogin = await login(secureFixture.url);
  assert.equal(secureLogin.status, 200);
  const secureCookie = sessionCookie(secureLogin);
  assert.match(secureCookie.header, /;\s*Secure/i);
  const secureBody = await secureLogin.json();
  const secureLogout = await request(secureFixture.url, '/auth/logout', {
    method: 'POST', cookie: secureCookie.pair, csrf: secureBody.csrfToken,
  });
  assert.equal(secureLogout.status, 204);
  const clearedSecure = secureLogout.headers.getSetCookie().find((item) =>
    item.startsWith(`${adminCookieName}=`));
  assert.ok(clearedSecure);
  assert.match(clearedSecure, /;\s*Secure/i);
  assert.match(clearedSecure, /Path=\//i);
  assert.equal(/;\s*Domain=/i.test(clearedSecure), false);

  for (const origin of [null, 'https://evil.example', 'http://127.0.0.1:3001']) {
    const response = await login(secureFixture.url, {}, { origin });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error.code, 'forbidden');
  }
  const formResponse = await fetch(`${secureFixture.url}/api/admin/auth/login`, {
    method: 'POST',
    headers: { Origin: appOrigin, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `email=${encodeURIComponent(email)}&password=${encodeURIComponent(password)}`,
  });
  assert.equal(formResponse.status, 415);
});

test('login returns generic errors, limits guessing and resets counters on success', async (t) => {
  const f = await authFixture(t);
  await createAdmin(f.db);
  const wrong = await login(f.url, { password: 'неверный длинный пароль' });
  assert.equal(wrong.status, 401);
  const wrongBody = await wrong.json();
  assert.equal(wrongBody.error.code, 'invalid_credentials');
  const unknown = await login(f.url, { email: 'nobody@example.invalid' });
  assert.equal(unknown.status, 401);
  assert.deepEqual(await unknown.json(), wrongBody);

  const limitedEmail = 'guess@example.invalid';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await login(f.url, { email: limitedEmail });
    assert.equal(response.status, 401);
  }
  const limited = await login(f.url, { email: limitedEmail });
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).error.code, 'rate_limited');
  assert.ok(Number(limited.headers.get('retry-after')) > 0);

  const resetFixture = await authFixture(t);
  await createAdmin(resetFixture.db);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.equal((await login(resetFixture.url, { password: 'неверный длинный пароль' })).status, 401);
  }
  assert.equal((await login(resetFixture.url)).status, 200);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.equal((await login(resetFixture.url, { password: 'неверный длинный пароль' })).status, 401);
  }
});

test('protected routes require session, CSRF token and matching origin; logout revokes session', async (t) => {
  const f = await authFixture(t);
  await createAdmin(f.db);
  for (const path of ['/overview', '/auth/session']) {
    const response = await request(f.url, path);
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error.code, 'unauthenticated');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  const loginResponse = await login(f.url);
  const cookie = sessionCookie(loginResponse);
  const { csrfToken } = await loginResponse.json();

  const overview = await request(f.url, '/overview', { cookie: cookie.pair });
  assert.equal(overview.status, 200);
  assert.deepEqual(await overview.json(), {
    mode: 'server',
    sections: [],
    counts: {
      categories: 3, products: 6, visibleProducts: 6, hiddenProducts: 0, requests: 0, newRequests: 0,
    },
    recentRequests: [],
  });

  assert.equal((await request(f.url, '/auth/logout', { method: 'POST', cookie: cookie.pair })).status, 403);
  assert.equal((await request(f.url, '/auth/logout', {
    method: 'POST', cookie: cookie.pair, csrf: 'wrong-token', origin: appOrigin,
  })).status, 403);
  assert.equal((await request(f.url, '/auth/logout', {
    method: 'POST', cookie: cookie.pair, csrf: csrfToken, origin: 'https://evil.example',
  })).status, 403);
  const missingOrigin = await fetch(`${f.url}/api/admin/auth/logout`, {
    method: 'POST',
    headers: { Cookie: cookie.pair, 'X-CSRF-Token': csrfToken },
  });
  assert.equal(missingOrigin.status, 403);

  const logout = await request(f.url, '/auth/logout', {
    method: 'POST', cookie: cookie.pair, csrf: csrfToken,
  });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.getSetCookie().join(';'), /Expires=Thu, 01 Jan 1970|Max-Age=0/i);
  assert.equal((await request(f.url, '/auth/session', { cookie: cookie.pair })).status, 401);
  assert.equal((await request(f.url, '/overview', { cookie: cookie.pair })).status, 401);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM admin_sessions').get().total, 0);
  assert.equal((await request(f.url, '/overview', { cookie: `${adminCookieName}=broken` })).status, 401);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM admin_sessions').get().total, 0);
});

test('expired sessions are rejected and removed; unknown admin routes do not bypass protection', async (t) => {
  const f = await authFixture(t);
  await createAdmin(f.db);
  const loginResponse = await login(f.url);
  const cookie = sessionCookie(loginResponse);
  const { csrfToken } = await loginResponse.json();
  f.db.prepare('UPDATE admin_sessions SET created_at = ?, expires_at = ? WHERE token_hash = ?')
    .run('1999-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z', sha256(cookie.value));
  assert.equal((await request(f.url, '/auth/session', { cookie: cookie.pair })).status, 401);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM admin_sessions').get().total, 0);

  const freshLogin = await login(f.url);
  const freshCookie = sessionCookie(freshLogin);
  const freshCsrf = (await freshLogin.json()).csrfToken;
  const missing = await request(f.url, '/does-not-exist');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('cache-control'), 'no-store');
  assert.equal((await request(f.url, '/does-not-exist', { cookie: freshCookie.pair })).status, 404);
  const overview = await request(f.url, '/overview', { cookie: freshCookie.pair });
  assert.equal(overview.status, 200);
  assert.equal((await request(f.url, '/overview', {
    method: 'POST', cookie: freshCookie.pair, csrf: freshCsrf, body: {},
  })).status, 404);
  assert.equal((await fetch(`${f.url}/api/categories`)).status, 200);
});

test('login rehashes passwords stored with older allowed parameters', async (t) => {
  const f = await authFixture(t);
  const fast = createPasswordHasher({ params: { ...scryptDefaults, N: 16384, maxmem: 64 * 1024 * 1024 } });
  const oldHash = await fast.hash(password);
  assert.match(oldHash, /^scrypt\$N=16384,/);
  await createAdmin(f.db, { passwordHash: oldHash });
  assert.equal((await login(f.url)).status, 200);
  const updated = f.db.prepare('SELECT password_hash AS passwordHash FROM admins').get().passwordHash;
  assert.match(updated, /^scrypt\$N=131072,r=8,p=1\$/);
  assert.equal((await passwordHasher.verify(password, updated)).valid, true);
});

test('parallel login attempts reserve limits before verification and failures do not restore counters', async (t) => {
  const f = await authFixture(t);
  await createAdmin(f.db, { passwordHash: 'x'.repeat(20) });
  const resolvers = [];
  const hasher = {
    hash: async () => { throw new Error('hash should not run'); },
    verify: () => new Promise((resolve) => { resolvers.push(resolve); }),
    verifyDummy: () => new Promise((resolve) => { resolvers.push(() => resolve(false)); }),
  };
  const limiter = createLoginLimiter({
    now: () => 1_000, windowMs: 60_000, maxByIp: 10, maxByEmail: 2,
  });
  const auth = createAuthService({
    repository: adminRepository(f.db),
    hasher,
    limiter,
    now: () => new Date('2026-01-01T00:00:00.000Z'),
  });
  const attempt = (passwordValue) => auth.login({
    body: { email, password: passwordValue }, ip: '203.0.113.10', existingToken: null,
  });

  const first = attempt('длинный пароль один');
  const second = attempt('длинный пароль два');
  assert.equal(resolvers.length, 2);
  await assert.rejects(attempt('длинный пароль три'), (error) =>
    error.status === 429 && error.code === 'rate_limited' && error.retryAfter > 0);

  resolvers.shift()({ valid: true, needsRehash: false });
  assert.equal((await first).admin.email, email);
  resolvers.shift()({ valid: false, needsRehash: false });
  await assert.rejects(second, (error) =>
    error.status === 401 && error.code === 'invalid_credentials');

  const fourth = attempt('длинный пароль четыре');
  const fifth = attempt('длинный пароль пять');
  assert.equal(resolvers.length, 2, 'Неуспешная параллельная попытка не должна восстанавливать счётчики');
  for (const resolver of resolvers.splice(0)) resolver({ valid: false, needsRehash: false });
  await assert.rejects(fourth, (error) => error.status === 401);
  await assert.rejects(fifth, (error) => error.status === 401);
});

test('http parallel login requests cannot exceed IP and email limits', async (t) => {
  const sharedLimiter = createLoginLimiter({ maxEntries: 4 });
  const f = await authFixture(t, { hasher: fastHasher(), limiter: sharedLimiter });
  const sameEmail = await Promise.all(Array.from({ length: 8 }, (_, index) =>
    login(f.url, { email: 'parallel@example.invalid', password: `неверный пароль ${index}` })
      .then(async (response) => ({
        status: response.status,
        retryAfter: response.headers.get('retry-after'),
        body: await response.json(),
      }))));
  assert.deepEqual(sameEmail.map(({ status }) => status).sort(),
    [401, 401, 401, 401, 401, 429, 429, 429]);
  for (const result of sameEmail) {
    if (result.status === 401) assert.equal(result.body.error.code, 'invalid_credentials');
    else {
      assert.equal(result.body.error.code, 'rate_limited');
      assert.ok(Number(result.retryAfter) > 0);
    }
  }
  assert.ok(sharedLimiter.sizes().email <= 4);
  assert.ok(sharedLimiter.sizes().ip <= 4);

  const ipLimiter = createLoginLimiter({ maxEntries: 4 });
  const other = await authFixture(t, { hasher: fastHasher(), limiter: ipLimiter });
  const distinctEmails = await Promise.all(Array.from({ length: 12 }, (_, index) =>
    login(other.url, { email: `parallel-${index}@example.invalid`, password: 'неверный пароль' })
      .then(async (response) => ({
        status: response.status,
        retryAfter: response.headers.get('retry-after'),
        body: await response.json(),
      }))));
  assert.deepEqual(distinctEmails.map(({ status }) => status).sort(),
    [...Array(10).fill(401), 429, 429]);
  for (const result of distinctEmails) {
    if (result.status === 401) assert.equal(result.body.error.code, 'invalid_credentials');
    else {
      assert.equal(result.body.error.code, 'rate_limited');
      assert.ok(Number(result.retryAfter) > 0);
    }
  }
  assert.deepEqual(ipLimiter.sizes(), { ip: 1, email: 4 });
});

test('busy password hashing maps to 503 with Retry-After', async (t) => {
  let release;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  let calls = 0;
  const hasher = {
    hash: async () => { throw new Error('hash should not run'); },
    verify: async () => ({ valid: false, needsRehash: false }),
    verifyDummy: () => {
      calls += 1;
      if (calls === 1) {
        markStarted();
        return new Promise((resolve) => { release = () => resolve(false); });
      }
      return Promise.reject(new PasswordBusyError());
    },
  };
  const f = await authFixture(t, { hasher });
  const firstPromise = login(f.url, { email: 'busy-one@example.invalid' });
  try {
    await started;
    const busy = await login(f.url, { email: 'busy-two@example.invalid' });
    assert.equal(busy.status, 503);
    assert.equal(busy.headers.get('retry-after'), '1');
    assert.equal((await busy.json()).error.code, 'temporarily_unavailable');
  } finally {
    release?.();
    await firstPromise.catch(() => {});
  }
  const first = await firstPromise;
  assert.equal(first.status, 401);
  assert.equal((await first.json()).error.code, 'invalid_credentials');
});

test('unsafe admin routes require trusted Origin and logout checks preserve the session', async (t) => {
  const hasher = fastHasher();
  const f = await authFixture(t, { hasher });
  await createAdmin(f.db, { passwordHash: await hasher.hash(password) });

  for (const headers of [{}, { Origin: 'https://evil.example' }, { Origin: appOrigin }]) {
    const response = await fetch(`${f.url}/api/admin/does-not-exist`, { method: 'POST', headers });
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, 'not_found');
  }
  assert.equal((await request(f.url, '/does-not-exist')).status, 404);

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const response = await login(f.url, {}, { origin: 'https://evil.example' });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error.code, 'forbidden');
  }
  const loginResponse = await login(f.url);
  assert.equal(loginResponse.status, 200);
  const cookie = sessionCookie(loginResponse);
  const { csrfToken } = await loginResponse.json();

  const invalidLogoutCases = [
    { cookie: cookie.pair, origin: appOrigin },
    { cookie: cookie.pair, csrf: 'wrong-csrf-token', origin: appOrigin },
    { cookie: cookie.pair, csrf: csrfToken, origin: 'https://evil.example' },
  ];
  for (const options of invalidLogoutCases) {
    const response = await request(f.url, '/auth/logout', { method: 'POST', ...options });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error.code,
      options.origin === appOrigin ? 'invalid_csrf' : 'forbidden');
    assert.equal((await request(f.url, '/overview', { cookie: cookie.pair })).status, 200);
  }
  const noSession = await request(f.url, '/auth/logout', { method: 'POST' });
  assert.equal(noSession.status, 401);
  assert.equal((await noSession.json()).error.code, 'unauthenticated');
  const logout = await request(f.url, '/auth/logout', {
    method: 'POST', cookie: cookie.pair, csrf: csrfToken,
  });
  assert.equal(logout.status, 204);
  assert.equal((await request(f.url, '/overview', { cookie: cookie.pair })).status, 401);
});

test('login validates JSON input and body limits without leaking secrets or consuming attempts', async (t) => {
  const hasher = fastHasher();
  const f = await authFixture(t, { hasher });
  await createAdmin(f.db, { passwordHash: await hasher.hash(password) });

  const invalidBodies = [
    {}, [], null, { email, password, extra: true }, { email: 1, password },
    { email, password: 1 }, { email: 'not-an-email', password }, { email, password: '' },
    { email, password: 'я'.repeat(65) }, { email: `${'a'.repeat(252)}@b.c`, password },
  ];
  for (const body of invalidBodies) {
    const response = await request(f.url, '/auth/login', { method: 'POST', body });
    assert.equal(response.status, 400, JSON.stringify(body));
    const payload = await response.json();
    assert.equal(payload.error.code, 'invalid_input');
    const text = JSON.stringify(payload);
    assert.equal(text.includes(password), false);
    assert.equal(text.includes('scrypt$'), false);
  }

  const malformed = await fetch(`${f.url}/api/admin/auth/login`, {
    method: 'POST',
    headers: { Origin: appOrigin, 'Content-Type': 'application/json' },
    body: `{"email":"${email}","password":"секрет-пароль"`,
  });
  assert.equal(malformed.status, 400);
  const malformedText = await malformed.text();
  assert.equal(malformedText.includes('секрет-пароль'), false);
  assert.equal(malformedText.includes('scrypt$'), false);

  const form = await fetch(`${f.url}/api/admin/auth/login`, {
    method: 'POST',
    headers: { Origin: appOrigin, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `email=${encodeURIComponent(email)}&password=${encodeURIComponent(password)}`,
  });
  assert.equal(form.status, 415);
  assert.equal((await form.json()).error.code, 'unsupported_media_type');

  const compressed = await fetch(`${f.url}/api/admin/auth/login`, {
    method: 'POST',
    headers: {
      Origin: appOrigin, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip',
    },
    body: gzipSync(Buffer.from(JSON.stringify({ email, password }))),
  });
  assert.equal(compressed.status, 415);
  assert.equal((await compressed.json()).error.code, 'unsupported_media_type');

  const large = await request(f.url, '/auth/login', {
    method: 'POST',
    body: { email, password, padding: 'a'.repeat(9_000) },
  });
  assert.equal(large.status, 413);
  assert.equal((await large.json()).error.code, 'body_too_large');

  const ok = await login(f.url);
  assert.equal(ok.status, 200);
  assert.equal(JSON.stringify(await ok.json()).includes(password), false);
});

test('session cookies clear on logout and invalid or expired sessions without sliding expiry', async (t) => {
  const hasher = fastHasher();
  const f = await authFixture(t, { hasher });
  await createAdmin(f.db, { passwordHash: await hasher.hash(password) });

  const loginResponse = await login(f.url);
  assert.equal(loginResponse.status, 200);
  const cookie = sessionCookie(loginResponse);
  const { csrfToken } = await loginResponse.json();
  const logout = await request(f.url, '/auth/logout', {
    method: 'POST', cookie: cookie.pair, csrf: csrfToken,
  });
  assert.equal(logout.status, 204);
  const cleared = logout.headers.getSetCookie().find((item) =>
    item.startsWith(`${adminCookieName}=`));
  assert.ok(cleared);
  assert.match(cleared, /Path=\//i);
  assert.match(cleared, /HttpOnly/i);
  assert.match(cleared, /SameSite=Lax/i);
  assert.match(cleared, /Max-Age=0|Expires=Thu, 01 Jan 1970/i);
  assert.equal(/;\s*Domain=/i.test(cleared), false);

  const secondLogin = await login(f.url);
  assert.equal(secondLogin.status, 200);
  const secondCookie = sessionCookie(secondLogin);
  f.db.prepare('UPDATE admin_sessions SET created_at = ?, expires_at = ? WHERE token_hash = ?')
    .run('1999-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z', sha256(secondCookie.value));
  const expired = await request(f.url, '/overview', { cookie: secondCookie.pair });
  assert.equal(expired.status, 401);
  const expiredCleared = expired.headers.getSetCookie().find((item) =>
    item.startsWith(`${adminCookieName}=`));
  assert.ok(expiredCleared);
  assert.match(expiredCleared, /Path=\//i);
  assert.match(expiredCleared, /HttpOnly/i);
  assert.match(expiredCleared, /SameSite=Lax/i);
  assert.match(expiredCleared, /Max-Age=0|Expires=Thu, 01 Jan 1970/i);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM admin_sessions').get().total, 0);

  const broken = await request(f.url, '/overview', { cookie: `${adminCookieName}=broken` });
  assert.equal(broken.status, 401);
  const brokenCleared = broken.headers.getSetCookie().find((item) =>
    item.startsWith(`${adminCookieName}=`));
  assert.ok(brokenCleared);
  assert.match(brokenCleared, /Path=\//i);
  assert.match(brokenCleared, /HttpOnly/i);
  assert.match(brokenCleared, /SameSite=Lax/i);
});

test('sessions stay independent and failed login keeps the existing session', async (t) => {
  const hasher = fastHasher();
  const f = await authFixture(t, { hasher });
  await createAdmin(f.db, { passwordHash: await hasher.hash(password) });

  const firstLogin = await login(f.url);
  assert.equal(firstLogin.status, 200);
  const firstCookie = sessionCookie(firstLogin);
  const firstBody = await firstLogin.json();

  const failed = await login(f.url, { password: 'неверный длинный пароль' }, { cookie: firstCookie.pair });
  assert.equal(failed.status, 401);
  const stillValid = await request(f.url, '/auth/session', { cookie: firstCookie.pair });
  assert.equal(stillValid.status, 200);
  assert.equal((await stillValid.json()).csrfToken, firstBody.csrfToken);

  const secondLogin = await login(f.url);
  assert.equal(secondLogin.status, 200);
  const secondCookie = sessionCookie(secondLogin);
  const secondBody = await secondLogin.json();
  assert.notEqual(secondCookie.value, firstCookie.value);
  assert.notEqual(secondBody.csrfToken, firstBody.csrfToken);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM admin_sessions').get().total, 2);

  assert.equal((await request(f.url, '/auth/logout', {
    method: 'POST', cookie: secondCookie.pair, csrf: firstBody.csrfToken,
  })).status, 403);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM admin_sessions').get().total, 2);

  assert.equal((await request(f.url, '/auth/logout', {
    method: 'POST', cookie: firstCookie.pair, csrf: firstBody.csrfToken,
  })).status, 204);
  assert.equal((await request(f.url, '/auth/session', { cookie: firstCookie.pair })).status, 401);
  assert.equal((await request(f.url, '/overview', { cookie: secondCookie.pair })).status, 200);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM admin_sessions').get().total, 1);
});

test('deleting an administrator cascades sessions and invalidates its cookie', async (t) => {
  const hasher = fastHasher();
  const f = await authFixture(t, { hasher });
  const admin = await createAdmin(f.db, { passwordHash: await hasher.hash(password) });
  const loginResponse = await login(f.url);
  assert.equal(loginResponse.status, 200);
  const cookie = sessionCookie(loginResponse);

  f.db.prepare('DELETE FROM admins WHERE id = ?').run(admin.id);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM admin_sessions').get().total, 0);
  const overview = await request(f.url, '/overview', { cookie: cookie.pair });
  assert.equal(overview.status, 401);
  assert.equal((await overview.json()).error.code, 'unauthenticated');
  assert.ok(overview.headers.getSetCookie().some((item) => item.startsWith(`${adminCookieName}=`)));
  const retry = await login(f.url);
  assert.equal(retry.status, 401);
  assert.equal((await retry.json()).error.code, 'invalid_credentials');
});

test('login limiter shares the normalized email counter and keeps a fixed window', async (t) => {
  let current = 0;
  const limiter = createLoginLimiter({
    now: () => current, windowMs: 1_000, maxByIp: 10, maxByEmail: 1,
  });
  assert.equal(limiter.reserve('203.0.113.20', 'admin@example.invalid').allowed, true);
  current = 400;
  const blocked = limiter.reserve('203.0.113.20', 'admin@example.invalid');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterMs, 600);
  current = 700;
  assert.equal(limiter.reserve('203.0.113.20', 'admin@example.invalid').retryAfterMs, 300);
  current = 1_000;
  assert.equal(limiter.reserve('203.0.113.20', 'admin@example.invalid').allowed, true);

  const hasher = fastHasher();
  const f = await authFixture(t, { hasher });
  await createAdmin(f.db, { passwordHash: await hasher.hash(password) });
  const wrongPassword = 'неверный длинный пароль';
  for (const variant of [
    email, ' ADMIN@Example.Invalid ', 'Admin@Example.Invalid',
    'admin@EXAMPLE.invalid', 'ADMIN@example.invalid',
  ]) {
    const response = await login(f.url, { email: variant, password: wrongPassword });
    assert.equal(response.status, 401);
  }
  const limited = await login(f.url, { email: 'ADMIN@EXAMPLE.INVALID', password: wrongPassword });
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).error.code, 'rate_limited');
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});

test('configuration requires secure cookies outside local development and validates trusted origin', () => {
  const local = readConfig({ PORT: '3100' });
  assert.equal(local.databasePath.endsWith(join('var', 'karkas.sqlite')), true);
  assert.equal(local.cookieSecure, false);
  assert.equal(local.appOrigin, 'http://127.0.0.1:3100');

  const publicConfig = readConfig({ HOST: '0.0.0.0', APP_ORIGIN: 'https://admin.example.invalid' });
  assert.equal(publicConfig.cookieSecure, true);
  assert.equal(publicConfig.appOrigin, 'https://admin.example.invalid');
  assert.throws(() => readConfig({ HOST: '0.0.0.0' }), /APP_ORIGIN/);
  assert.throws(() => readConfig({ HOST: '0.0.0.0', ADMIN_COOKIE_SECURE: 'false' }), /ADMIN_COOKIE_SECURE/);
  assert.throws(() => readConfig({ NODE_ENV: 'production', ADMIN_COOKIE_SECURE: 'false' }), /ADMIN_COOKIE_SECURE/);
  assert.equal(readConfig({ NODE_ENV: 'production' }).cookieSecure, true);
  assert.equal(readConfig({ ADMIN_COOKIE_SECURE: 'true' }).cookieSecure, true);
  assert.equal(readConfig({ HOST: 'localhost', ADMIN_COOKIE_SECURE: 'false' }).cookieSecure, false);
  assert.equal(readConfig({ HOST: 'localhost', PORT: '3100' }).appOrigin, 'http://localhost:3100');
  assert.equal(readConfig({ HOST: 'localhost', NODE_ENV: 'production' }).cookieSecure, true);
  assert.equal(readConfig({ HOST: '::1', PORT: '3100' }).appOrigin, 'http://[::1]:3100');
  assert.equal(readConfig({ APP_ORIGIN: 'https://admin.example.invalid/' }).appOrigin,
    'https://admin.example.invalid');
  assert.throws(() => readConfig({
    HOST: 'localhost', NODE_ENV: 'production', ADMIN_COOKIE_SECURE: 'false',
  }), /ADMIN_COOKIE_SECURE/);
  assert.throws(() => readConfig({ ADMIN_COOKIE_SECURE: 'yes' }), /ADMIN_COOKIE_SECURE/);
  assert.throws(() => readConfig({ APP_ORIGIN: 'https://example.invalid/path' }), /APP_ORIGIN/);
  assert.throws(() => readConfig({ APP_ORIGIN: 'ftp://example.invalid' }), /APP_ORIGIN/);
  assert.throws(() => readConfig({ APP_ORIGIN: 'https://user:pass@example.invalid' }), /APP_ORIGIN/);
  assert.throws(() => readConfig({ APP_ORIGIN: 'https://example.invalid/?query=1' }), /APP_ORIGIN/);
  assert.throws(() => readConfig({ APP_ORIGIN: 'https://example.invalid/#hash' }), /APP_ORIGIN/);
  assert.throws(() => readConfig({
    HOST: '0.0.0.0', APP_ORIGIN: 'https://admin.example.invalid', ADMIN_COOKIE_SECURE: 'false',
  }), /ADMIN_COOKIE_SECURE/);
});
