import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { testContact } from '../../src/data/requests.js';
import { calculateEstimate, defaultConfiguration, defaultDimensions } from '../../src/domain/estimate.js';
import { assetDirectory } from '../config.js';
import { initializeDatabase, openDatabase } from '../db/database.js';
import { fixture } from './fixture.js';

const requestBody = (context = {}) => ({ version: 1, topic: 'measurement', contact: testContact, context });
const post = (url, body) => fetch(`${url}/api/requests`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

async function get(url, path, status = 200) {
  const response = await fetch(`${url}/api${path}`);
  assert.equal(response.status, status);
  return response.json();
}

const bedroom = { id: 'product-01', slug: 'vstroennyy-shkaf-v-spalnyu' };
const input = { ...defaultConfiguration, dimensions: defaultDimensions, options: ['shelves'] };

test('migration and seed are replay-safe and preserve edits and removals', async (t) => {
  const f = await fixture(t);
  const count = (table) => f.db.prepare(`SELECT count(*) AS total FROM ${table}`).get().total;
  initializeDatabase(f.db);
  assert.equal(count('schema_migrations'), 5);
  assert.equal(count('seed_runs'), 1);
  assert.equal(count('categories'), 3);
  assert.equal(count('products'), 6);
  assert.equal(count('product_images'), 6);
  assert.equal(count('product_specifications'), 18);
  f.db.prepare('UPDATE products SET price_from = ?, visible = 0 WHERE id = ?').run(151000, bedroom.id);
  f.db.prepare('DELETE FROM products WHERE id = ?').run('product-02');
  await f.stop();
  await f.start();
  assert.equal(count('products'), 5);
  assert.equal(count('product_images'), 5);
  assert.equal(count('product_specifications'), 15);
  const edited = f.db.prepare('SELECT price_from, visible FROM products WHERE id = ?').get(bedroom.id);
  assert.equal(edited.price_from, 151000);
  assert.equal(edited.visible, 0);
  assert.throws(() => f.db.prepare('DELETE FROM categories WHERE id = ?').run('category-built'), /FOREIGN KEY/);
});

test('migration 002 updates updated_at without changing created_at or recursing', async (t) => {
  const f = await fixture(t);
  const response = await post(f.url, requestBody());
  const requestId = (await response.json()).id;
  f.db.exec('PRAGMA recursive_triggers = ON');
  const oldUpdatedAt = '2000-01-01T00:00:00.000Z';
  const isoDate = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  const cases = [
    ['categories', 'category-built', 'name = ?', 'Обновлённая категория'],
    ['products', bedroom.id, 'price_from = ?', 151000],
    ['product_images', 'image-01', 'alt = ?', 'Обновлённое описание изображения'],
    ['product_specifications', 'product-01-spec-1', 'value = ?', 'Обновлённое значение'],
    ['requests', requestId, 'topic = ?', 'project'],
  ];
  for (const [table, id, assignment, value] of cases) {
    f.db.prepare(`UPDATE ${table} SET updated_at = ? WHERE id = ?`).run(oldUpdatedAt, id);
    const before = f.db.prepare(`SELECT created_at FROM ${table} WHERE id = ?`).get(id);
    f.db.prepare(`UPDATE ${table} SET ${assignment} WHERE id = ?`).run(value, id);
    const after = f.db.prepare(`SELECT created_at, updated_at FROM ${table} WHERE id = ?`).get(id);
    assert.notEqual(after.updated_at, oldUpdatedAt, table);
    assert.match(after.updated_at, isoDate, table);
    assert.equal(after.created_at, before.created_at, table);
  }
});

test('migration 002 upgrades a database initialized with only migration 001', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'karkas-legacy-'));
  const path = join(directory, 'legacy.sqlite');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const legacy = new DatabaseSync(path);
  try {
    legacy.exec(`CREATE TABLE schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ) STRICT`);
    legacy.exec(readFileSync(new URL('../db/migrations/001-initial.sql', import.meta.url), 'utf8'));
    legacy.prepare('INSERT INTO schema_migrations (filename) VALUES (?)').run('001-initial.sql');
    legacy.prepare('INSERT INTO categories (id, slug, name, position) VALUES (?, ?, ?, ?)')
      .run('legacy-category', 'legacy-category', 'Старая категория', 7);
  } finally {
    legacy.close();
  }
  const upgraded = openDatabase(path);
  try {
    const migrations = upgraded.prepare('SELECT filename FROM schema_migrations ORDER BY filename').all()
      .map(({ filename }) => filename);
    assert.deepEqual(migrations, [
      '001-initial.sql', '002-updated-at-triggers.sql', '003-admin-auth.sql',
      '004-admin-panel.sql', '005-requests-cursor-indexes.sql',
    ]);
    const before = upgraded.prepare('SELECT name, created_at FROM categories WHERE id = ?').get('legacy-category');
    assert.equal(before.name, 'Старая категория');
    upgraded.prepare('UPDATE categories SET updated_at = ? WHERE id = ?')
      .run('2000-01-01T00:00:00.000Z', 'legacy-category');
    upgraded.prepare('UPDATE categories SET name = ? WHERE id = ?').run('Обновлённая категория', 'legacy-category');
    const after = upgraded.prepare('SELECT name, created_at, updated_at FROM categories WHERE id = ?').get('legacy-category');
    assert.equal(after.name, 'Обновлённая категория');
    assert.equal(after.created_at, before.created_at);
    assert.notEqual(after.updated_at, '2000-01-01T00:00:00.000Z');
  } finally {
    upgraded.close();
  }
});

test('catalog images are served only while used by a published product', async (t) => {
  const { db, url } = await fixture(t);
  const published = await fetch(`${url}/catalog-images/project-1.webp`);
  assert.equal(published.status, 200);
  assert.equal(published.headers.get('content-type'), 'image/webp');
  assert.equal(published.headers.get('cache-control'), 'no-store');
  assert.ok((await published.arrayBuffer()).byteLength > 0);

  for (const path of [
    '/catalog-images/share-preview.webp',
    '/catalog-images/..%2Fproject-1.webp',
    '/assets/project-1.webp',
  ]) {
    assert.equal((await fetch(url + path)).status, 404, path);
  }

  db.prepare('UPDATE products SET visible = 0 WHERE id = ?').run(bedroom.id);
  const hidden = await fetch(`${url}/catalog-images/project-1.webp`);
  assert.equal(hidden.status, 404);
  assert.equal(hidden.headers.get('cache-control'), 'no-store');
  assert.equal((await hidden.json()).error.code, 'not_found');
  assert.ok(existsSync(join(assetDirectory, 'project-1.webp')));

  db.prepare(`
    INSERT INTO product_images (id, product_id, file_key, alt, width_px, height_px, position)
    VALUES ('shared-cover', 'product-02', 'project-1.webp', 'Shared cover', 510, 510, 1)
  `).run();
  const shared = await fetch(`${url}/catalog-images/project-1.webp`);
  assert.equal(shared.status, 200);
  assert.ok((await shared.arrayBuffer()).byteLength > 0);

  db.prepare('UPDATE products SET visible = 0 WHERE id = ?').run('product-02');
  assert.equal((await fetch(`${url}/catalog-images/project-1.webp`)).status, 404);

  db.prepare(`
    INSERT INTO product_images (id, product_id, file_key, alt, width_px, height_px, position)
    VALUES ('missing-file', 'product-03', 'missing-file.webp', 'Missing', 510, 510, 1)
  `).run();
  assert.equal((await fetch(`${url}/catalog-images/missing-file.webp`)).status, 404);
});

test('public catalog preserves the product contract, image order and assets', async (t) => {
  const f = await fixture(t);
  const categories = await get(f.url, '/categories');
  assert.deepEqual(categories.map(({ id }) => id), ['category-built', 'category-walk', 'category-media']);
  const products = await get(f.url, '/products');
  assert.deepEqual(products.map(({ id }) => id), ['product-06', 'product-05', 'product-04', 'product-03', 'product-02', 'product-01']);
  f.db.prepare('UPDATE product_images SET position = 1 WHERE product_id = ?').run(bedroom.id);
  f.db.prepare(`
    INSERT INTO product_images (id, product_id, file_key, alt, width_px, height_px, position)
    VALUES ('cover-test', ?, 'project-2.webp', 'Cover', 510, 510, 0)
  `).run(bedroom.id);
  const product = await get(f.url, `/products/${bedroom.slug}`);
  assert.equal(product.categoryId, categories[0].id);
  assert.deepEqual(product.dimensions, { width: 3200, height: 2700, depth: 600 });
  assert.equal(product.priceFrom, 168000);
  assert.equal(product.specifications.length, 3);
  assert.deepEqual(product.images.map(({ id }) => id), ['cover-test', 'image-01']);
  const image = await fetch(f.url + product.images[0].src);
  assert.equal(image.headers.get('content-type'), 'image/webp');
  assert.ok((await image.arrayBuffer()).byteLength > 0);
  const related = await get(f.url, `/products/${bedroom.slug}/related`);
  assert.deepEqual(related.map(({ id }) => id), ['product-02']);
});

test('catalog searches Russian text, combines filters and sorts by price', async (t) => {
  const { url } = await fixture(t);
  const matches = await get(url, '/products?' + new URLSearchParams({ q: 'ПРИХОЖУЮ СЪЕМНЫМИ', material: 'mdf' }));
  assert.deepEqual(matches.map(({ id }) => id), ['product-02']);
  const filters = 'category=stellazhi-i-tv-zony&material=mdf&min=137000&max=178000';
  const asc = await get(url, `/products?${filters}&sort=price-asc`);
  assert.deepEqual(asc.map(({ priceFrom }) => priceFrom), [137000, 178000]);
  const desc = await get(url, `/products?${filters}&sort=price-desc`);
  assert.deepEqual(desc.map(({ priceFrom }) => priceFrom), [178000, 137000]);
  assert.deepEqual(await get(url, '/products?max=0'), []);
  for (const search of [
    'min=9&max=1', 'material=bad', 'q=1&q=2', 'min=-1', 'sort=bad', 'q=' + 'a'.repeat(121),
    'max=abc', 'min=', 'max=', 'material=', 'sort=', 'category=', 'unknown=1',
  ]) {
    assert.equal((await get(url, `/products?${search}`, 400)).error.code, 'invalid_filters');
  }
  assert.equal((await get(url, '/products?q=')).length, 6);
  assert.equal((await get(url, '/products?category=missing', 404)).error.code, 'not_found');
});

test('production frontend serves assets and HTML SPA fallback without masking API or missing files', async (t) => {
  const frontend = await mkdtemp(join(tmpdir(), 'karkas-frontend-'));
  t.after(() => rm(frontend, { recursive: true, force: true }));
  await mkdir(join(frontend, 'assets'), { recursive: true });
  await writeFile(join(frontend, 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>');
  await writeFile(join(frontend, 'assets', 'app-abc123.js'), 'console.log("app");');
  const { url } = await fixture(t, { frontend });

  const shell = await fetch(`${url}/`);
  assert.equal(shell.status, 200);
  assert.match(shell.headers.get('content-type'), /^text\/html/);
  assert.match(await shell.text(), /id="root"/);

  for (const path of ['/catalog', '/product/vstroennyy-shkaf-v-spalnyu', '/favorites', '/configurator?x=1']) {
    const response = await fetch(`${url}${path}`, { headers: { Accept: 'text/html' } });
    assert.equal(response.status, 200, path);
    assert.match(await response.text(), /id="root"/, path);
  }

  const asset = await fetch(`${url}/assets/app-abc123.js`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type'), /javascript/);
  assert.equal(await asset.text(), 'console.log("app");');

  for (const path of ['/assets/missing.js', '/missing.webp', '/api/unknown']) {
    const response = await fetch(`${url}${path}`);
    assert.equal(response.status, 404, path);
    assert.equal((await response.json()).error.code, 'not_found', path);
  }
  const nonHtml = await fetch(`${url}/catalog`, { headers: { Accept: 'application/json' } });
  assert.equal(nonHtml.status, 404);
  assert.equal((await nonHtml.json()).error.code, 'not_found');
});

test('catalog price, search length and sort boundaries follow validated filters', async (t) => {
  const { url } = await fixture(t);
  const prices = async (search) => (await get(url, `/products?${search}`)).map(({ priceFrom }) => priceFrom);

  assert.deepEqual(await prices('min=137000&max=137000'), [137000]);
  assert.deepEqual(await prices('min=178000&max=178000'), [178000]);
  assert.deepEqual(await prices('min=137000&max=139000'), [137000, 139000]);
  assert.deepEqual(await prices('min=0&max=0'), []);
  assert.deepEqual(await prices('min=9007199254740991'), []);
  assert.deepEqual(await prices('min=0'), [137000, 178000, 142000, 254000, 139000, 168000]);
  assert.deepEqual(await prices('category=garderobnye&material=ldsp'), [142000]);
  assert.equal((await get(url, `/products?q=${'я'.repeat(120)}`)).length, 0);

  for (const search of ['min=9007199254740992', 'max=9007199254740992']) {
    assert.equal((await get(url, `/products?${search}`, 400)).error.code, 'invalid_filters', search);
  }
});

test('hidden products are absent from lists, detail, related results and requests', async (t) => {
  const { db, url } = await fixture(t);
  db.prepare('UPDATE products SET visible = 0 WHERE id = ?').run(bedroom.id);
  assert.equal((await get(url, '/products')).length, 5);
  for (const slug of [bedroom.slug, 'missing-product']) {
    assert.equal((await get(url, `/products/${slug}`, 404)).error.code, 'not_found');
    assert.equal((await get(url, `/products/${slug}/related`, 404)).error.code, 'not_found');
  }
  assert.deepEqual(await get(url, '/products/shkaf-v-prihozhuyu/related'), []);
  assert.equal((await post(url, requestBody({ product: bedroom }))).status, 404);
  assert.equal(db.prepare('SELECT count(*) AS total FROM requests').get().total, 0);
});

test('requests use database snapshots and server calculations and survive a restart', async (t) => {
  const f = await fixture(t);
  const response = await post(f.url, requestBody({
    product: { ...bedroom, name: 'Client value', dimensions: { width: 1 } },
    calculation: { input, estimate: { total: 1, workingDays: 99, pricingVersion: 'client' } },
  }));
  assert.equal(response.status, 201);
  const receipt = await response.json();
  assert.match(receipt.id, /^[\da-f-]{36}$/);
  assert.equal(receipt.mode, 'server');
  assert.ok(Number.isFinite(Date.parse(receipt.createdAt)));
  await f.stop();
  await f.start();
  const read = () => f.db.prepare('SELECT * FROM requests WHERE id = ?').get(receipt.id);
  const row = read();
  assert.equal(row.created_at, receipt.createdAt);
  assert.equal(row.contact_id, testContact.id);
  assert.equal(row.product_id, bedroom.id);
  const product = JSON.parse(row.product_snapshot_json);
  assert.equal(product.name, 'Встроенный шкаф в спальню');
  assert.equal(product.dimensions.width, 3200);
  assert.deepEqual(JSON.parse(row.calculation_json), { input, estimate: calculateEstimate(input) });
  assert.equal(JSON.parse(row.calculation_json).estimate.total, 168000);
  f.db.prepare('DELETE FROM products WHERE id = ?').run(bedroom.id);
  assert.equal(read().product_id, null);
  assert.deepEqual(JSON.parse(read().product_snapshot_json), product);
});

test('product-only, configuration-only and general requests have no estimate', async (t) => {
  const { db, url } = await fixture(t);
  const ids = [];
  for (const context of [{ product: bedroom }, { configuration: defaultConfiguration }, {}]) {
    const response = await post(url, requestBody(context));
    assert.equal(response.status, 201);
    ids.push((await response.json()).id);
  }
  assert.equal(new Set(ids).size, 3);
  const read = db.prepare('SELECT * FROM requests WHERE id = ?');
  const [product, configuration, general] = ids.map((id) => read.get(id));
  assert.ok(product.product_snapshot_json);
  assert.equal(product.configuration_json, null);
  assert.equal(configuration.product_id, null);
  assert.deepEqual(JSON.parse(configuration.configuration_json), defaultConfiguration);
  assert.equal(general.product_snapshot_json, null);
  for (const row of [product, configuration, general]) assert.equal(row.calculation_json, null);
});

test('request validation rejects invalid dimensions, contact, configuration, and options', async (t) => {
  const { url, db } = await fixture(t);
  const badRequests = [
    { ...requestBody(), contact: { kind: 'test', id: 'other@example.invalid' } },
    requestBody({ configuration: { ...defaultConfiguration, facade: 'unknown' } }),
    requestBody({ calculation: { input: { ...input, dimensions: { ...defaultDimensions, width: 999 } } } }),
    requestBody({ calculation: { input: { ...input, options: ['shelves', 'shelves'] } } }),
    requestBody({ calculation: { estimate: { total: 1 } } }),
  ];
  for (const body of badRequests) {
    const response = await post(url, body);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'invalid_request');
  }
  assert.equal(db.prepare('SELECT count(*) AS total FROM requests').get().total, 0);
});

test('body limits, parse errors and rate limiting use structured errors', async (t) => {
  const { url } = await fixture(t);
  const denied = await fetch(`${url}/api/requests`, { method: 'POST', body: 'text' });
  assert.equal(denied.status, 415);
  const broken = await fetch(`${url}/api/requests`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
  });
  assert.equal(broken.status, 400);
  assert.equal((await broken.json()).error.code, 'invalid_input');
  const large = await post(url, { data: 'a'.repeat(8192) });
  assert.equal(large.status, 413);
  assert.equal((await large.json()).error.code, 'body_too_large');
  for (let i = 0; i < 2; i++) assert.equal((await post(url, requestBody())).status, 201);
  const limited = await post(url, requestBody());
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('Retry-After')) > 0);
  assert.equal((await limited.json()).error.code, 'rate_limited');
});

test('the public API has no administrative reads, writes or uploads', async (t) => {
  const { url } = await fixture(t);
  for (const [method, path] of [
    ['GET', '/requests'], ['GET', '/requests/some-id'], ['POST', '/admin/login'],
    ['POST', '/products'], ['PATCH', `/products/${bedroom.slug}`], ['DELETE', '/categories/demo'], ['POST', '/uploads'],
  ]) {
    const response = await fetch(`${url}/api${path}`, { method });
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, 'not_found');
  }
  for (const path of ['/admin/requests', '/admin/requests/some-id', '/admin/overview']) {
    const response = await fetch(`${url}/api${path}`);
    assert.equal(response.status, 401, path);
    assert.equal((await response.json()).error.code, 'unauthenticated');
  }
});

test('calculator legacy pricing, rounding and quote options remain unchanged', () => {
  const result = calculateEstimate(input);
  assert.deepEqual(result.lines.map(({ amount }) => amount), [109000, 33500, 25500]);
  assert.equal(result.workingDays, 12);
  assert.equal(result.pricingVersion, 'legacy-v1');
  assert.deepEqual(calculateEstimate({ ...input, options: [] }), result);
  assert.equal(calculateEstimate({ ...input, dimensions: { ...defaultDimensions, depth: 500 } }), null);
});
