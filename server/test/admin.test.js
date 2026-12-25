import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import sharp from 'sharp';
import { testContact } from '../../src/data/requests.js';
import { readConfig } from '../config.js';
import { adminCatalogRepository } from '../db/admin-catalog.js';
import { adminRequestCountSql, adminRequestListSql } from '../db/admin-requests.js';
import { adminRouter } from '../routes/admin.js';
import { adminCookieName } from '../services/auth.js';
import { adminCatalogService } from '../services/admin-catalog.js';
import {
  createImageStore, imageLimits, imageRecovery, parseWebp,
} from '../services/image-store.js';
import { createImageUploadGate } from '../services/image-upload-gate.js';
import { passwordHasher } from '../security/password.js';
import { initializeDatabase, openDatabase } from '../db/database.js';
import { fixture } from './fixture.js';

const appOrigin = 'http://127.0.0.1:3000';
const adminEmail = 'admin@example.invalid';
const adminPassword = 'длинный пароль администратора';
let passwordHash;

async function hash() {
  if (!passwordHash) passwordHash = await passwordHasher.hash(adminPassword);
  return passwordHash;
}

async function createAdmin(db) {
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO admins (id, email, password_hash, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, adminEmail, await hash(), createdAt, createdAt);
  return id;
}

async function request(url, path, {
  method = 'GET', body, cookie, csrf, origin = appOrigin, headers = {},
} = {}) {
  const requestHeaders = { Origin: origin, ...headers };
  if (origin === null) delete requestHeaders.Origin;
  if (cookie) requestHeaders.Cookie = cookie;
  if (csrf) requestHeaders['X-CSRF-Token'] = csrf;
  if (body !== undefined) requestHeaders['Content-Type'] ??= 'application/json';
  const hasRawBody = Buffer.isBuffer(body) || body instanceof Uint8Array;
  return fetch(`${url}/api/admin${path}`, {
    method,
    headers: requestHeaders,
    body: body === undefined
      ? undefined
      : hasRawBody || typeof body === 'string'
        ? body
        : JSON.stringify(body),
  });
}

async function adminFixture(t, options = {}) {
  const f = await fixture(t, {
    frontend: null,
    auth: { cookieSecure: false, appOrigin },
    ...options,
  });
  await createAdmin(f.db);
  const response = await request(f.url, '/auth/login', {
    method: 'POST',
    body: { email: adminEmail, password: adminPassword },
  });
  assert.equal(response.status, 200);
  const cookieHeader = response.headers.getSetCookie()
    .find((header) => header.startsWith(`${adminCookieName}=`));
  assert.ok(cookieHeader, 'cookie сессии должен быть установлен');
  const { csrfToken } = await response.json();
  return {
    ...f,
    get db() { return f.db; },
    get url() { return f.url; },
    get app() { return f.app; },
    cookie: cookieHeader.split(';')[0],
    csrf: csrfToken,
    admin: (options) => request(f.url, options.path, {
      ...options,
      cookie: options.cookie ?? cookieHeader.split(';')[0],
      csrf: Object.hasOwn(options, 'csrf') ? options.csrf : csrfToken,
    }),
  };
}

const productInput = (categoryId = 'category-built') => ({
  name: 'Новый шкаф',
  categoryId,
  description: 'Описание нового шкафа для проверки.',
  priceFrom: 125000,
  dimensions: { width: 2000, height: 2400, depth: 600 },
  materialCodes: ['ldsp', 'mdf'],
  specifications: [
    { name: 'Фасад', value: 'ЛДСП' },
    { name: 'Фурнитура', value: 'Blum' },
  ],
  visible: false,
});

async function createProduct(admin, overrides = {}) {
  const response = await admin({ path: '/products', method: 'POST', body: { ...productInput(), ...overrides } });
  if (response.status !== 201) {
    throw new Error(`Не удалось создать товар: ${response.status} ${await response.text()}`);
  }
  return response.json();
}

test('migration 004 upgrades legacy requests with status, indexes and updated_at trigger', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'karkas-legacy-'));
  const path = join(directory, 'legacy.sqlite');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const legacy = new DatabaseSync(path);
  try {
    legacy.exec(`CREATE TABLE schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ) STRICT`);
    for (const filename of ['001-initial.sql', '002-updated-at-triggers.sql', '003-admin-auth.sql']) {
      legacy.exec(await readFile(new URL(`../db/migrations/${filename}`, import.meta.url), 'utf8'));
      legacy.prepare('INSERT INTO schema_migrations (filename) VALUES (?)').run(filename);
    }
    legacy.prepare('INSERT INTO categories (id, slug, name, position) VALUES (?, ?, ?, ?)')
      .run('legacy-cat', 'legacy-cat', 'Старая категория', 0);
    legacy.prepare(`INSERT INTO products (
        id, slug, category_id, name, description, price_from,
        width_mm, height_mm, depth_mm, material_codes_json, visible
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('legacy-product', 'legacy-product', 'legacy-cat', 'Старый товар', 'Описание', 100000,
        1000, 2000, 500, '["ldsp"]', 1);
    legacy.prepare(`INSERT INTO requests (
        id, version, topic, contact_kind, contact_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run('legacy-request', 1, 'measurement', 'test', 'preview@example.invalid',
        '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
  } finally {
    legacy.close();
  }

  const db = openDatabase(path);
  try {
    assert.deepEqual(
      db.prepare('SELECT filename FROM schema_migrations ORDER BY filename').all().map((row) => row.filename),
      [
        '001-initial.sql', '002-updated-at-triggers.sql', '003-admin-auth.sql',
        '004-admin-panel.sql', '005-requests-cursor-indexes.sql',
      ],
    );
    const migrated = db.prepare('SELECT id, status, created_at, updated_at FROM requests WHERE id = ?')
      .get('legacy-request');
    assert.equal(migrated.status, 'new');
    assert.equal(migrated.created_at, '2026-01-01T00:00:00.000Z');

    const requestIndexes = db.prepare('PRAGMA index_list(requests)').all().map((row) => row.name);
    const imageIndexes = db.prepare('PRAGMA index_list(product_images)').all().map((row) => row.name);
    assert.ok(requestIndexes.includes('requests_by_status'));
    assert.ok(requestIndexes.includes('requests_by_created_at_id'));
    assert.ok(requestIndexes.includes('requests_by_status_created_at_id'));
    assert.ok(requestIndexes.includes('requests_by_topic_created_at_id'));
    assert.ok(requestIndexes.includes('requests_by_status_topic_created_at_id'));
    assert.ok(imageIndexes.includes('product_images_by_file_key'));

    assert.throws(() => db.prepare('UPDATE requests SET status = ? WHERE id = ?')
      .run('unknown', 'legacy-request'), /CHECK/);

    db.prepare('UPDATE requests SET updated_at = ? WHERE id = ?')
      .run('2000-01-01T00:00:00.000Z', 'legacy-request');
    db.prepare('UPDATE requests SET status = ? WHERE id = ?').run('in_progress', 'legacy-request');
    const updated = db.prepare('SELECT status, created_at, updated_at FROM requests WHERE id = ?')
      .get('legacy-request');
    assert.equal(updated.status, 'in_progress');
    assert.equal(updated.created_at, '2026-01-01T00:00:00.000Z');
    assert.notEqual(updated.updated_at, '2000-01-01T00:00:00.000Z');

    initializeDatabase(db);
    assert.equal(db.prepare('SELECT count(*) AS total FROM schema_migrations').get().total, 5);
    assert.equal(db.prepare('SELECT status FROM requests WHERE id = ?').get('legacy-request').status, 'in_progress');
  } finally {
    db.close();
  }
});

test('categories: create, auto and explicit slugs, rename, reorder, usage guard and delete', async (t) => {
  const f = await adminFixture(t);
  const { admin } = f;

  const initial = await (await admin({ path: '/categories' })).json();
  assert.equal(initial.length, 3);
  assert.deepEqual(initial.map((category) => category.id), ['category-built', 'category-walk', 'category-media']);
  assert.equal(initial[0].productCount, 2);

  const createdResponse = await admin({
    path: '/categories', method: 'POST', body: { name: 'Столы и стулья' },
  });
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json();
  assert.equal(created.slug, 'stoly-i-stulya');
  assert.equal(created.position, 3);
  assert.equal(created.productCount, 0);
  assert.equal(typeof created.id, 'string');

  const duplicateName = await (await admin({
    path: '/categories', method: 'POST', body: { name: 'Столы и стулья' },
  })).json();
  assert.equal(duplicateName.slug, 'stoly-i-stulya-2');
  assert.notEqual(duplicateName.id, created.id);

  const explicitSlug = await (await admin({
    path: '/categories', method: 'POST', body: { name: 'Зеркала', slug: 'zrkala' },
  })).json();
  assert.equal(explicitSlug.slug, 'zrkala');

  const conflictResponse = await admin({
    path: '/categories', method: 'POST', body: { name: 'Другие зеркала', slug: 'zrkala' },
  });
  assert.equal(conflictResponse.status, 409);
  assert.equal((await conflictResponse.json()).error.code, 'already_exists');

  for (const body of [
    {}, { name: '   ' }, { name: 'я'.repeat(81) }, { name: 'Нормальное', slug: 'Bad_Slug' },
    { name: 'Нормальное', extra: true }, null,
  ]) {
    const response = await admin({ path: '/categories', method: 'POST', body });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal((await response.json()).error.code, 'invalid_input');
  }

  const renamed = await (await admin({
    path: `/categories/${created.id}`, method: 'PATCH', body: { name: 'Столы' },
  })).json();
  assert.equal(renamed.name, 'Столы');
  assert.equal(renamed.slug, 'stoly-i-stulya');

  const slugChanged = await (await admin({
    path: `/categories/${created.id}`, method: 'PATCH', body: { slug: 'stoly' },
  })).json();
  assert.equal(slugChanged.slug, 'stoly');

  const slugConflict = await admin({
    path: `/categories/${created.id}`, method: 'PATCH', body: { slug: 'zrkala' },
  });
  assert.equal(slugConflict.status, 409);
  assert.equal((await slugConflict.json()).error.code, 'already_exists');

  assert.equal((await admin({ path: `/categories/${created.id}`, method: 'PATCH', body: {} })).status, 400);
  assert.equal((await admin({ path: '/categories/missing', method: 'PATCH', body: { name: 'Нет' } })).status, 404);

  const listed = await (await admin({ path: '/categories' })).json();
  const reversed = [...listed].reverse().map((category) => category.id);
  const reorderedResponse = await admin({
    path: '/categories/order', method: 'PUT', body: { ids: reversed },
  });
  assert.equal(reorderedResponse.status, 200);
  const reordered = await reorderedResponse.json();
  assert.deepEqual(reordered.map((category) => category.id), reversed);
  assert.deepEqual(reordered.map((category) => category.position), reversed.map((_, index) => index));
  assert.deepEqual(
    (await (await admin({ path: '/categories' })).json()).map((category) => category.id),
    reversed,
  );
  for (const body of [
    { ids: reversed.slice(1) },
    { ids: [...reversed.slice(0, -1), reversed[0]] },
    { ids: [...reversed, 'missing'] },
    { ids: reversed, extra: true },
    [],
  ]) {
    const response = await admin({ path: '/categories/order', method: 'PUT', body });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'invalid_input');
  }

  const inUse = await admin({ path: '/categories/category-built', method: 'DELETE' });
  assert.equal(inUse.status, 409);
  assert.equal((await inUse.json()).error.code, 'category_in_use');

  const removed = await admin({ path: `/categories/${created.id}`, method: 'DELETE' });
  assert.equal(removed.status, 204);
  assert.equal((await admin({ path: `/categories/${created.id}`, method: 'DELETE' })).status, 404);
});

test('products: defaults, slugs, partial updates, specifications and visibility', async (t) => {
  const f = await adminFixture(t);
  const { admin } = f;

  const list = await (await admin({ path: '/products' })).json();
  assert.equal(list.length, 6);
  const seedProduct = list.find((product) => product.id === 'product-01');
  assert.equal(seedProduct.images[0].src, '/api/admin/products/product-01/images/image-01/content');
  assert.deepEqual(seedProduct.estimatePreset, { type: 'built' });
  assert.equal(typeof seedProduct.updatedAt, 'string');

  const firstResponse = await admin({ path: '/products', method: 'POST', body: productInput() });
  assert.equal(firstResponse.status, 201);
  const first = await firstResponse.json();
  assert.equal(first.slug, 'novyy-shkaf');
  assert.equal(first.visible, false);
  assert.equal('estimatePreset' in first, false);
  assert.deepEqual(first.specifications, [
    { name: 'Фасад', value: 'ЛДСП' },
    { name: 'Фурнитура', value: 'Blum' },
  ]);
  assert.deepEqual(first.images, []);

  const second = await createProduct(admin, { name: 'Новый шкаф' });
  assert.equal(second.slug, 'novyy-shkaf-2');

  const conflict = await admin({
    path: '/products', method: 'POST', body: { ...productInput(), slug: 'novyy-shkaf-2' },
  });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).error.code, 'already_exists');

  const minimal = await createProduct(admin, {
    name: 'Минимальный стол', slug: 'stol-minimal', visible: true,
    materialCodes: ['glass'], specifications: [],
  });
  assert.equal(minimal.slug, 'stol-minimal');
  assert.equal(minimal.visible, true);
  assert.deepEqual(minimal.specifications, []);

  const invalidBodies = [
    { ...productInput(), name: '' },
    { ...productInput(), name: 'я'.repeat(121) },
    { ...productInput(), description: '   ' },
    { ...productInput(), description: 'я'.repeat(2001) },
    { ...productInput(), slug: 'Bad Slug' },
    { ...productInput(), categoryId: 'missing-category' },
    { ...productInput(), categoryId: 'bad id!' },
    { ...productInput(), priceFrom: -1 },
    { ...productInput(), priceFrom: 100_000_001 },
    { ...productInput(), priceFrom: 10.5 },
    { ...productInput(), priceFrom: '100' },
    { ...productInput(), dimensions: { width: 99, height: 1000, depth: 500 } },
    { ...productInput(), dimensions: { width: 1000, height: 20_001, depth: 500 } },
    { ...productInput(), dimensions: { width: 1000, height: 1000, depth: 500, extra: 1 } },
    { ...productInput(), dimensions: { width: 1000, height: 1000 } },
    { ...productInput(), dimensions: null },
    { ...productInput(), materialCodes: [] },
    { ...productInput(), materialCodes: ['ldsp', 'ldsp'] },
    { ...productInput(), materialCodes: ['steel'] },
    { ...productInput(), specifications: 'нет' },
    { ...productInput(), specifications: [{ name: 'Фасад', value: 'ЛДСП', extra: true }] },
    { ...productInput(), specifications: [{ name: '', value: 'ЛДСП' }] },
    { ...productInput(), specifications: [{ name: 'Фасад', value: '   ' }] },
    { ...productInput(), specifications: Array.from({ length: 31 }, () => ({ name: 'А', value: 'Б' })) },
    { ...productInput(), visible: 'true' },
    { ...productInput(), extra: true },
    { ...productInput(), estimatePreset: { type: 'built' } },
  ];
  for (const body of invalidBodies) {
    const response = await admin({ path: '/products', method: 'POST', body });
    assert.equal(response.status, 400, JSON.stringify(body).slice(0, 120));
    assert.equal((await response.json()).error.code, 'invalid_input');
  }

  const beforePublic = await fetch(`${f.url}/api/products/novyy-shkaf`);
  assert.equal(beforePublic.status, 404);
  const hiddenList = await (await fetch(`${f.url}/api/products`)).json();
  assert.ok(!hiddenList.some((product) => product.id === first.id));

  const shownResponse = await admin({
    path: `/products/${first.id}`, method: 'PATCH', body: { visible: true },
  });
  assert.equal(shownResponse.status, 200);
  const shown = await shownResponse.json();
  assert.equal(shown.visible, true);
  assert.equal(shown.priceFrom, 125000);
  assert.equal(shown.slug, 'novyy-shkaf');
  assert.deepEqual(shown.specifications, first.specifications);
  const publicProduct = await fetch(`${f.url}/api/products/novyy-shkaf`);
  assert.equal(publicProduct.status, 200);
  assert.equal((await publicProduct.json()).id, first.id);

  const hiddenResponse = await admin({
    path: `/products/${first.id}`, method: 'PATCH', body: { visible: false },
  });
  assert.equal((await hiddenResponse.json()).visible, false);
  assert.equal((await fetch(`${f.url}/api/products/novyy-shkaf`)).status, 404);

  const replaced = await (await admin({
    path: `/products/${first.id}`,
    method: 'PATCH',
    body: {
      name: 'Обновлённый шкаф',
      priceFrom: 0,
      dimensions: { width: 100, height: 20_000, depth: 500 },
      materialCodes: ['glass'],
      specifications: [
        { name: 'Третья', value: '3' },
        { name: 'Первая', value: '1' },
        { name: 'Вторая', value: '2' },
      ],
    },
  })).json();
  assert.equal(replaced.name, 'Обновлённый шкаф');
  assert.equal(replaced.slug, 'novyy-shkaf');
  assert.equal(replaced.priceFrom, 0);
  assert.deepEqual(replaced.dimensions, { width: 100, height: 20_000, depth: 500 });
  assert.deepEqual(replaced.materialCodes, ['glass']);
  assert.deepEqual(replaced.specifications.map(({ name }) => name), ['Третья', 'Первая', 'Вторая']);
  assert.deepEqual(
    f.db.prepare('SELECT position, name FROM product_specifications WHERE product_id = ? ORDER BY position')
      .all(first.id).map((row) => ({ ...row })),
    [
      { position: 0, name: 'Третья' },
      { position: 1, name: 'Первая' },
      { position: 2, name: 'Вторая' },
    ],
  );

  const cleared = await (await admin({
    path: `/products/${first.id}`, method: 'PATCH', body: { specifications: [] },
  })).json();
  assert.deepEqual(cleared.specifications, []);

  assert.equal((await admin({ path: `/products/${first.id}`, method: 'PATCH', body: {} })).status, 400);
  assert.equal((await admin({
    path: `/products/${first.id}`, method: 'PATCH', body: { categoryId: 'missing-category' },
  })).status, 400);
  assert.equal((await admin({ path: '/products/missing', method: 'PATCH', body: { visible: true } })).status, 404);

  const seedRenamed = await (await admin({
    path: '/products/product-01', method: 'PATCH', body: { priceFrom: 151_000 },
  })).json();
  assert.equal(seedRenamed.priceFrom, 151_000);
  assert.equal(seedRenamed.slug, 'vstroennyy-shkaf-v-spalnyu');
  assert.deepEqual(seedRenamed.estimatePreset, { type: 'built' });
});

test('deleting a product keeps request snapshots and removes hidden product data', async (t) => {
  const f = await adminFixture(t);
  const { admin } = f;
  const response = await fetch(`${f.url}/api/requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      version: 1,
      topic: 'measurement',
      contact: testContact,
      context: { product: { id: 'product-01', slug: 'vstroennyy-shkaf-v-spalnyu' } },
    }),
  });
  assert.equal(response.status, 201);
  const requestId = (await response.json()).id;
  const snapshot = f.db.prepare('SELECT product_snapshot_json FROM requests WHERE id = ?').get(requestId);

  const removed = await admin({ path: '/products/product-01', method: 'DELETE' });
  assert.equal(removed.status, 204);
  assert.equal((await admin({ path: '/products/product-01' })).status, 404);
  assert.equal((await admin({ path: '/products/product-01', method: 'DELETE' })).status, 404);
  const request = f.db.prepare('SELECT product_id, product_snapshot_json FROM requests WHERE id = ?').get(requestId);
  assert.equal(request.product_id, null);
  assert.deepEqual(JSON.parse(request.product_snapshot_json), JSON.parse(snapshot.product_snapshot_json));
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM product_images WHERE product_id = ?').get('product-01').total, 0);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM product_specifications WHERE product_id = ?').get('product-01').total, 0);

  const overview = await (await admin({ path: '/overview' })).json();
  const row = f.db.prepare('SELECT id, topic, status, created_at, updated_at FROM requests WHERE id = ?').get(requestId);
  assert.deepEqual(overview, {
    mode: 'server',
    sections: [],
    counts: {
      categories: 3, products: 5, visibleProducts: 5, hiddenProducts: 0, requests: 1, newRequests: 1,
    },
    recentRequests: [{
      id: requestId,
      topic: row.topic,
      status: 'new',
      productName: JSON.parse(snapshot.product_snapshot_json).name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }],
  });
});

test('protected image viewing works for hidden products and rejects foreign or missing images', async (t) => {
  const assets = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(assets, { recursive: true, force: true }));
  const bytes = Buffer.from('RIFF\u0010\u0000\u0000\u0000WEBPVP8 test-bytes');
  await writeFile(join(assets, 'test-photo.webp'), bytes);
  await writeFile(join(assets, 'second-photo.webp'), bytes);
  const f = await adminFixture(t, { assetDirectory: assets });
  const { admin } = f;
  const createdAt = new Date().toISOString();
  f.db.prepare(`
    INSERT INTO product_images (
      id, product_id, file_key, alt, width_px, height_px, position, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('test-image-1', 'product-01', 'test-photo.webp', 'Тестовое фото', 640, 480, 1, createdAt, createdAt);
  f.db.prepare(`
    INSERT INTO product_images (
      id, product_id, file_key, alt, width_px, height_px, position, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('test-missing', 'product-01', 'missing-photo.webp', 'Нет файла', 640, 480, 2, createdAt, createdAt);

  const product = await (await admin({ path: '/products/product-01' })).json();
  assert.equal(product.images[0].src, '/api/admin/products/product-01/images/image-01/content');
  assert.equal(product.images[1].src, '/api/admin/products/product-01/images/test-image-1/content');

  const path = '/products/product-01/images/test-image-1/content';
  assert.equal((await request(f.url, path, { origin: null })).status, 401);
  assert.equal((await request(f.url, path, { cookie: 'karkas_admin_session=invalid' })).status, 401);

  const publicVisible = await fetch(`${f.url}/catalog-images/test-photo.webp`);
  assert.equal(publicVisible.status, 200);

  await admin({ path: '/products/product-01', method: 'PATCH', body: { visible: false } });
  assert.equal((await fetch(`${f.url}/catalog-images/test-photo.webp`)).status, 404);

  const protectedImage = await admin({ path });
  assert.equal(protectedImage.status, 200);
  assert.equal(protectedImage.headers.get('content-type'), 'image/webp');
  assert.equal(protectedImage.headers.get('cache-control'), 'no-store');
  assert.equal(protectedImage.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await protectedImage.arrayBuffer()), bytes);

  assert.equal((await admin({ path: '/products/product-02/images/test-image-1/content' })).status, 404);
  assert.equal((await admin({ path: '/products/product-01/images/missing-id/content' })).status, 404);
  assert.equal((await admin({ path: '/products/product-01/images/test-missing/content' })).status, 404);
  assert.equal((await admin({ path: '/products/missing/images/test-image-1/content' })).status, 404);
  assert.equal((await admin({ path: '/products/product-01/images/../test-photo/content' })).status, 404);
});

test('admin routes require session, origin, CSRF, JSON type and body limits', async (t) => {
  const f = await adminFixture(t);
  const { admin } = f;

  for (const path of ['/overview', '/categories', '/products', '/products/product-01']) {
    const response = await request(f.url, path, { origin: null });
    assert.equal(response.status, 401, path);
    assert.equal((await response.json()).error.code, 'unauthenticated');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }

  const body = { name: 'Проверка' };
  for (const options of [
    { origin: null },
    { origin: 'https://evil.example' },
    { csrf: null },
    { csrf: 'wrong-token' },
  ]) {
    const response = await admin({ path: '/categories', method: 'POST', body, ...options });
    assert.equal(response.status, 403, JSON.stringify(options));
    assert.equal((await response.json()).error.code, options.csrf === undefined ? 'forbidden' : 'invalid_csrf');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }

  const noSession = await request(f.url, '/categories', {
    method: 'POST', body, origin: appOrigin, csrf: f.csrf,
  });
  assert.equal(noSession.status, 401);

  const notJson = await admin({
    path: '/categories', method: 'POST', body: '{}', headers: { 'Content-Type': 'text/plain' },
  });
  assert.equal(notJson.status, 415);
  assert.equal((await notJson.json()).error.code, 'unsupported_media_type');

  const broken = await admin({ path: '/categories', method: 'POST', body: '{' });
  assert.equal(broken.status, 400);
  assert.equal((await broken.json()).error.code, 'invalid_input');

  const large = await admin({
    path: '/categories', method: 'POST', body: JSON.stringify({ name: 'a'.repeat(70 * 1024) }),
  });
  assert.equal(large.status, 413);
  assert.equal((await large.json()).error.code, 'body_too_large');

  const unknown = await admin({ path: '/unknown' });
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error.code, 'not_found');
  assert.equal(unknown.headers.get('cache-control'), 'no-store');

  const logoutWithoutCsrf = await admin({
    path: '/auth/logout', method: 'POST', csrf: 'wrong-token',
  });
  assert.equal(logoutWithoutCsrf.status, 403);
  assert.equal((await admin({ path: '/overview' })).status, 200);
});

async function createPublicRequest(url, body) {
  const response = await fetch(`${url}/api/requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 201);
  return response.json();
}

const calculationInput = {
  type: 'built',
  facade: 'cashmere',
  interior: 'basic',
  dimensions: { width: 3200, height: 2600, depth: 600 },
  options: ['shelves'],
};

test('requests: list, filters, pagination, detail snapshot, status change and overview counts', async (t) => {
  const f = await adminFixture(t);
  const { admin } = f;
  const first = await createPublicRequest(f.url, {
    version: 1,
    topic: 'measurement',
    contact: testContact,
    context: {
      product: { id: 'product-01', slug: 'vstroennyy-shkaf-v-spalnyu' },
      configuration: { type: 'built', facade: 'cashmere', interior: 'basic' },
      calculation: { input: calculationInput },
    },
  });
  const second = await createPublicRequest(f.url, {
    version: 1,
    topic: 'project',
    contact: testContact,
    context: {},
  });
  f.db.prepare('UPDATE requests SET created_at = ? WHERE id = ?')
    .run('2026-01-01T10:00:00.000Z', first.id);
  f.db.prepare('UPDATE requests SET created_at = ? WHERE id = ?')
    .run('2026-01-02T10:00:00.000Z', second.id);

  const empty = await admin({ path: '/requests?topic=estimate' });
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), { items: [], total: 0, limit: 50, nextCursor: null });

  const listedResponse = await admin({ path: '/requests' });
  assert.equal(listedResponse.status, 200);
  assert.equal(listedResponse.headers.get('cache-control'), 'no-store');
  const listed = await listedResponse.json();
  const secondRow = f.db.prepare('SELECT updated_at FROM requests WHERE id = ?').get(second.id);
  assert.equal(listed.total, 2);
  assert.equal(listed.limit, 50);
  assert.equal(listed.nextCursor, null);
  assert.deepEqual(listed.items.map(({ id }) => id), [second.id, first.id]);
  assert.deepEqual(listed.items[0], {
    id: second.id,
    topic: 'project',
    status: 'new',
    productName: null,
    createdAt: '2026-01-02T10:00:00.000Z',
    updatedAt: secondRow.updated_at,
  });
  assert.equal(listed.items[1].productName, 'Встроенный шкаф в спальню');
  assert.equal(listed.items[1].topic, 'measurement');
  assert.equal(listed.items[1].status, 'new');

  const firstPage = await (await admin({ path: '/requests?limit=1' })).json();
  assert.equal(firstPage.limit, 1);
  assert.equal(firstPage.total, 2);
  assert.deepEqual(firstPage.items.map(({ id }) => id), [second.id]);
  assert.equal(typeof firstPage.nextCursor, 'string');
  const page = await (await admin({
    path: `/requests?limit=1&cursor=${encodeURIComponent(firstPage.nextCursor)}`,
  })).json();
  assert.equal(page.limit, 1);
  assert.equal(page.total, 2);
  assert.equal(page.nextCursor, null);
  assert.deepEqual(page.items.map(({ id }) => id), [first.id]);
  const mismatchedCursor = await admin({
    path: `/requests?limit=1&status=done&cursor=${encodeURIComponent(firstPage.nextCursor)}`,
  });
  assert.equal(mismatchedCursor.status, 400);
  assert.equal((await mismatchedCursor.json()).error.code, 'invalid_input');

  const detailResponse = await admin({ path: `/requests/${first.id}` });
  assert.equal(detailResponse.status, 200);
  assert.equal(detailResponse.headers.get('cache-control'), 'no-store');
  const detail = await detailResponse.json();
  assert.equal(detail.id, first.id);
  assert.equal(detail.version, 1);
  assert.equal(detail.topic, 'measurement');
  assert.equal(detail.status, 'new');
  assert.deepEqual(detail.contact, testContact);
  assert.equal(detail.createdAt, '2026-01-01T10:00:00.000Z');
  assert.equal(detail.productId, 'product-01');
  assert.equal(detail.product.slug, 'vstroennyy-shkaf-v-spalnyu');
  assert.equal(detail.product.name, 'Встроенный шкаф в спальню');
  assert.deepEqual(detail.product.dimensions, { width: 3200, height: 2700, depth: 600 });
  assert.ok(detail.product.materialCodes.length > 0);
  assert.ok(detail.product.specifications.length > 0);
  assert.deepEqual(detail.configuration, { type: 'built', facade: 'cashmere', interior: 'basic' });
  assert.deepEqual(detail.calculation.input, calculationInput);
  assert.equal(detail.calculation.estimate.pricingVersion, 'legacy-v1');
  assert.deepEqual(detail.calculation.estimate.lines.map(({ code }) => code), [
    'materials', 'interior', 'installation',
  ]);
  assert.equal(detail.calculation.estimate.workingDays, 12);
  assert.equal(
    detail.calculation.estimate.total,
    detail.calculation.estimate.lines.reduce((sum, { amount }) => sum + amount, 0),
  );

  const bare = await (await admin({ path: `/requests/${second.id}` })).json();
  assert.equal(bare.productId, null);
  assert.equal(bare.product, null);
  assert.equal(bare.configuration, null);
  assert.equal(bare.calculation, null);

  const overview = await (await admin({ path: '/overview' })).json();
  assert.deepEqual(overview.counts, {
    categories: 3, products: 6, visibleProducts: 6, hiddenProducts: 0, requests: 2, newRequests: 2,
  });
  assert.deepEqual(overview.recentRequests.map(({ id }) => id), [second.id, first.id]);

  const updatedResponse = await admin({
    path: `/requests/${first.id}`, method: 'PATCH', body: { status: 'done' },
  });
  assert.equal(updatedResponse.status, 200);
  const updated = await updatedResponse.json();
  assert.equal(updated.status, 'done');
  assert.equal(updated.topic, 'measurement');
  assert.equal(updated.updatedAt === detail.updatedAt, false);
  assert.equal(f.db.prepare('SELECT status FROM requests WHERE id = ?').get(first.id).status, 'done');

  const done = await (await admin({ path: '/requests?status=done' })).json();
  assert.deepEqual(done.items.map(({ id }) => id), [first.id]);
  assert.equal(done.items[0].status, 'done');
  const measured = await (await admin({ path: '/requests?topic=measurement&status=done' })).json();
  assert.deepEqual(measured.items.map(({ id }) => id), [first.id]);
  const afterUpdate = await (await admin({ path: '/overview' })).json();
  assert.equal(afterUpdate.counts.requests, 2);
  assert.equal(afterUpdate.counts.newRequests, 1);
  assert.equal(afterUpdate.recentRequests.find(({ id }) => id === first.id).status, 'done');

  const back = await (await admin({
    path: `/requests/${first.id}`, method: 'PATCH', body: { status: 'in_progress' },
  })).json();
  assert.equal(back.status, 'in_progress');
  assert.equal(back.calculation.estimate.total, detail.calculation.estimate.total);

  for (const path of [
    '/requests?unknown=1', '/requests?status=new&status=done', '/requests?status=unknown',
    '/requests?status=', '/requests?topic=other', '/requests?limit=0', '/requests?limit=101',
    '/requests?limit=abc', '/requests?limit=1.5', '/requests?offset=0', '/requests?offset=abc',
    '/requests?limit=10&limit=20', '/requests?cursor=', '/requests?cursor=abc',
    '/requests?cursor=not%20base64',
    `/requests?cursor=${encodeURIComponent(firstPage.nextCursor)}&cursor=again`,
  ]) {
    const response = await admin({ path });
    assert.equal(response.status, 400, path);
    assert.equal((await response.json()).error.code, 'invalid_input', path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }

  for (const body of [
    {}, { status: 'unknown' }, { status: 'new', extra: true }, { status: 1 }, { status: null }, null, [],
  ]) {
    const response = await admin({ path: `/requests/${first.id}`, method: 'PATCH', body });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal((await response.json()).error.code, 'invalid_input');
  }
  assert.equal((await admin({ path: '/requests/missing' })).status, 404);
  assert.equal((await admin({
    path: '/requests/missing', method: 'PATCH', body: { status: 'done' },
  })).status, 404);

  assert.equal((await admin({
    path: `/requests/${first.id}`, method: 'PATCH', body: { status: 'done' }, origin: null,
  })).status, 403);
  assert.equal((await admin({
    path: `/requests/${first.id}`, method: 'PATCH', body: { status: 'done' }, csrf: null,
  })).status, 403);
  assert.equal((await admin({
    path: `/requests/${first.id}`,
    method: 'PATCH',
    body: '{',
    headers: { 'Content-Type': 'text/plain' },
  })).status, 415);
});

test('requests: cursor pagination is stable when the filtered set changes', async (t) => {
  const f = await adminFixture(t);
  const insert = f.db.prepare(`
    INSERT INTO requests (
      id, version, topic, contact_kind, contact_id, product_snapshot_json, created_at, updated_at
    ) VALUES (?, 1, ?, 'test', 'preview@example.invalid', ?, ?, ?)
  `);
  for (let index = 0; index < 53; index += 1) {
    const id = `audit-${String(index).padStart(2, '0')}`;
    const createdAt = new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString();
    insert.run(id, 'measurement', JSON.stringify({ name: `Заявка ${index}` }), createdAt, createdAt);
  }

  const firstResponse = await f.admin({ path: '/requests?status=new&limit=50' });
  assert.equal(firstResponse.status, 200);
  const firstPage = await firstResponse.json();
  assert.equal(firstPage.total, 53);
  assert.equal(firstPage.items.length, 50);
  assert.equal(typeof firstPage.nextCursor, 'string');
  assert.equal(firstPage.items[0].id, 'audit-52');
  assert.equal(firstPage.items.at(-1).id, 'audit-03');

  const changed = await f.admin({
    path: '/requests/audit-30', method: 'PATCH', body: { status: 'done' },
  });
  assert.equal(changed.status, 200);
  const newestId = 'audit-new';
  insert.run(
    newestId,
    'measurement',
    JSON.stringify({ name: 'Новая заявка' }),
    '2026-01-02T00:00:00.000Z',
    '2026-01-02T00:00:00.000Z',
  );

  const secondResponse = await f.admin({
    path: `/requests?status=new&limit=50&cursor=${encodeURIComponent(firstPage.nextCursor)}`,
  });
  assert.equal(secondResponse.status, 200);
  const secondPage = await secondResponse.json();
  assert.equal(secondPage.total, 53);
  assert.equal(secondPage.nextCursor, null);
  assert.deepEqual(secondPage.items.map(({ id }) => id), ['audit-02', 'audit-01', 'audit-00']);
  assert.equal(
    new Set([...firstPage.items, ...secondPage.items].map(({ id }) => id)).size,
    firstPage.items.length + secondPage.items.length,
  );
  assert.ok(!secondPage.items.some(({ id }) => id === newestId || id === 'audit-30'));

  for (const path of [
    `/requests?status=done&cursor=${encodeURIComponent(firstPage.nextCursor)}`,
    `/requests?topic=project&cursor=${encodeURIComponent(firstPage.nextCursor)}`,
  ]) {
    const mismatch = await f.admin({ path });
    assert.equal(mismatch.status, 400, path);
    assert.equal((await mismatch.json()).error.code, 'invalid_input');
  }
});

test('request list SQL uses cursor indexes without temporary sorting', async (t) => {
  const f = await fixture(t);
  const createdAt = '2026-01-01T00:00:00.000Z';
  const listCases = [
    ['all', adminRequestListSql.all, [50], 'requests_by_created_at_id'],
    ['all cursor', adminRequestListSql.allAfter, [createdAt, 'audit-10', 50], 'requests_by_created_at_id'],
    ['status', adminRequestListSql.status, ['new', 50], 'requests_by_status_created_at_id'],
    ['status cursor', adminRequestListSql.statusAfter,
      ['new', createdAt, 'audit-10', 50], 'requests_by_status_created_at_id'],
    ['topic', adminRequestListSql.topic, ['project', 50], 'requests_by_topic_created_at_id'],
    ['topic cursor', adminRequestListSql.topicAfter,
      ['project', createdAt, 'audit-10', 50], 'requests_by_topic_created_at_id'],
    ['status+topic', adminRequestListSql.statusTopic,
      ['new', 'project', 50], 'requests_by_status_topic_created_at_id'],
    ['status+topic cursor', adminRequestListSql.statusTopicAfter,
      ['new', 'project', createdAt, 'audit-10', 50], 'requests_by_status_topic_created_at_id'],
  ];
  for (const [label, sql, params, indexName] of listCases) {
    const details = f.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params)
      .map((row) => row.detail)
      .join(' | ');
    assert.ok(details.includes(indexName), `${label}: ${details}`);
    assert.equal(/TEMP B-TREE/i.test(details), false, `${label}: ${details}`);
  }

  const countCases = [
    ['status count', adminRequestCountSql.status, ['new'], 'requests_by_status_created_at_id'],
    ['topic count', adminRequestCountSql.topic, ['project'], 'requests_by_topic_created_at_id'],
    ['status+topic count', adminRequestCountSql.statusTopic,
      ['new', 'project'], 'requests_by_status_topic_created_at_id'],
  ];
  for (const [label, sql, params, indexName] of countCases) {
    const details = f.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params)
      .map((row) => row.detail)
      .join(' | ');
    assert.ok(details.includes(indexName), `${label}: ${details}`);
    assert.equal(/TEMP B-TREE/i.test(details), false, `${label}: ${details}`);
  }
});

function riffWebp(chunks) {
  const parts = chunks.map(({ id, data }) => {
    const header = Buffer.alloc(8);
    header.write(id, 0, 4, 'ascii');
    header.writeUInt32LE(data.length, 4);
    const padding = data.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0);
    return Buffer.concat([header, data, padding]);
  });
  const body = Buffer.concat([Buffer.from('WEBP', 'ascii'), ...parts]);
  const buffer = Buffer.alloc(8 + body.length);
  buffer.write('RIFF', 0, 4, 'ascii');
  buffer.writeUInt32LE(body.length, 4);
  body.copy(buffer, 8);
  return buffer;
}

function vp8Payload(width, height, partitionSize = 1) {
  const data = Buffer.alloc(10 + partitionSize);
  const tag = (partitionSize << 5) | 0x10;
  data[0] = tag & 0xff;
  data[1] = (tag >>> 8) & 0xff;
  data[2] = (tag >>> 16) & 0xff;
  data[3] = 0x9d;
  data[4] = 0x01;
  data[5] = 0x2a;
  data.writeUInt16LE(width, 6);
  data.writeUInt16LE(height, 8);
  return data;
}

function vp8lPayload(width, height) {
  const data = Buffer.alloc(6);
  data[0] = 0x2f;
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  data.writeUInt32LE(bits >>> 0, 1);
  return data;
}

function vp8xPayload(width, height, flags = 0) {
  const data = Buffer.alloc(10);
  data[0] = flags;
  const w = width - 1;
  const h = height - 1;
  data[4] = w & 0xff;
  data[5] = (w >>> 8) & 0xff;
  data[6] = (w >>> 16) & 0xff;
  data[7] = h & 0xff;
  data[8] = (h >>> 8) & 0xff;
  data[9] = (h >>> 16) & 0xff;
  return data;
}

const lossyWebp = (width = 640, height = 480) => riffWebp([
  { id: 'VP8 ', data: vp8Payload(width, height) },
]);
const losslessWebp = (width = 320, height = 240) => riffWebp([
  { id: 'VP8L', data: vp8lPayload(width, height) },
]);
const extendedWebp = (width = 800, height = 600) => riffWebp([
  { id: 'VP8X', data: vp8xPayload(width, height) },
  { id: 'VP8 ', data: vp8Payload(width, height) },
]);

const realWebpCache = new Map();

function patternPixels(width, height, channels = 4) {
  const data = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * channels;
      data[offset] = (x * 7 + y * 3 + ((x * y) % 251)) & 255;
      data[offset + 1] = (x * 5 + y * 11 + ((x ^ y) * 13)) & 255;
      data[offset + 2] = (x * 13 + y * 17 + ((x * 3 * y) % 241)) & 255;
      if (channels === 4) data[offset + 3] = (x + y) % 7 === 0 ? 128 : 255;
    }
  }
  return data;
}

async function realWebp(width = 64, height = 48, options = {}) {
  const { lossless = false, metadata = false, channels = 4 } = options;
  const key = `${width}x${height}:${lossless}:${metadata}:${channels}`;
  if (realWebpCache.has(key)) return realWebpCache.get(key);
  const raw = patternPixels(width, height, channels);
  let image = sharp(raw, { raw: { width, height, channels } });
  if (metadata) image = image.withExif({ IFD0: { ImageDescription: 'secret metadata' } });
  image = lossless ? image.webp({ lossless: true }) : image.webp({ quality: 80 });
  const buffer = await image.toBuffer();
  realWebpCache.set(key, buffer);
  return buffer;
}

function uploadImage(f, productId, body, options = {}) {
  const { headers, ...rest } = options;
  return f.admin({
    path: `/products/${productId}/images`,
    method: 'POST',
    body,
    headers: { 'Content-Type': 'image/webp', ...(headers ?? {}) },
    ...rest,
  });
}

test('WebP parser validates container structure, chunks and dimensions without decoding pixels', () => {
  assert.deepEqual(parseWebp(lossyWebp(640, 480)), { width: 640, height: 480 });
  assert.deepEqual(parseWebp(losslessWebp(320, 240)), { width: 320, height: 240 });
  assert.deepEqual(parseWebp(extendedWebp(800, 600)), { width: 800, height: 600 });
  assert.deepEqual(parseWebp(riffWebp([
    { id: 'VP8X', data: vp8xPayload(640, 480, 0x10) },
    { id: 'ALPH', data: Buffer.from([0]) },
    { id: 'VP8 ', data: vp8Payload(640, 480) },
  ])), { width: 640, height: 480 });
  assert.deepEqual(parseWebp(riffWebp([
    { id: 'VP8X', data: vp8xPayload(640, 480, 0x10 | 0x20 | 0x08 | 0x04) },
    { id: 'ICCP', data: Buffer.from('icc') },
    { id: 'VP8L', data: vp8lPayload(640, 480) },
    { id: 'EXIF', data: Buffer.from('exif') },
    { id: 'XMP ', data: Buffer.from('xmp') },
  ])), { width: 640, height: 480 });
  const earlyChunkLimit = riffWebp([
    { id: 'VP8X', data: vp8xPayload(64, 48, 0x10) },
    { id: 'ALPH', data: Buffer.from([0]) },
    { id: 'VP8 ', data: vp8Payload(64, 48) },
  ]);
  assert.throws(
    () => parseWebp(earlyChunkLimit, { maxChunks: 2 }),
    (error) => error.code === 'invalid_image',
  );

  const badPartition = vp8Payload(10, 10, 1);
  const badTag = (100 << 5) | 0x10;
  badPartition[0] = badTag & 0xff;
  badPartition[1] = (badTag >>> 8) & 0xff;
  badPartition[2] = (badTag >>> 16) & 0xff;
  const badVersion = vp8lPayload(10, 10);
  badVersion.writeUInt32LE((badVersion.readUInt32LE(1) | (1 << 29)) >>> 0, 1);
  const valid = lossyWebp(640, 480);
  const badStartCode = Buffer.from(valid);
  badStartCode[12 + 8 + 3] = 0;
  const nonKeyFrame = Buffer.from(valid);
  nonKeyFrame[12 + 8] |= 0x01;
  const badLength = Buffer.from(valid);
  badLength.writeUInt32LE(valid.length, 4);
  const badMagic = Buffer.from(valid);
  badMagic.write('WEBQ', 8, 4, 'ascii');

  const invalidCases = [
    ['empty', Buffer.alloc(0)],
    ['bad RIFF magic', Buffer.from(valid).fill(0, 0, 4)],
    ['bad WEBP fourcc', badMagic],
    ['bad RIFF length', badLength],
    ['truncated chunk', valid.subarray(0, valid.length - 1)],
    ['trailing bytes', Buffer.concat([valid, Buffer.from([0])])],
    ['bad VP8 start code', badStartCode],
    ['non-keyframe VP8', nonKeyFrame],
    ['VP8 partition outside chunk', riffWebp([{ id: 'VP8 ', data: badPartition }])],
    ['VP8 zero width', riffWebp([{ id: 'VP8 ', data: vp8Payload(0, 10) }])],
    ['VP8 too wide', riffWebp([{ id: 'VP8 ', data: vp8Payload(12_001, 10) }])],
    ['VP8L signature', riffWebp([{ id: 'VP8L', data: (() => {
      const data = vp8lPayload(10, 10);
      data[0] = 0x2e;
      return data;
    })() }])],
    ['VP8L version', riffWebp([{ id: 'VP8L', data: badVersion }])],
    ['VP8L too tall', riffWebp([{ id: 'VP8L', data: vp8lPayload(10, 12_001) }])],
    ['pixel limit', riffWebp([{ id: 'VP8 ', data: vp8Payload(4_000, 5_000) }])],
    ['unknown chunk', riffWebp([{ id: 'JUNK', data: Buffer.from([0, 0]) }])],
    ['simple image with extra chunk', riffWebp([
      { id: 'VP8 ', data: vp8Payload(10, 10) },
      { id: 'VP8 ', data: vp8Payload(10, 10) },
    ])],
    ['VP8X reserved flag', riffWebp([
      { id: 'VP8X', data: vp8xPayload(10, 10, 0x01) },
      { id: 'VP8 ', data: vp8Payload(10, 10) },
    ])],
    ['VP8X animation', riffWebp([
      { id: 'VP8X', data: vp8xPayload(10, 10, 0x02) },
      { id: 'VP8 ', data: vp8Payload(10, 10) },
    ])],
    ['VP8X missing image', riffWebp([{ id: 'VP8X', data: vp8xPayload(10, 10) }])],
    ['VP8X duplicate image', riffWebp([
      { id: 'VP8X', data: vp8xPayload(10, 10) },
      { id: 'VP8 ', data: vp8Payload(10, 10) },
      { id: 'VP8 ', data: vp8Payload(10, 10) },
    ])],
    ['VP8X dimension mismatch', riffWebp([
      { id: 'VP8X', data: vp8xPayload(100, 100) },
      { id: 'VP8 ', data: vp8Payload(99, 100) },
    ])],
    ['VP8X metadata flag mismatch', riffWebp([
      { id: 'VP8X', data: vp8xPayload(10, 10, 0x08) },
      { id: 'VP8 ', data: vp8Payload(10, 10) },
    ])],
    ['size limit', Buffer.alloc(imageLimits.maxBytes + 1)],
  ];
  for (const [label, bytes] of invalidCases) {
    assert.throws(() => parseWebp(bytes), (error) => error.code === 'invalid_image', label);
  }
});

test('image upload decodes and re-encodes WebP, strips metadata and keeps visibility rules', async (t) => {
  const assets = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(assets, { recursive: true, force: true }));
  const uploads = join(assets, 'uploads');
  const f = await adminFixture(t, { assetDirectory: assets, uploadDirectory: uploads });
  const { admin } = f;
  const product = await (await admin({ path: '/products/product-01' })).json();
  const valid = await realWebp(640, 480, { metadata: true });
  assert.equal((await sharp(valid).metadata()).exif instanceof Buffer, true);

  const firstResponse = await uploadImage(f, 'product-01', valid);
  assert.equal(firstResponse.status, 201);
  assert.equal(firstResponse.headers.get('cache-control'), 'no-store');
  const first = await firstResponse.json();
  assert.equal(first.alt, product.name);
  assert.equal(first.width, 640);
  assert.equal(first.height, 480);
  assert.equal(first.src, `/api/admin/products/product-01/images/${first.id}/content`);

  const files = await readdir(uploads);
  assert.equal(files.length, 1);
  assert.match(files[0], /^upload-[a-z0-9-]+\.webp$/);
  const stored = await readFile(join(uploads, files[0]));
  assert.notDeepEqual(stored, valid);
  assert.deepEqual(parseWebp(stored), { width: 640, height: 480 });
  const storedMetadata = await sharp(stored).metadata();
  assert.equal(storedMetadata.format, 'webp');
  assert.equal(storedMetadata.exif, undefined);
  assert.equal(storedMetadata.xmp, undefined);

  const lossless = await (await uploadImage(f, 'product-01', await realWebp(320, 240, { lossless: true }))).json();
  assert.equal(lossless.width, 320);
  assert.equal(lossless.height, 240);
  const extended = await (await uploadImage(f, 'product-01', await realWebp(800, 600))).json();
  assert.equal(extended.width, 800);
  assert.equal(extended.height, 600);
  const listed = await (await admin({ path: '/products/product-01' })).json();
  assert.deepEqual(listed.images.map(({ id }) => id), [
    product.images[0].id, first.id, lossless.id, extended.id,
  ]);

  const protectedResponse = await admin({ path: `/products/product-01/images/${first.id}/content` });
  assert.equal(protectedResponse.status, 200);
  assert.equal(protectedResponse.headers.get('content-type'), 'image/webp');
  assert.equal(protectedResponse.headers.get('cache-control'), 'no-store');
  assert.equal(protectedResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await protectedResponse.arrayBuffer()), stored);

  const publicVisible = await fetch(`${f.url}/catalog-images/${files[0]}`);
  assert.equal(publicVisible.status, 200);
  assert.equal(publicVisible.headers.get('content-type'), 'image/webp');
  assert.equal(publicVisible.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await publicVisible.arrayBuffer()), stored);

  await admin({ path: '/products/product-01', method: 'PATCH', body: { visible: false } });
  const publicHidden = await fetch(`${f.url}/catalog-images/${files[0]}`);
  assert.equal(publicHidden.status, 404);
  assert.equal(publicHidden.headers.get('cache-control'), 'no-store');
  const protectedHidden = await admin({ path: `/products/product-01/images/${first.id}/content` });
  assert.equal(protectedHidden.status, 200);
  assert.deepEqual(Buffer.from(await protectedHidden.arrayBuffer()), stored);
  assert.equal((await request(f.url, `/products/product-01/images/${first.id}/content`, { origin: null })).status, 401);
});

test('image upload rejects wrong types, empty or corrupt data, oversize and the per-product limit', async (t) => {
  const assets = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(assets, { recursive: true, force: true }));
  const uploads = join(assets, 'uploads');
  const f = await adminFixture(t, { assetDirectory: assets, uploadDirectory: uploads });
  const { admin } = f;
  const valid = await realWebp(640, 480);

  for (const contentType of [
    'text/plain', 'image/png', 'image/jpeg', 'application/octet-stream',
    'image/webp; charset=utf-8',
  ]) {
    const response = await admin({
      path: '/products/product-01/images',
      method: 'POST',
      body: valid,
      headers: { 'Content-Type': contentType },
    });
    assert.equal(response.status, 415, contentType);
    assert.equal((await response.json()).error.code, 'unsupported_media_type');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }

  const empty = await uploadImage(f, 'product-01', Buffer.alloc(0));
  assert.equal(empty.status, 400);
  assert.equal((await empty.json()).error.code, 'invalid_image');

  for (const bytes of [
    Buffer.from('not a webp'),
    Buffer.from(valid).fill(0, 0, 4),
    valid.subarray(0, 20),
    riffWebp([{ id: 'VP8 ', data: vp8Payload(12_001, 10) }]),
  ]) {
    const response = await uploadImage(f, 'product-01', bytes);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'invalid_image');
  }
  assert.equal(existsSync(uploads), false);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM product_images WHERE product_id = ?')
    .get('product-01').total, 1);

  const tooLarge = await uploadImage(f, 'product-01', Buffer.alloc(imageLimits.maxBytes + 1));
  assert.equal(tooLarge.status, 413);
  assert.equal((await tooLarge.json()).error.code, 'body_too_large');
  assert.equal(existsSync(uploads), false);

  assert.equal((await uploadImage(f, 'missing', valid)).status, 404);

  const created = await createProduct(admin, { name: 'Товар с лимитом фото' });
  for (let index = 0; index < imageLimits.maxPerProduct; index += 1) {
    const response = await uploadImage(f, created.id, await realWebp(100 + index, 100));
    assert.equal(response.status, 201, `upload ${index + 1}`);
  }
  const overLimit = await uploadImage(f, created.id, valid);
  assert.equal(overLimit.status, 409);
  assert.equal((await overLimit.json()).error.code, 'images_limit');
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM product_images WHERE product_id = ?')
    .get(created.id).total, imageLimits.maxPerProduct);
  assert.equal((await readdir(uploads)).filter((name) => name.endsWith('.webp')).length,
    imageLimits.maxPerProduct);
});

test('WebP decoding rejects corrupt compressed pixels and applies pixel, output size and byte limits', async (t) => {
  const assets = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(assets, { recursive: true, force: true }));
  const uploads = join(assets, 'uploads');
  const f = await adminFixture(t, { assetDirectory: assets, uploadDirectory: uploads });

  const valid = await realWebp(128, 128, { channels: 3 });
  assert.deepEqual(parseWebp(valid), { width: 128, height: 128 });
  const corrupt = Buffer.from(valid);
  corrupt.fill(0xff, 35);
  assert.deepEqual(parseWebp(corrupt), { width: 128, height: 128 });
  const corruptResponse = await uploadImage(f, 'product-01', corrupt);
  assert.equal(corruptResponse.status, 400);
  assert.equal((await corruptResponse.json()).error.code, 'invalid_image');
  assert.equal(existsSync(uploads), false);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM product_images WHERE product_id = ?')
    .get('product-01').total, 1);

  const large = await realWebp(2400, 1200, { channels: 3 });
  const resizedResponse = await uploadImage(f, 'product-01', large);
  assert.equal(resizedResponse.status, 201);
  const resized = await resizedResponse.json();
  assert.deepEqual({ width: resized.width, height: resized.height }, { width: 2_000, height: 1_000 });
  const [storedName] = await readdir(uploads);
  assert.deepEqual(parseWebp(await readFile(join(uploads, storedName))), {
    width: 2_000, height: 1_000,
  });

  const pixelRoot = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(pixelRoot, { recursive: true, force: true }));
  const pixelUploads = join(pixelRoot, 'uploads');
  const pixelF = await adminFixture(t, {
    assetDirectory: pixelRoot,
    uploadDirectory: pixelUploads,
    imageLimits: { maxPixels: 1_000 },
  });
  const pixelResponse = await uploadImage(pixelF, 'product-01', await realWebp(64, 48, { channels: 3 }));
  assert.equal(pixelResponse.status, 400);
  assert.equal((await pixelResponse.json()).error.code, 'invalid_image');
  assert.equal(existsSync(pixelUploads), false);
  assert.equal(pixelF.db.prepare('SELECT count(*) AS total FROM product_images WHERE product_id = ?')
    .get('product-01').total, 1);

  const outputRoot = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(outputRoot, { recursive: true, force: true }));
  const outputUploads = join(outputRoot, 'uploads');
  const outputF = await adminFixture(t, {
    assetDirectory: outputRoot,
    uploadDirectory: outputUploads,
    imageLimits: { maxOutputDimension: 100, maxOutputPixels: 10_000 },
  });
  const outputResponse = await uploadImage(outputF, 'product-01', await realWebp(300, 200, { channels: 3 }));
  assert.equal(outputResponse.status, 201);
  const outputImage = await outputResponse.json();
  assert.equal(outputImage.width, 100);
  assert.ok(outputImage.height <= 100);
  assert.ok(Math.abs(outputImage.width / outputImage.height - 300 / 200) < 0.05);

  const bytesRoot = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(bytesRoot, { recursive: true, force: true }));
  const bytesUploads = join(bytesRoot, 'uploads');
  const bytesF = await adminFixture(t, {
    assetDirectory: bytesRoot,
    uploadDirectory: bytesUploads,
    imageLimits: { maxOutputBytes: 64 },
  });
  const bytesResponse = await uploadImage(bytesF, 'product-01', await realWebp(128, 128, { channels: 3 }));
  assert.equal(bytesResponse.status, 400);
  assert.equal((await bytesResponse.json()).error.code, 'invalid_image');
  assert.equal(existsSync(bytesUploads), false);
  assert.equal(bytesF.db.prepare('SELECT count(*) AS total FROM product_images WHERE product_id = ?')
    .get('product-01').total, 1);
});

test('image upload gate limits parallel processing and the storage budget before reading bodies', async (t) => {
  const usage = { bytes: 0 };
  const gate = createImageUploadGate({
    getUsageBytes: async () => usage.bytes,
    limits: {
      ...imageLimits,
      maxBytes: 60,
      maxOutputBytes: 60,
      maxConcurrentUploads: 1,
      maxQueuedUploads: 1,
      maxStorageBytes: 200,
    },
  });
  const releaseFirst = await gate.acquire();
  const queued = gate.acquire();
  await assert.rejects(
    gate.acquire(),
    (error) => error.status === 503 && error.code === 'temporarily_unavailable' &&
      error.retryAfter === 1,
  );
  releaseFirst();
  const releaseSecond = await queued;
  releaseSecond();
  usage.bytes = 150;
  await assert.rejects(
    gate.acquire(),
    (error) => error.status === 507 && error.code === 'storage_limit',
  );
  usage.bytes = 0;
  (await gate.acquire())();

  const assets = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(assets, { recursive: true, force: true }));
  const uploads = join(assets, 'uploads');
  const f = await adminFixture(t, {
    assetDirectory: assets,
    uploadDirectory: uploads,
    imageLimits: {
      maxBytes: 60_000,
      maxOutputBytes: 60_000,
      maxStorageBytes: 90_000,
    },
  });
  const image = await realWebp(128, 128, { channels: 3 });
  let uploaded = 0;
  let storageRejected = false;
  for (let index = 0; index < imageLimits.maxPerProduct; index += 1) {
    const response = await uploadImage(f, 'product-01', image);
    if (response.status === 201) {
      uploaded += 1;
      await response.arrayBuffer();
      continue;
    }
    assert.equal(response.status, 507, `upload ${index + 1}`);
    assert.equal((await response.json()).error.code, 'storage_limit');
    storageRejected = true;
    break;
  }
  assert.ok(uploaded >= 1);
  assert.equal(storageRejected, true);
  const files = existsSync(uploads)
    ? (await readdir(uploads)).filter((name) => name.endsWith('.webp'))
    : [];
  assert.equal(files.length, uploaded);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM product_images WHERE product_id = ?')
    .get('product-01').total, uploaded + 1);
});

function startImageUploadRoute(t) {
  const reservation = Promise.withResolvers();
  const bodyStarted = Promise.withResolvers();
  const processingStarted = Promise.withResolvers();
  const processingResult = Promise.withResolvers();
  const released = Promise.withResolvers();
  const routedError = Promise.withResolvers();
  const calls = { process: 0, release: 0, send: 0 };
  const body = Buffer.from('test body');
  const req = new PassThrough();
  t.after(() => req.destroy());
  req.method = 'POST';
  req.url = '/products/product-01/images';
  req.headers = {
    cookie: `${adminCookieName}=test-session`,
    origin: appOrigin,
    'content-type': 'image/webp',
    'content-length': String(body.length),
  };
  req.get = (name) => req.headers[name.toLowerCase()];
  req.on('newListener', (event) => {
    if (event === 'data') bodyStarted.resolve();
  });

  const res = new EventEmitter();
  res.set = () => res;
  res.status = () => res;
  res.json = () => { calls.send += 1; res.emit('finish'); };
  const router = adminRouter({ getSession: () => ({}), csrfMatches: () => true }, {
    appOrigin,
    imageStore: { limits: imageLimits },
    imageUploadGate: { acquire: () => reservation.promise },
    catalog: {
      assertCanUploadImage() {},
      uploadImage() {
        calls.process += 1;
        processingStarted.resolve();
        return processingResult.promise;
      },
    },
  });
  router(req, res, routedError.resolve);

  return {
    req, res, body, calls, processingResult,
    bodyStarted: bodyStarted.promise,
    processingStarted: processingStarted.promise,
    released: released.promise,
    error: routedError.promise,
    grantReservation() {
      reservation.resolve(() => { calls.release += 1; released.resolve(); });
    },
    closeResponse() {
      res.destroyed = true;
      res.emit('close');
    },
  };
}

test('image upload releases its reservation once when the response ends before processing', { timeout: 5000 }, async (t) => {
  const waiting = startImageUploadRoute(t);
  waiting.closeResponse();
  waiting.grantReservation();
  await waiting.released;
  assert.deepEqual(waiting.calls, { process: 0, release: 1, send: 0 });

  const reading = startImageUploadRoute(t);
  reading.grantReservation();
  await reading.bodyStarted;
  reading.closeResponse();
  reading.res.emit('finish');
  assert.deepEqual(reading.calls, { process: 0, release: 1, send: 0 });

  const rejected = startImageUploadRoute(t);
  rejected.grantReservation();
  await rejected.bodyStarted;
  rejected.req.end();
  assert.equal((await rejected.error).type, 'request.size.invalid');
  rejected.res.emit('finish');
  rejected.closeResponse();
  assert.deepEqual(rejected.calls, { process: 0, release: 1, send: 0 });
});

test('image upload holds its reservation until processing settles after close', { timeout: 5000 }, async (t) => {
  for (const error of [null, new Error('test write failure')]) {
    const upload = startImageUploadRoute(t);
    upload.grantReservation();
    upload.req.end(upload.body);
    await upload.processingStarted;
    upload.closeResponse();
    assert.deepEqual(upload.calls, { process: 1, release: 0, send: 0 });

    if (error) upload.processingResult.reject(error);
    else upload.processingResult.resolve({ id: 'test-image' });
    await upload.released;
    if (error) assert.equal(await upload.error, error);
    assert.deepEqual(upload.calls, { process: 1, release: 1, send: 0 });
  }

  const completed = startImageUploadRoute(t);
  completed.grantReservation();
  completed.req.end(completed.body);
  await completed.processingStarted;
  completed.processingResult.resolve({ id: 'test-image' });
  await completed.released;
  completed.closeResponse();
  assert.deepEqual(completed.calls, { process: 1, release: 1, send: 1 });
});

test('image alt, order, deletion and product deletion keep files and positions consistent', async (t) => {
  const assets = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(assets, { recursive: true, force: true }));
  const uploads = join(assets, 'uploads');
  const original = await readFile(new URL('../../assets/project-1.webp', import.meta.url));
  await writeFile(join(assets, 'project-1.webp'), original);
  const f = await adminFixture(t, { assetDirectory: assets, uploadDirectory: uploads });
  const { admin } = f;
  const created = await createProduct(admin, { name: 'Фото-тест', visible: true });

  const a = await (await uploadImage(f, created.id, await realWebp(101, 100))).json();
  const b = await (await uploadImage(f, created.id, await realWebp(102, 100))).json();
  const c = await (await uploadImage(f, created.id, await realWebp(103, 100))).json();

  const altResponse = await admin({
    path: `/products/${created.id}/images/${a.id}`,
    method: 'PATCH',
    body: { alt: '  Новое описание  ' },
  });
  assert.equal(altResponse.status, 200);
  const altUpdated = await altResponse.json();
  assert.equal(altUpdated.alt, 'Новое описание');
  assert.equal(altUpdated.width, 101);
  assert.equal(altUpdated.src, `/api/admin/products/${created.id}/images/${a.id}/content`);

  for (const body of [
    {}, { alt: '' }, { alt: '   ' }, { alt: 'я'.repeat(201) }, { alt: 42 },
    { alt: 'Норм', extra: true }, null, [],
  ]) {
    const response = await admin({
      path: `/products/${created.id}/images/${a.id}`, method: 'PATCH', body,
    });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal((await response.json()).error.code, 'invalid_input');
  }
  assert.equal((await admin({ path: `/products/${created.id}/images/missing`, method: 'PATCH', body: { alt: 'x' } })).status, 404);
  assert.equal((await admin({ path: `/products/product-01/images/${a.id}`, method: 'PATCH', body: { alt: 'x' } })).status, 404);

  const reorderedResponse = await admin({
    path: `/products/${created.id}/images/order`, method: 'PUT', body: { ids: [c.id, a.id, b.id] },
  });
  assert.equal(reorderedResponse.status, 200);
  assert.deepEqual((await reorderedResponse.json()).map(({ id }) => id), [c.id, a.id, b.id]);
  const afterOrder = await (await admin({ path: `/products/${created.id}` })).json();
  assert.deepEqual(afterOrder.images.map(({ id }) => id), [c.id, a.id, b.id]);
  assert.deepEqual(
    f.db.prepare('SELECT id, position FROM product_images WHERE product_id = ? ORDER BY position')
      .all(created.id).map((row) => ({ ...row })),
    [
      { id: c.id, position: 0 },
      { id: a.id, position: 1 },
      { id: b.id, position: 2 },
    ],
  );
  for (const body of [
    { ids: [c.id, a.id] }, { ids: [c.id, a.id, a.id] }, { ids: [c.id, a.id, 'missing'] },
    { ids: [c.id, a.id, b.id], extra: true }, [], null,
  ]) {
    const response = await admin({
      path: `/products/${created.id}/images/order`, method: 'PUT', body,
    });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal((await response.json()).error.code, 'invalid_input');
  }
  assert.equal((await admin({ path: '/products/missing/images/order', method: 'PUT', body: { ids: [] } })).status, 404);

  const uploadedBeforeDelete = (await readdir(uploads)).filter((name) => name.endsWith('.webp'));
  assert.equal(uploadedBeforeDelete.length, 3);
  assert.equal((await admin({ path: `/products/${created.id}/images/${a.id}`, method: 'DELETE' })).status, 204);
  const afterDelete = await (await admin({ path: `/products/${created.id}` })).json();
  assert.deepEqual(afterDelete.images.map(({ id }) => id), [c.id, b.id]);
  assert.deepEqual(
    f.db.prepare('SELECT id, position FROM product_images WHERE product_id = ? ORDER BY position')
      .all(created.id).map((row) => ({ ...row })),
    [{ id: c.id, position: 0 }, { id: b.id, position: 1 }],
  );
  assert.equal((await readdir(uploads)).filter((name) => name.endsWith('.webp')).length, 2);

  assert.equal((await admin({ path: '/products/product-01/images/image-01', method: 'DELETE' })).status, 204);
  assert.equal(existsSync(join(assets, 'project-1.webp')), true);
  assert.equal((await admin({ path: '/products/product-01/images/image-01', method: 'DELETE' })).status, 404);

  const shared = await (await uploadImage(f, created.id, await realWebp(150, 150))).json();
  const sharedFilesAfterUpload = await readdir(uploads);
  const newFile = sharedFilesAfterUpload.find((name) => !uploadedBeforeDelete.includes(name));
  assert.ok(newFile);
  const createdAt = new Date().toISOString();
  f.db.prepare(`
    INSERT INTO product_images (
      id, product_id, file_key, alt, width_px, height_px, position, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('shared-copy', 'product-02', newFile, 'Общая копия', 150, 150, 1, createdAt, createdAt);

  assert.equal((await admin({ path: `/products/${created.id}/images/${shared.id}`, method: 'DELETE' })).status, 204);
  assert.equal(existsSync(join(uploads, newFile)), true);
  assert.equal((await admin({ path: '/products/product-02/images/shared-copy', method: 'DELETE' })).status, 204);
  assert.equal(existsSync(join(uploads, newFile)), false);

  assert.equal((await admin({ path: `/products/${created.id}`, method: 'DELETE' })).status, 204);
  const remainingFiles = existsSync(uploads) ? await readdir(uploads) : [];
  assert.deepEqual(remainingFiles.filter((name) => name.endsWith('.webp')), []);

  await writeFile(join(assets, 'project-2.webp'), original);
  assert.equal((await admin({ path: '/products/product-02', method: 'DELETE' })).status, 204);
  assert.equal(existsSync(join(assets, 'project-2.webp')), true);
});

test('image upload reports file write and database failures without orphan files', async (t) => {
  const blockedRoot = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(blockedRoot, { recursive: true, force: true }));
  const blockedUploads = join(blockedRoot, 'uploads');
  await writeFile(blockedUploads, 'not a directory');
  const blocked = await adminFixture(t, {
    assetDirectory: blockedRoot, uploadDirectory: blockedUploads,
  });
  const originalError = console.error;
  console.error = () => {};
  let writeFailure;
  try {
    writeFailure = await uploadImage(blocked, 'product-01', await realWebp());
  } finally {
    console.error = originalError;
  }
  assert.equal(writeFailure.status, 500);
  assert.equal((await writeFailure.json()).error.code, 'internal_error');
  assert.equal(blocked.db.prepare('SELECT count(*) AS total FROM product_images WHERE product_id = ?')
    .get('product-01').total, 1);
  assert.equal(await readFile(blockedUploads, 'utf8'), 'not a directory');

  const dbFailureRoot = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(dbFailureRoot, { recursive: true, force: true }));
  const dbFailureUploads = join(dbFailureRoot, 'uploads');
  const failing = await adminFixture(t, {
    assetDirectory: dbFailureRoot, uploadDirectory: dbFailureUploads,
  });
  failing.db.exec(`
    CREATE TRIGGER reject_product_image_insert
    BEFORE INSERT ON product_images
    BEGIN
      SELECT RAISE(ABORT, 'image insert failed');
    END;
  `);
  console.error = () => {};
  let dbFailure;
  try {
    dbFailure = await uploadImage(failing, 'product-01', await realWebp());
  } finally {
    console.error = originalError;
  }
  assert.equal(dbFailure.status, 500);
  assert.equal((await dbFailure.json()).error.code, 'internal_error');
  const files = existsSync(dbFailureUploads) ? await readdir(dbFailureUploads) : [];
  assert.deepEqual(files, []);
  assert.equal(failing.db.prepare('SELECT count(*) AS total FROM product_images WHERE product_id = ?')
    .get('product-01').total, 1);
});

test('image deletion returns success, logs failure and denies HTTP access when file cannot be removed', async (t) => {
  const assets = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(assets, { recursive: true, force: true }));
  const uploads = join(assets, 'uploads');
  const f = await adminFixture(t, { assetDirectory: assets, uploadDirectory: uploads });
  const uploaded = await (await uploadImage(f, 'product-01', await realWebp())).json();
  const [fileName] = await readdir(uploads);
  await rm(join(uploads, fileName));
  await mkdir(join(uploads, fileName));
  const originalError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  let response;
  try {
    response = await f.admin({
      path: `/products/product-01/images/${uploaded.id}`, method: 'DELETE',
    });
  } finally {
    console.error = originalError;
  }
  assert.equal(response.status, 204);
  assert.equal(f.db.prepare('SELECT 1 FROM product_images WHERE id = ?').get(uploaded.id), undefined);
  assert.equal(logged.length, 1);
  assert.ok(String(logged[0][0]).includes('Не удалось удалить файл фотографии'));
  assert.ok(String(logged[0][0]).includes(fileName));
  assert.ok(logged[0][1] instanceof Error);
  assert.notEqual(logged[0][1].code, 'ENOENT');
  assert.equal((await stat(join(uploads, fileName))).isDirectory(), true);
  assert.equal((await f.admin({
    path: `/products/product-01/images/${uploaded.id}/content`,
  })).status, 404);
  assert.equal((await fetch(`${f.url}/catalog-images/${fileName}`)).status, 404);

  await rm(join(uploads, fileName), { recursive: true, force: true });
  await writeFile(join(uploads, fileName), await realWebp());
  const oldTime = new Date(Date.now() - imageRecovery.orphanGraceMs - 60_000);
  await utimes(join(uploads, fileName), oldTime, oldTime);
  const reconciliationErrors = [];
  const reconciliation = createImageStore({ assetDirectory: assets, uploadDirectory: uploads })
    .reconcile({
      referencedKeys: adminCatalogRepository(f.db).referencedImageFileKeys(),
      logger: { error: (...args) => reconciliationErrors.push(args.join(' ')) },
    });
  assert.ok(reconciliation.quarantined.includes(fileName));
  assert.deepEqual(reconciliation.missingReferences, []);
  assert.deepEqual(reconciliationErrors, []);
  assert.equal(existsSync(join(uploads, fileName)), false);
});

test('image routes require session, origin and CSRF token', async (t) => {
  const assets = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(assets, { recursive: true, force: true }));
  const uploads = join(assets, 'uploads');
  const f = await adminFixture(t, {
    assetDirectory: assets, uploadDirectory: uploads,
  });
  const { admin } = f;
  const valid = await realWebp();
  const uploaded = await (await uploadImage(f, 'product-01', valid)).json();

  const path = '/products/product-01/images';
  assert.equal((await request(f.url, path, {
    method: 'POST', body: valid, headers: { 'Content-Type': 'image/webp' },
  })).status, 401);
  assert.equal((await admin({
    path, method: 'POST', body: valid, headers: { 'Content-Type': 'image/webp' }, origin: null,
  })).status, 403);
  assert.equal((await admin({
    path, method: 'POST', body: valid, headers: { 'Content-Type': 'image/webp' }, csrf: 'wrong',
  })).status, 403);
  assert.equal((await admin({
    path: `/products/product-01/images/${uploaded.id}`,
    method: 'PATCH', body: { alt: 'Без CSRF' }, csrf: 'wrong',
  })).status, 403);
  assert.equal((await admin({
    path: `/products/product-01/images/${uploaded.id}`, method: 'DELETE', csrf: 'wrong',
  })).status, 403);
  assert.equal((await admin({
    path: '/products/product-01/images/order', method: 'PUT', body: { ids: [uploaded.id] }, csrf: 'wrong',
  })).status, 403);
});

test('image reconciliation quarantines stale orphans and reports missing references', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const assets = join(root, 'assets');
  const uploads = join(root, 'uploads');
  await mkdir(assets, { recursive: true });
  await mkdir(uploads, { recursive: true });
  const now = Date.now();
  const oldTime = new Date(now - imageRecovery.orphanGraceMs - 60_000);
  const referenced = 'upload-11111111-1111-4111-8111-111111111111.webp';
  const orphan = 'upload-22222222-2222-4222-8222-222222222222.webp';
  const recent = 'upload-33333333-3333-4333-8333-333333333333.webp';
  const missing = 'upload-44444444-4444-4444-8444-444444444444.webp';
  const temporary = '.tmp-old-file';
  const keepName = 'keep.txt';
  for (const [name, mtime] of [
    [referenced, oldTime],
    [orphan, oldTime],
    [recent, new Date(now)],
    [temporary, oldTime],
    [keepName, oldTime],
  ]) {
    await writeFile(join(uploads, name), name);
    await utimes(join(uploads, name), mtime, mtime);
  }

  const errors = [];
  const store = createImageStore({ assetDirectory: assets, uploadDirectory: uploads });
  const result = store.reconcile({
    referencedKeys: [referenced, missing],
    now,
    logger: { error: (...args) => errors.push(args.join(' ')) },
  });

  assert.deepEqual([...result.quarantined].sort(), [temporary, orphan].sort());
  assert.deepEqual(result.skippedRecent, [recent]);
  assert.deepEqual(result.missingReferences, [missing]);
  assert.equal(existsSync(join(uploads, referenced)), true);
  assert.equal(existsSync(join(uploads, recent)), true);
  assert.equal(existsSync(join(uploads, keepName)), true);
  assert.equal(existsSync(join(uploads, orphan)), false);
  assert.equal(existsSync(join(uploads, temporary)), false);
  const quarantinedFiles = await readdir(join(uploads, imageRecovery.quarantineDirectory));
  assert.equal(quarantinedFiles.length, 2);
  assert.ok(quarantinedFiles.some((name) => name.endsWith(orphan)));
  assert.ok(quarantinedFiles.some((name) => name.endsWith(temporary)));
  assert.equal(errors.length, 1);
  assert.ok(errors[0].includes(missing));
});

test('startup reconciliation recovers crash leftovers without touching active uploads', async (t) => {
  const assets = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  t.after(() => rm(assets, { recursive: true, force: true }));
  const uploads = join(assets, 'uploads');
  const f = await adminFixture(t, { assetDirectory: assets, uploadDirectory: uploads });
  const stale = await (await uploadImage(f, 'product-01', await realWebp(210, 210))).json();
  const recent = await (await uploadImage(f, 'product-01', await realWebp(220, 220))).json();
  const fileKey = (id) => f.db.prepare('SELECT file_key FROM product_images WHERE id = ?').get(id).file_key;
  const staleKey = fileKey(stale.id);
  const recentKey = fileKey(recent.id);
  const missingId = 'missing-startup-image';
  const missingKey = 'upload-55555555-5555-4555-8555-555555555555.webp';
  const createdAt = new Date().toISOString();
  f.db.prepare('DELETE FROM product_images WHERE id IN (?, ?)').run(stale.id, recent.id);
  f.db.prepare(`
    INSERT INTO product_images (
      id, product_id, file_key, alt, width_px, height_px, position, created_at, updated_at
    ) VALUES (?, 'product-01', ?, 'Потерянный файл', 100, 100, 9, ?, ?)
  `).run(missingId, missingKey, createdAt, createdAt);
  const oldTime = new Date(Date.now() - imageRecovery.orphanGraceMs - 60_000);
  await utimes(join(uploads, staleKey), oldTime, oldTime);

  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    await f.stop();
    await f.start();
  } finally {
    console.error = originalError;
  }

  const reconciliation = f.app.locals.imageReconciliation;
  assert.ok(reconciliation.quarantined.includes(staleKey));
  assert.ok(reconciliation.skippedRecent.includes(recentKey));
  assert.ok(reconciliation.missingReferences.includes(missingKey));
  assert.equal(existsSync(join(uploads, staleKey)), false);
  assert.equal(existsSync(join(uploads, recentKey)), true);
  const quarantineFiles = await readdir(join(uploads, imageRecovery.quarantineDirectory));
  assert.ok(quarantineFiles.some((name) => name.endsWith(staleKey)));
  assert.ok(errors.some((message) => message.includes(missingKey)));
  assert.ok(f.db.prepare('SELECT 1 FROM product_images WHERE id = ?').get(missingId));
});

function holdWriteLockWorker(path, sql, params, delay = 300) {
  const code = `
    const { DatabaseSync } = require('node:sqlite');
    const { parentPort, workerData } = require('node:worker_threads');
    const db = new DatabaseSync(workerData.path, { enableForeignKeyConstraints: true, timeout: 5000 });
    db.exec('BEGIN IMMEDIATE');
    db.prepare(workerData.sql).run(...workerData.params);
    parentPort.postMessage('locked');
    setTimeout(() => {
      db.exec('COMMIT');
      db.close();
      parentPort.postMessage('committed');
    }, workerData.delay);
  `;
  const worker = new Worker(code, { eval: true, workerData: { path, sql, params, delay } });
  return new Promise((resolve, reject) => {
    let locked = false;
    worker.on('message', (message) => {
      if (message === 'locked' && !locked) {
        locked = true;
        resolve({
          committed: new Promise((resolveCommitted) => {
            worker.once('message', (done) => {
              if (done === 'committed') resolveCommitted();
            });
          }),
          terminate: () => worker.terminate(),
        });
      }
    });
    worker.once('error', reject);
  });
}

test('concurrent connections merge partial updates and return domain conflicts', async (t) => {
  const f = await adminFixture(t);
  const { admin } = f;
  const product = await (await admin({ path: '/products/product-01' })).json();
  const category = await (await admin({ path: '/categories' })).json()
    .then((categories) => categories.find(({ id }) => id === product.categoryId));

  let lock = await holdWriteLockWorker(
    f.path,
    'UPDATE products SET name = ? WHERE id = ?',
    ['Название другого процесса', product.id],
  );
  const productResponse = await admin({
    path: `/products/${product.id}`, method: 'PATCH', body: { priceFrom: 321_000 },
  });
  await lock.committed;
  assert.equal(productResponse.status, 200);
  const mergedProduct = await productResponse.json();
  assert.equal(mergedProduct.name, 'Название другого процесса');
  assert.equal(mergedProduct.priceFrom, 321_000);

  lock = await holdWriteLockWorker(
    f.path,
    'UPDATE categories SET name = ? WHERE id = ?',
    ['Категория другого процесса', category.id],
  );
  const categoryResponse = await admin({
    path: `/categories/${category.id}`, method: 'PATCH', body: { slug: 'kategoriya-drugogo-processa' },
  });
  await lock.committed;
  assert.equal(categoryResponse.status, 200);
  const mergedCategory = await categoryResponse.json();
  assert.equal(mergedCategory.name, 'Категория другого процесса');
  assert.equal(mergedCategory.slug, 'kategoriya-drugogo-processa');

  const created = await (await admin({
    path: '/categories', method: 'POST', body: { name: 'Пустая категория' },
  })).json();
  lock = await holdWriteLockWorker(
    f.path,
    `INSERT INTO products (
      id, slug, category_id, name, description, price_from, width_mm, height_mm, depth_mm,
      material_codes_json
    ) VALUES (?, ?, ?, ?, '', 1000, 100, 100, 100, '[]')`,
    [`race-${randomUUID()}`, `race-${randomUUID()}`, created.id, 'Товар другого процесса'],
  );
  const deleteResponse = await admin({ path: `/categories/${created.id}`, method: 'DELETE' });
  await lock.committed;
  assert.equal(deleteResponse.status, 409);
  assert.equal((await deleteResponse.json()).error.code, 'category_in_use');
  assert.ok(f.db.prepare('SELECT 1 FROM categories WHERE id = ?').get(created.id));

  const uploaded = await (await uploadImage(f, product.id, await realWebp(123, 124))).json();
  lock = await holdWriteLockWorker(
    f.path,
    `INSERT INTO product_images (
      id, product_id, file_key, alt, width_px, height_px, position
    ) VALUES (?, ?, ?, '', 10, 10, 99)`,
    [`race-image-${randomUUID()}`, product.id, 'race-shared-file.webp'],
  );
  const reorderResponse = await admin({
    path: `/products/${product.id}/images/order`,
    method: 'PUT',
    body: { ids: [uploaded.id] },
  });
  await lock.committed;
  assert.equal(reorderResponse.status, 400);
  assert.equal((await reorderResponse.json()).error.code, 'invalid_input');
});
