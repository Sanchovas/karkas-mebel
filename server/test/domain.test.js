import assert from 'node:assert/strict';
import test from 'node:test';
import { requests } from '../../src/data/api.js';
import { categories, products } from '../../src/data/catalog-seed.js';
import { storedFavoriteIds, toggleFavoriteId, visibleFavoriteIds } from '../../src/data/favorites-storage.js';
import { testContact } from '../../src/data/requests.js';
import { CatalogQueryError, queryCatalog } from '../../src/domain/catalog.js';
import { adminLoginPath, safeAdminRedirect, validateLoginForm } from '../../src/domain/admin.js';
import {
  adminLimits,
  firstError,
  slugify,
  validateCategoryFields,
  validateImageAltFields,
  validateOrderFields,
  validateProductFields,
} from '../../src/domain/admin-catalog.js';
import { defaultConfiguration } from '../../src/domain/estimate.js';
import {
  adminRequestLimits,
  formatRequestDate,
  isRequestStatus,
  requestStatuses,
  validateRequestStatusFields,
} from '../../src/domain/admin-requests.js';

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

test('admin catalog domain rules: slugs, categories, products, dimensions and order', () => {
  assert.equal(slugify('Встроенный шкаф «Люкс»'), 'vstroennyy-shkaf-lyuks');
  assert.equal(slugify('  Ёлка и Щука  '), 'elka-i-shchuka');
  assert.equal(slugify('ТВ-зона 2026'), 'tv-zona-2026');
  assert.equal(slugify('!!!', 'tovar'), 'tovar');
  assert.equal(slugify('я'.repeat(200), 'tovar').length, adminLimits.slugMax);
  assert.equal(/-$/.test(slugify(`${'a'.repeat(119)} б`, 'tovar')), false);

  const category = validateCategoryFields({ name: '  Шкафы  ' });
  assert.deepEqual(category, { errors: {}, values: { name: 'Шкафы' } });
  assert.ok(validateCategoryFields({ name: ' ' }).errors.name);
  assert.ok(validateCategoryFields({ name: 'я'.repeat(81) }).errors.name);
  assert.ok(validateCategoryFields({ name: 'Шкафы', slug: 'Bad_Slug' }).errors.slug);
  assert.ok(validateCategoryFields({ name: 'Шкафы', extra: true }).errors._form);
  assert.ok(validateCategoryFields({}).errors.name);
  assert.equal(validateCategoryFields({ name: 'Шкафы', slug: 'shkafy' }).values.slug, 'shkafy');
  assert.equal(validateCategoryFields({}, { partial: true }).errors._form !== undefined, true);
  assert.deepEqual(validateCategoryFields({ name: 'Новое' }, { partial: true }).values, { name: 'Новое' });
  assert.ok(validateCategoryFields({ slug: '' }, { partial: true }).errors.slug);

  const input = (overrides = {}) => ({
    name: 'Шкаф',
    slug: 'shkaf',
    categoryId: 'category-built',
    description: 'Описание шкафа',
    priceFrom: 100_000,
    dimensions: { width: 2000, height: 2400, depth: 600 },
    materialCodes: ['ldsp', 'glass'],
    specifications: [{ name: 'Фасад', value: 'ЛДСП' }, { name: 'Ручки', value: 'Скрытые' }],
    visible: true,
    ...overrides,
  });
  const valid = validateProductFields(input());
  assert.deepEqual(valid.errors, {});
  assert.deepEqual(valid.values, input());
  assert.deepEqual(validateProductFields(input({ visible: false, specifications: [] })).errors, {});
  assert.deepEqual(validateProductFields(input({ priceFrom: 0 })).errors, {});
  assert.deepEqual(validateProductFields(input({ priceFrom: 100_000_000 })).errors, {});
  assert.ok(validateProductFields(input({ priceFrom: -1 })).errors.priceFrom);
  assert.ok(validateProductFields(input({ priceFrom: 100_000_001 })).errors.priceFrom);
  assert.ok(validateProductFields(input({ priceFrom: 1.5 })).errors.priceFrom);
  assert.ok(validateProductFields(input({ priceFrom: '100' })).errors.priceFrom);
  assert.deepEqual(validateProductFields(input({ dimensions: { width: 100, height: 20_000, depth: 100 } })).errors, {});
  assert.ok(validateProductFields(input({ dimensions: { width: 99, height: 1000, depth: 500 } })).errors.width);
  assert.ok(validateProductFields(input({ dimensions: { width: 1000, height: 20_001, depth: 500 } })).errors.height);
  assert.ok(validateProductFields(input({ dimensions: { width: 1000, height: 1000, depth: 500, extra: 1 } })).errors.dimensions);
  assert.ok(validateProductFields(input({ dimensions: { width: 1000, height: 1000 } })).errors.dimensions);
  assert.ok(validateProductFields(input({ materialCodes: [] })).errors.materialCodes);
  assert.ok(validateProductFields(input({ materialCodes: ['ldsp', 'ldsp'] })).errors.materialCodes);
  assert.ok(validateProductFields(input({ materialCodes: ['wood'] })).errors.materialCodes);
  assert.ok(validateProductFields(input({ specifications: [{ name: 'А', value: 'Б', extra: 1 }] })).errors['specifications.0']);
  assert.ok(validateProductFields(input({ specifications: [{ name: ' ', value: 'Б' }] })).errors['specifications.0.name']);
  assert.ok(validateProductFields(input({ specifications: [{ name: 'А', value: ' ' }] })).errors['specifications.0.value']);
  assert.ok(validateProductFields(input({ specifications: Array.from({ length: 31 }, () => ({ name: 'А', value: 'Б' })) })).errors.specifications);
  assert.ok(validateProductFields(input({ visible: 1 })).errors.visible);
  assert.ok(validateProductFields(input({ extra: true })).errors._form);
  assert.equal(validateProductFields(input({ slug: '' }), { partial: true }).errors.slug !== undefined, true);

  const alt = validateImageAltFields({ alt: '  Описание фото  ' });
  assert.deepEqual(alt, { errors: {}, values: { alt: 'Описание фото' } });
  assert.ok(validateImageAltFields({ alt: '   ' }).errors.alt);
  assert.ok(validateImageAltFields({ alt: 'я'.repeat(adminLimits.altMax + 1) }).errors.alt);
  assert.ok(validateImageAltFields({ alt: 'Ок', extra: true }).errors._form);
  assert.ok(validateImageAltFields({}).errors.alt);
  assert.ok(validateImageAltFields(null).errors._form);
  assert.equal(validateProductFields({ visible: true }, { partial: true }).values.visible, true);
  assert.deepEqual(validateProductFields({ specifications: [] }, { partial: true }).values, { specifications: [] });
  assert.ok(validateProductFields({}, { partial: true }).errors._form);
  assert.equal(firstError({ name: 'Ошибка имени', _form: '' }), 'Ошибка имени');
  assert.equal(firstError({ _form: 'Общая ошибка', name: 'Ошибка имени' }), 'Общая ошибка');

  assert.deepEqual(
    validateOrderFields({ ids: ['b', 'a', 'c'] }, ['a', 'b', 'c']).values,
    { ids: ['b', 'a', 'c'] },
  );
  for (const body of [
    { ids: ['b', 'a'] }, { ids: ['b', 'a', 'a'] }, { ids: ['b', 'a', 'c', 'd'] },
    { ids: ['b', 'a', 3] }, { ids: 'abc' }, [], null, { ids: ['b', 'a', 'c'], extra: true },
  ]) {
    assert.ok(validateOrderFields(body, ['a', 'b', 'c']).errors.ids, JSON.stringify(body));
  }
});

test('admin request domain rules: statuses, validation and date formatting', () => {
  assert.deepEqual(requestStatuses, {
    new: 'Новая',
    in_progress: 'В работе',
    done: 'Завершена',
    canceled: 'Отменена',
  });
  assert.deepEqual(adminRequestLimits, { limitDefault: 50, limitMax: 100 });
  for (const status of ['new', 'in_progress', 'done', 'canceled']) {
    assert.equal(isRequestStatus(status), true);
    assert.deepEqual(validateRequestStatusFields({ status }), { errors: {}, values: { status } });
  }
  for (const status of ['', 'NEW', 'processed', null, undefined, 1]) {
    assert.equal(isRequestStatus(status), false);
    assert.ok(validateRequestStatusFields({ status }).errors.status);
  }
  for (const body of [
    {}, { status: 'new', extra: true }, { status: 'new', note: 'x' }, null, undefined, [], 'new',
  ]) {
    assert.ok(validateRequestStatusFields(body).errors._form, JSON.stringify(body));
  }
  assert.ok(validateRequestStatusFields({ status: ['new'] }).errors.status);
  assert.equal(typeof formatRequestDate('2026-01-02T10:00:00.000Z'), 'string');
  assert.notEqual(formatRequestDate('2026-01-02T10:00:00.000Z'), '—');
  assert.equal(formatRequestDate(null), '—');
  assert.equal(formatRequestDate('not-a-date'), '—');
  assert.equal(formatRequestDate(123), '—');
});
