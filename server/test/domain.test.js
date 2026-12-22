import assert from 'node:assert/strict';
import test from 'node:test';
import { requests } from '../../src/data/api.js';
import { categories, products } from '../../src/data/catalog-seed.js';
import { storedFavoriteIds, toggleFavoriteId, visibleFavoriteIds } from '../../src/data/favorites-storage.js';
import { testContact } from '../../src/data/requests.js';
import { CatalogQueryError, queryCatalog } from '../../src/domain/catalog.js';
import { adminLoginPath, safeAdminRedirect, validateLoginForm } from '../../src/domain/admin.js';
import { defaultConfiguration } from '../../src/domain/estimate.js';

const published = products.filter(({ visible }) => visible);
const query = (search) => queryCatalog(published, categories, new URLSearchParams(search));

test('shared catalog query validates filters consistently for server and static adapters', () => {
  assert.deepEqual(query('').map(({ id }) => id), ['product-06', 'product-05', 'product-04', 'product-03', 'product-02', 'product-01']);
  assert.deepEqual(query('q=').map(({ id }) => id), query('').map(({ id }) => id));
  assert.deepEqual(query('q=' + 'a'.repeat(120)), []);
  assert.deepEqual(query('max=0'), []);
  const filters = 'category=stellazhi-i-tv-zony&material=mdf&min=137000&max=178000';
  assert.deepEqual(query(`${filters}&sort=price-asc`).map(({ priceFrom }) => priceFrom), [137000, 178000]);
  assert.deepEqual(query(`${filters}&sort=price-desc`).map(({ priceFrom }) => priceFrom), [178000, 137000]);
  assert.deepEqual(query('q=ПРИХОЖУЮ СЪЕМНЫМИ&material=mdf').map(({ id }) => id), ['product-02']);

  for (const search of [
    'min=9&max=1', 'min=-1', 'max=abc', 'min=', 'max=', 'material=bad', 'material=',
    'sort=bad', 'sort=', 'q=1&q=2', 'q=' + 'a'.repeat(121), 'unknown=1', 'category=',
    'category=Bad_Slug',
  ]) {
    assert.throws(() => query(search), (error) => error instanceof CatalogQueryError &&
      error.code === 'invalid_filters', search);
  }
  assert.throws(() => query('category=missing'), (error) => error instanceof CatalogQueryError &&
    error.code === 'not_found');
});

test('server request adapter rejects missing context and accepts requests without product or estimate', async (t) => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({
      id: 'server-id', createdAt: '2026-01-01T00:00:00.000Z', mode: 'server',
    }), { status: 201, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const base = { version: 1, topic: 'project', contact: testContact };
  for (const invalid of [base, { ...base, context: null }, { ...base, context: [] }, null]) {
    await assert.rejects(() => requests.create(invalid), (error) => error instanceof Error &&
      !(error instanceof TypeError) && error.code === 'invalid_request' &&
      error.message === 'Проверьте данные проекта.');
  }
  assert.equal(calls.length, 0);

  const general = await requests.create({ ...base, context: {} });
  assert.equal(general.mode, 'server');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/requests');
  assert.deepEqual(calls[0].body.context, { product: null });

  const configured = await requests.create({
    ...base, topic: 'measurement', context: { configuration: defaultConfiguration },
  });
  assert.equal(configured.id, 'server-id');
  assert.deepEqual(calls[1].body.context, { product: null, configuration: defaultConfiguration });
  assert.equal('calculation' in calls[1].body.context, false);
});

test('admin redirects stay inside /admin and client login validation matches server boundaries', () => {
  assert.equal(safeAdminRedirect('/admin'), '/admin');
  assert.equal(safeAdminRedirect('/admin/users?tab=1#top'), '/admin/users?tab=1#top');
  for (const unsafe of [
    null, '', 'https://evil.example/admin', '//evil.example/admin', '/catalog',
    '/admin/login', '/admin/login/', '/admin/LOGIN', '/admin/Login/users',
    '/admin/../catalog', '/admin\\evil', '/adminfoo', '/admin%0a', 'javascript:alert(1)',
  ]) {
    assert.equal(safeAdminRedirect(unsafe), '/admin', String(unsafe));
  }
  assert.equal(safeAdminRedirect('/admin/login-history'), '/admin/login-history');
  assert.equal(adminLoginPath('/admin'), '/admin/login');
  assert.equal(adminLoginPath('/admin?tab=1'), `/admin/login?next=${encodeURIComponent('/admin?tab=1')}`);
  assert.equal(adminLoginPath('https://evil.example/admin'), '/admin/login');

  assert.deepEqual(validateLoginForm({ email: '  Admin@Example.Invalid ', password: 'длинный пароль' }).errors, {});
  assert.deepEqual(
    validateLoginForm({ email: '  Admin@Example.Invalid ', password: 'длинный пароль' }).values,
    { email: 'admin@example.invalid', password: 'длинный пароль' },
  );
  assert.ok(validateLoginForm({ email: '', password: '' }).errors.email);
  assert.ok(validateLoginForm({ email: 'not-an-email', password: 'x' }).errors.email);
  assert.ok(validateLoginForm({ email: 'admin@example.invalid', password: '' }).errors.password);
  assert.ok(validateLoginForm({ email: 'admin@example.invalid', password: 'я'.repeat(65) }).errors.password);
  assert.equal(validateLoginForm({ email: 'admin@example.invalid', password: 'я'.repeat(64) }).errors.password, undefined);
});

test('favorites hide unconfirmed ids until the catalog loads and drop hidden or removed products afterwards', () => {
  const saved = ['product-01', 'product-02', 'product-01', 'removed', 42];
  assert.deepEqual(storedFavoriteIds(saved), ['product-01', 'product-02', 'removed']);
  assert.deepEqual(visibleFavoriteIds(saved, undefined), []);
  assert.deepEqual(visibleFavoriteIds(saved, null), []);
  const loaded = [{ id: 'product-01' }, { id: 'product-03' }];
  assert.deepEqual(visibleFavoriteIds(saved, loaded), ['product-01']);
  assert.deepEqual(toggleFavoriteId(saved, 'product-03', loaded), ['product-01', 'product-03']);
  assert.deepEqual(toggleFavoriteId(saved, 'product-01', loaded), []);
  assert.deepEqual(toggleFavoriteId(saved, 'hidden', loaded), ['product-01']);
  assert.deepEqual(toggleFavoriteId(saved, 'product-03', undefined), ['product-01', 'product-02', 'removed', 'product-03']);
});
