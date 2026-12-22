import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as createTCPServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, extname, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { testContact } from '../../src/data/requests.js';
import { calculateEstimate } from '../../src/domain/estimate.js';
import { passwordHasher } from '../security/password.js';

// Указание системного браузера: KARKAS_BROWSER_PATH=/path/to/chrome (или chromium/msedge).
// Если переменная не задана, используется Chromium Playwright, затем стандартные пути ОС.
const root = fileURLToPath(new URL('../../', import.meta.url));
const favoritesServerKey = 'karkas:favorites:server';
const favoritesDemoKey = 'karkas:favorites:demo';
const adminEmail = 'admin@example.invalid';
const adminPassword = 'браузерный длинный пароль';
let adminPasswordHash;
const uuidPattern = /^[\da-f-]{36}$/;
const rubles = new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', maximumFractionDigits: 0,
});
const normalize = (text) => text.replace(/\s+/g, ' ').trim();
const formatRubles = (amount) => normalize(rubles.format(amount));
const productNamesNewest = [
  'Стеллаж для библиотеки', 'ТВ-зона со стеллажом', 'Открытая гардеробная',
  'Гардеробная со стеклом', 'Шкаф в прихожую', 'Встроенный шкаф в спальню',
];

let browser;
let browserPromise;
let browserSource = '';

function systemBrowserPaths() {
  const candidates = [];
  const add = (...paths) => paths.filter(Boolean).forEach((path) => candidates.push(path));
  const names = process.platform === 'win32'
    ? ['chrome.exe', 'chromium.exe', 'msedge.exe']
    : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome', 'microsoft-edge'];

  for (const directory of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
    for (const name of names) add(join(directory, name));
  }

  if (process.platform === 'win32') {
    for (const base of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]) {
      if (!base) continue;
      add(
        join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        join(base, 'Chromium', 'Application', 'chrome.exe'),
        join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      );
    }
  } else if (process.platform === 'darwin') {
    add(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    );
  } else {
    add(
      '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium',
      '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge',
    );
  }
  return [...new Set(candidates)].filter((path) => existsSync(path));
}

async function launchBrowser() {
  const attempts = [];
  const explicitPath = process.env.KARKAS_BROWSER_PATH?.trim();
  if (explicitPath) {
    if (!existsSync(explicitPath)) {
      throw new Error(`KARKAS_BROWSER_PATH указывает на несуществующий файл: ${explicitPath}`);
    }
    try {
      const instance = await chromium.launch({ headless: true, executablePath: explicitPath });
      browserSource = `KARKAS_BROWSER_PATH (${explicitPath}), ${instance.version()}`;
      return instance;
    } catch (error) {
      throw new Error(`Не удалось запустить браузер из KARKAS_BROWSER_PATH=${explicitPath}: ${error.message}`);
    }
  }

  try {
    const instance = await chromium.launch({ headless: true });
    browserSource = `Playwright Chromium (${instance.version()})`;
    return instance;
  } catch (error) {
    attempts.push(`Playwright Chromium: ${error.message.split('\n')[0]}`);
  }

  for (const executablePath of systemBrowserPaths()) {
    try {
      const instance = await chromium.launch({ headless: true, executablePath });
      browserSource = `системный браузер (${executablePath}), ${instance.version()}`;
      return instance;
    } catch (error) {
      attempts.push(`${executablePath}: ${error.message.split('\n')[0]}`);
    }
  }

  throw new Error([
    'Не удалось запустить браузер для браузерных тестов.',
    'Установите Chromium Playwright: npx playwright install chromium',
    'или укажите путь к системному Chrome/Chromium/Edge через переменную окружения KARKAS_BROWSER_PATH.',
    ...attempts.map((line) => `- ${line}`),
  ].join('\n'));
}

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = launchBrowser().then((instance) => {
      browser = instance;
      console.error(`[browser.test] Используется браузер: ${browserSource}`);
      return instance;
    });
  }
  return browserPromise;
}

after(async () => {
  await browser?.close().catch(() => {});
});

async function waitForEventWithTimeout(promise, ms) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit').then(() => true, () => true);
  child.kill();
  const graceful = await waitForEventWithTimeout(exited, 5000);
  if (!graceful && child.exitCode === null && child.signalCode === null) {
    const forced = once(child, 'exit').then(() => true, () => true);
    child.kill('SIGKILL');
    await waitForEventWithTimeout(forced, 2000);
  }
}

async function getFreePort() {
  const server = createTCPServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function startServer(t) {
  assert.ok(existsSync(join(root, 'dist-server', 'index.html')), 'Нет сборки dist-server. Запустите npm run build:server.');
  const directory = await mkdtemp(join(tmpdir(), 'karkas-browser-server-'));
  const dbPath = join(directory, 'browser.sqlite');
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let output = '';
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATABASE_PATH: dbPath,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });

  let stopped = false;
  async function stop() {
    if (stopped) return;
    stopped = true;
    await stopChild(child);
  }
  t.after(async () => {
    await stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const deadline = Date.now() + 15000;
  let lastError;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      await stop();
      throw new Error(`Сервер завершился до готовности (код ${child.exitCode}).\n${output}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/categories`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        ready = true;
        break;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!ready) {
    await stop();
    throw new Error(`Сервер не ответил за 15 секунд: ${lastError?.message || 'нет ответа'}\n${output}`);
  }

  return {
    baseUrl,
    dbPath,
    openDb() {
      return new DatabaseSync(dbPath, { enableForeignKeyConstraints: true, timeout: 5000 });
    },
  };
}

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

async function startStaticServer(t) {
  assert.ok(existsSync(join(root, 'dist', 'index.html')), 'Нет сборки dist. Запустите npm run build.');
  const dist = resolve(root, 'dist');
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: { code: 'not_found', message: 'API отключён в статическом режиме.' } }));
      return;
    }
    const prefix = '/karkas-mebel/';
    if (!url.pathname.startsWith(prefix)) {
      response.writeHead(404);
      response.end('Not found');
      return;
    }
    let relativePath;
    try {
      relativePath = decodeURIComponent(url.pathname.slice(prefix.length));
    } catch {
      response.writeHead(400);
      response.end('Bad request');
      return;
    }
    if (!relativePath) relativePath = 'index.html';
    const filePath = resolve(dist, relativePath);
    if (filePath !== dist && !filePath.startsWith(dist + sep)) {
      response.writeHead(404);
      response.end('Not found');
      return;
    }
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      response.writeHead(404);
      response.end('Not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': mimeTypes[extname(filePath).toLowerCase()] || 'application/octet-stream',
    });
    createReadStream(filePath).pipe(response);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise((resolveClose) => server.close(() => resolveClose()));
  });
  const baseUrl = `${origin}/karkas-mebel/`;
  return {
    origin,
    baseUrl,
    route(path = '') {
      return path ? `${baseUrl}#${path}` : baseUrl;
    },
  };
}

async function newPage(t, options = {}) {
  const { viewport, isMobile = false, favorites, favoritesKey = favoritesServerKey } = options;
  const instance = await getBrowser();
  const context = await instance.newContext({
    viewport: viewport ?? { width: 1280, height: 800 },
    locale: 'ru-RU',
    ...(isMobile && { isMobile: true, hasTouch: true }),
  });
  if (favorites !== undefined) {
    await context.addInitScript(({ key, value }) => {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // localStorage may be unavailable on intermediate documents.
      }
    }, { key: favoritesKey, value: JSON.stringify(favorites) });
  }
  t.after(async () => {
    await context.close().catch(() => {});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(20000);
  const pageErrors = [];
  const requests = [];
  page.on('pageerror', (error) => pageErrors.push(error));
  page.on('request', (request) => requests.push(request.url()));
  t.after(() => {
    assert.deepEqual(pageErrors.map((error) => String(error)), [], 'Необработанные ошибки JavaScript на странице');
  });
  return { context, page, pageErrors, requests };
}

function waitForApi(page, pathname, extra = () => true) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === pathname && extra(url, response);
  });
}

async function waitForCardCount(page, count, cardSelector = '.product-card') {
  await page.waitForFunction(({ selector, total }) => document.querySelectorAll(selector).length === total, {
    selector: cardSelector, total: count,
  });
}

async function cardNames(page, cardSelector = '.product-card') {
  const names = await page.locator(cardSelector).locator('.product-card-link').allTextContents();
  return names.map((name) => name.trim());
}

async function cardPrices(page, cardSelector = '.product-card') {
  const texts = await page.locator(cardSelector).locator('.product-price').allTextContents();
  return texts.map((text) => Number(text.replace(/\D/g, '')));
}

async function assertImagesLoaded(page, selector) {
  const images = page.locator(selector);
  const count = await images.count();
  assert.ok(count > 0, `Не найдено изображений по селектору ${selector}`);
  for (let index = 0; index < count; index += 1) {
    const image = images.nth(index);
    await image.scrollIntoViewIfNeeded();
    await image.evaluate((element) => new Promise((resolve, reject) => {
      const finish = () => {
        clearTimeout(timer);
        if (element.complete && element.naturalWidth > 0) resolve(true);
        else reject(new Error(`Изображение не загрузилось: ${element.currentSrc || element.src}`));
      };
      const timer = setTimeout(() => reject(new Error(`Таймаут загрузки изображения: ${element.src}`)), 10000);
      if (element.complete) return finish();
      element.addEventListener('load', finish, { once: true });
      element.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error(`Ошибка изображения: ${element.src}`));
      }, { once: true });
    }));
  }
}

function externalRequests(requests, baseUrl) {
  const origin = new URL(baseUrl).origin;
  return requests.filter((raw) => {
    try {
      const url = new URL(raw);
      return url.origin !== origin && url.protocol !== 'data:';
    } catch {
      return true;
    }
  });
}

function assertNoExternalRequests(requests, baseUrl) {
  assert.deepEqual(externalRequests(requests, baseUrl), [], 'Обнаружены запросы к внешним получателям');
}

function assertNoApiRequests(requests, { catalogImages = false } = {}) {
  const forbidden = requests.filter((raw) => {
    const { pathname } = new URL(raw);
    return pathname === '/api' || pathname.startsWith('/api/') ||
      (catalogImages && (pathname === '/catalog-images' || pathname.startsWith('/catalog-images/')));
  });
  assert.deepEqual(forbidden, [], 'Статический режим не должен обращаться к API');
}

async function databaseRows(server, callback) {
  const db = server.openDb();
  try {
    return await callback(db);
  } finally {
    db.close();
  }
}

async function getAdminPasswordHash() {
  if (!adminPasswordHash) adminPasswordHash = await passwordHasher.hash(adminPassword);
  return adminPasswordHash;
}

async function createBrowserAdmin(server, { email = adminEmail, passwordHash } = {}) {
  const hash = passwordHash ?? await getAdminPasswordHash();
  const id = randomUUID();
  const now = new Date().toISOString();
  await databaseRows(server, (db) => {
    db.prepare(`
      INSERT INTO admins (id, email, password_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, email, hash, now, now);
  });
  return { id, email };
}

async function loginThroughUi(page, email = adminEmail, password = adminPassword) {
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Пароль').fill(password);
  const responsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'POST' && url.pathname === '/api/admin/auth/login';
  });
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  return responsePromise;
}

async function fillCatalogFilters(page, values) {
  if (values.q !== undefined) await page.locator('input[name=q]').fill(values.q);
  if (values.material !== undefined) await page.locator('select[name=material]').selectOption(values.material);
  if (values.min !== undefined) await page.locator('input[name=min]').fill(String(values.min));
  if (values.max !== undefined) await page.locator('input[name=max]').fill(String(values.max));
}

async function applyCatalogFilters(page, values) {
  await fillCatalogFilters(page, values);
  await page.getByRole('button', { name: 'Показать изделия' }).click();
}

async function configureAndCalculate(page, mode) {
  await page.getByRole('heading', { name: 'Конфигуратор мебели' }).waitFor();
  await page.getByLabel('Тип мебели').selectOption('walk');
  await page.locator('input[type=radio][value=oak]').check();
  await page.locator('input[type=radio][value=comfort]').check();
  const configuration = { type: 'walk', facade: 'oak', interior: 'comfort' };

  await page.getByRole('link', { name: /Рассчитать стоимость/ }).click();
  await page.waitForURL((url) => mode === 'hash' ? url.hash.startsWith('#/calculator') : url.pathname === '/calculator');
  await page.getByRole('heading', { name: 'Укажите размеры' }).waitFor();
  assert.equal(await page.locator('input[name=width]').inputValue(), '3200');
  assert.equal(await page.locator('input[name=height]').inputValue(), '2600');
  assert.equal(await page.locator('select[name=depth]').inputValue(), '600');

  await page.locator('input[name=width]').fill('4000');
  await page.locator('input[name=height]').fill('2800');
  await page.locator('select[name=depth]').selectOption('450');
  await page.getByRole('button', { name: /Далее/ }).click();
  await page.getByRole('heading', { name: 'Выберите комплектацию' }).waitFor();
  assert.equal(await page.locator('input[type=radio][value=oak]').isChecked(), true);
  assert.equal(await page.locator('input[type=radio][value=comfort]').isChecked(), true);
  await page.locator('label').filter({ hasText: 'Дополнительные полки' }).locator('input').check();

  const input = {
    ...configuration,
    dimensions: { width: 4000, height: 2800, depth: 450 },
    options: ['shelves'],
  };
  const estimate = calculateEstimate(input);
  assert.ok(estimate, 'Ожидаемая смета должна рассчитываться существующей логикой');

  await page.getByRole('button', { name: /Далее/ }).click();
  await page.getByRole('heading', { name: 'Проверьте параметры' }).waitFor();
  const estimatePanel = normalize(await page.locator('.estimate-panel').innerText());
  assert.ok(estimatePanel.includes(`от ${formatRubles(estimate.total)}`), estimatePanel);
  for (const line of estimate.lines) {
    assert.ok(estimatePanel.includes(line.name), `Нет строки сметы ${line.name}`);
    assert.ok(estimatePanel.includes(formatRubles(line.amount)), `Нет суммы строки ${line.name}`);
  }
  assert.ok(estimatePanel.includes(`Срок от ${estimate.workingDays} рабочих дней`));
  assert.ok(estimatePanel.includes('Дополнительные полки'));
  assert.ok(estimatePanel.includes('Уточняется'));
  const finalPreview = normalize(await page.locator('.calculator-fields').innerText());
  assert.ok(finalPreview.includes('Гардеробная система'));
  assert.ok(finalPreview.includes('4000 × 2800 × 450 мм'));
  assert.ok(finalPreview.includes('Дуб Галифакс натуральный'));
  assert.ok(finalPreview.includes('Комфорт'));

  await page.getByRole('link', { name: /Оставить заявку/ }).click();
  await page.waitForURL((url) => mode === 'hash' ? url.hash.startsWith('#/contacts') : url.pathname === '/contacts');
  await page.getByRole('heading', { name: 'Заявка на мебель' }).waitFor();
  return { configuration, input, estimate };
}

function assertRequestFormSummary(summaryText, estimate) {
  const expected = [
    'Тип мебели Гардеробная система',
    'Габариты 4000 × 2800 × 450 мм',
    'Материал Дуб Галифакс натуральный',
    'Наполнение Комфорт',
    'Дополнительные полки Уточняется',
    `Демо-смета от ${formatRubles(estimate.total)}`,
  ];
  for (const phrase of expected) assert.ok(summaryText.includes(phrase), `Нет фразы «${phrase}» в ${summaryText}`);
}

async function submitServerRequest(page) {
  const requestPromise = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return request.method() === 'POST' && url.pathname === '/api/requests';
  });
  const responsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'POST' && url.pathname === '/api/requests';
  });
  await page.locator('form button[type=submit]').click();
  const request = await requestPromise;
  const response = await responsePromise;
  const body = request.postDataJSON();
  const receipt = await response.json();
  const success = page.locator('.request-success');
  await success.waitFor();
  return { request, response, body, receipt, successText: normalize(await success.textContent()) };
}

async function assertNoDemoWording(page) {
  const text = await page.locator('body').innerText();
  assert.ok(!/Демо-заявка|DEMO-/.test(text), 'В серверном режиме не должно быть локальной демо-квитанции');
}

async function assertNoHorizontalOverflow(page, label) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const metrics = await page.evaluate(() => {
    const viewportWidth = document.documentElement.clientWidth;
    const scrollWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    const offenders = [];
    if (scrollWidth > viewportWidth + 1) {
      for (const element of document.querySelectorAll('body *')) {
        const rect = element.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && (rect.right > viewportWidth + 1 || rect.left < -1)) {
          const className = typeof element.className === 'string'
            ? element.className.trim().split(/\s+/).filter(Boolean).join('.')
            : '';
          offenders.push(`${element.tagName.toLowerCase()}${className ? `.${className}` : ''} [${Math.round(rect.left)}..${Math.round(rect.right)}]`);
        }
      }
    }
    return { viewportWidth, scrollWidth, offenders: offenders.slice(0, 12) };
  });
  assert.ok(
    metrics.scrollWidth <= metrics.viewportWidth + 1,
    `${label}: горизонтальное переполнение ${metrics.scrollWidth}px при ширине ${metrics.viewportWidth}px: ${metrics.offenders.join(', ')}`,
  );
}

// ---------------------------------------------------------------------------
// Серверный режим
// ---------------------------------------------------------------------------

test('сервер: главная страница и каталог получают категории, шесть изделий и изображения', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page, requests } = await newPage(t);
  await page.goto(`${server.baseUrl}/`);
  await page.getByRole('heading', { name: /Мебель по/ }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.category-link').length === 3);
  assert.deepEqual(
    (await page.locator('.category-link > span:nth-child(2)').allTextContents()).map((text) => text.trim()),
    ['Встроенные шкафы', 'Гардеробные', 'Стеллажи и ТВ-зоны'],
  );
  await waitForCardCount(page, 3);
  assert.deepEqual(await cardNames(page), ['Шкаф в прихожую', 'Гардеробная со стеклом', 'ТВ-зона со стеллажом']);
  await assertImagesLoaded(page, '.hero-figure img, .product-card img');

  const productsResponsePromise = waitForApi(page, '/api/products');
  await page.locator('.home-catalog-link').click();
  const productsResponse = await productsResponsePromise;
  assert.equal(productsResponse.status(), 200);
  const payload = await productsResponse.json();
  assert.equal(payload.length, 6);
  await page.waitForURL((url) => url.pathname === '/catalog');
  await waitForCardCount(page, 6);
  assert.deepEqual(await cardNames(page), productNamesNewest);
  await assertImagesLoaded(page, '.catalog-grid img');
  await page.waitForLoadState('networkidle');
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: поиск, фильтры, сортировка и пустая выдача работают через API', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page, requests } = await newPage(t);
  await page.goto(`${server.baseUrl}/catalog`);
  await waitForCardCount(page, 6);

  let responsePromise = waitForApi(page, '/api/products');
  await applyCatalogFilters(page, { q: 'библиотеки' });
  assert.equal((await responsePromise).status(), 200);
  await waitForCardCount(page, 1);
  assert.deepEqual(await cardNames(page), ['Стеллаж для библиотеки']);

  responsePromise = waitForApi(page, '/api/products');
  await page.locator('.filter-reset').click();
  await responsePromise;
  await waitForCardCount(page, 6);

  responsePromise = waitForApi(page, '/api/products');
  await applyCatalogFilters(page, { material: 'mdf' });
  assert.equal((await responsePromise).status(), 200);
  await waitForCardCount(page, 3);
  assert.deepEqual(await cardNames(page), ['Стеллаж для библиотеки', 'ТВ-зона со стеллажом', 'Шкаф в прихожую']);

  responsePromise = waitForApi(page, '/api/products');
  await page.locator('.filter-reset').click();
  await responsePromise;
  await waitForCardCount(page, 6);

  responsePromise = waitForApi(page, '/api/products');
  await applyCatalogFilters(page, { min: 150000, max: 200000 });
  assert.equal((await responsePromise).status(), 200);
  await waitForCardCount(page, 2);
  assert.deepEqual(await cardNames(page), ['ТВ-зона со стеллажом', 'Встроенный шкаф в спальню']);

  responsePromise = waitForApi(page, '/api/products', (url) => url.searchParams.get('sort') === 'price-asc');
  await page.locator('.results-bar select').selectOption('price-asc');
  await responsePromise;
  await page.waitForFunction(() => {
    const prices = [...document.querySelectorAll('.product-card .product-price')]
      .map((element) => Number(element.textContent.replace(/\D/g, '')));
    return JSON.stringify(prices) === JSON.stringify([168000, 178000]);
  });

  responsePromise = waitForApi(page, '/api/products', (url) => url.searchParams.get('sort') === 'price-desc');
  await page.locator('.results-bar select').selectOption('price-desc');
  await responsePromise;
  await page.waitForFunction(() => {
    const prices = [...document.querySelectorAll('.product-card .product-price')]
      .map((element) => Number(element.textContent.replace(/\D/g, '')));
    return JSON.stringify(prices) === JSON.stringify([178000, 168000]);
  });

  responsePromise = waitForApi(page, '/api/products');
  await page.locator('.filter-reset').click();
  await responsePromise;
  await waitForCardCount(page, 6);

  responsePromise = waitForApi(page, '/api/products');
  await applyCatalogFilters(page, { min: 900000, max: 1000000 });
  await responsePromise;
  await page.getByRole('heading', { name: 'Изделия не найдены' }).waitFor();
  assert.equal(await page.locator('.product-card').count(), 0);
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: переход по категориям работает, неизвестная категория не делает лишний запрос', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page, requests } = await newPage(t);
  const categorySlugs = [
    ['Встроенные шкафы', '/catalog/vstroennye-shkafy'],
    ['Гардеробные', '/catalog/garderobnye'],
    ['Стеллажи и ТВ-зоны', '/catalog/stellazhi-i-tv-zony'],
  ];
  await page.goto(`${server.baseUrl}/catalog`);
  await waitForCardCount(page, 6);
  for (const [name, path] of categorySlugs) {
    const responsePromise = waitForApi(page, '/api/products');
    await page.locator('.catalog-categories').getByRole('link', { name, exact: true }).click();
    assert.equal((await responsePromise).status(), 200);
    await page.waitForURL((url) => url.pathname === path);
    await page.getByRole('heading', { level: 1, name }).waitFor();
    await waitForCardCount(page, 2);
  }
  const allResponse = waitForApi(page, '/api/products');
  await page.locator('.catalog-categories').getByRole('link', { name: 'Все изделия', exact: true }).click();
  await allResponse;
  await page.waitForURL((url) => url.pathname === '/catalog' && url.search === '');
  await waitForCardCount(page, 6);

  const { page: unknown, requests: unknownRequests } = await newPage(t);
  await unknown.goto(`${server.baseUrl}/catalog/neizvestnaya-kategoriya`);
  await unknown.getByRole('heading', { name: 'Страница не найдена' }).waitFor();
  await unknown.waitForLoadState('networkidle');
  const productRequests = unknownRequests.filter((raw) => new URL(raw).pathname === '/api/products');
  assert.equal(productRequests.length, 1, `Ожидался один запрос каталога, получено: ${productRequests.join(', ')}`);
  assert.equal(productRequests.some((raw) => new URL(raw).searchParams.has('category')), false);
  assertNoExternalRequests(requests, server.baseUrl);
  assertNoExternalRequests(unknownRequests, server.baseUrl);
});

test('сервер: страница изделия, похожие, прямое открытие, обновление и отсутствующее изделие', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page, requests } = await newPage(t);
  await page.goto(`${server.baseUrl}/catalog`);
  await waitForCardCount(page, 6);
  const detailPromise = waitForApi(page, '/api/products/shkaf-v-prihozhuyu');
  const relatedPromise = waitForApi(page, '/api/products/shkaf-v-prihozhuyu/related');
  await page.locator('.product-card').filter({ hasText: 'Шкаф в прихожую' })
    .locator('.product-card-link').click();
  const [detailResponse, relatedResponse] = await Promise.all([detailPromise, relatedPromise]);
  assert.equal(detailResponse.status(), 200);
  assert.equal(relatedResponse.status(), 200);
  const detail = await detailResponse.json();
  const related = await relatedResponse.json();
  assert.equal(detail.id, 'product-02');
  assert.deepEqual(related.map(({ id }) => id), ['product-01']);
  await page.waitForURL((url) => url.pathname === '/product/shkaf-v-prihozhuyu');
  await page.getByRole('heading', { level: 1, name: detail.name }).waitFor();
  assert.equal(await page.locator('.product-specs > div').count(), detail.specifications.length + 1);
  const specsText = normalize(await page.locator('.product-specs').innerText());
  assert.ok(specsText.includes('2400 × 2650 × 600 мм'));
  for (const specification of detail.specifications) {
    assert.ok(specsText.includes(specification.name));
    assert.ok(specsText.includes(specification.value));
  }
  assert.ok(normalize(await page.locator('.product-cost').innerText()).includes(`от ${formatRubles(detail.priceFrom)}`));
  await assertImagesLoaded(page, '.product-gallery img');
  await page.getByRole('heading', { name: 'Похожие изделия' }).waitFor();
  assert.deepEqual(await cardNames(page, '.related-products .product-card'), ['Встроенный шкаф в спальню']);

  await page.goto(`${server.baseUrl}/product/vstroennyy-shkaf-v-spalnyu`);
  await page.getByRole('heading', { level: 1, name: 'Встроенный шкаф в спальню' }).waitFor();
  await assertImagesLoaded(page, '.product-gallery img');
  await page.reload();
  await page.getByRole('heading', { level: 1, name: 'Встроенный шкаф в спальню' }).waitFor();
  await assertImagesLoaded(page, '.product-gallery img');

  await page.goto(`${server.baseUrl}/product/ne-sushestvuyushchiy-slug`);
  await page.getByRole('heading', { name: 'Страница не найдена' }).waitFor();
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: скрытое изделие исчезает из каталога, карточки, изображения, похожих и избранного', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  await databaseRows(server, (db) => {
    db.prepare('UPDATE products SET visible = 0 WHERE id = ?').run('product-01');
  });
  const { page } = await newPage(t);
  await page.goto(`${server.baseUrl}/catalog`);
  await waitForCardCount(page, 5);
  const names = await cardNames(page);
  assert.ok(!names.includes('Встроенный шкаф в спальню'));
  assert.equal(names.length, 5);

  await page.goto(`${server.baseUrl}/product/vstroennyy-shkaf-v-spalnyu`);
  await page.getByRole('heading', { name: 'Страница не найдена' }).waitFor();
  const statuses = await page.evaluate(async () => ({
    hidden: (await fetch('/catalog-images/project-1.webp')).status,
    visible: (await fetch('/catalog-images/project-2.webp')).status,
  }));
  assert.equal(statuses.hidden, 404);
  assert.equal(statuses.visible, 200);

  await page.goto(`${server.baseUrl}/product/shkaf-v-prihozhuyu`);
  await page.getByRole('heading', { level: 1, name: 'Шкаф в прихожую' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Похожие изделия' }).count(), 0);
  assert.equal(await page.locator('.product-card').count(), 0);
  assert.ok(!(await page.content()).includes('vstroennyy-shkaf-v-spalnyu'));

  const { page: favoritesPage } = await newPage(t, {
    favorites: ['product-01', 'product-02'],
    favoritesKey: favoritesServerKey,
  });
  await favoritesPage.goto(`${server.baseUrl}/catalog`);
  await waitForCardCount(favoritesPage, 5);
  await favoritesPage.waitForFunction(() => document.querySelector('.header-favorites')?.getAttribute('aria-label') === 'Избранное — 1');
  await favoritesPage.waitForFunction((key) => localStorage.getItem(key) === '["product-02"]', favoritesServerKey);
  await favoritesPage.locator('.header-favorites').click();
  await favoritesPage.waitForURL((url) => url.pathname === '/favorites');
  await waitForCardCount(favoritesPage, 1);
  assert.deepEqual(await cardNames(favoritesPage), ['Шкаф в прихожую']);
});

test('сервер: избранное сохраняется между переходами и перезагрузкой и удаляется', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page, requests } = await newPage(t);
  await page.goto(`${server.baseUrl}/catalog`);
  await waitForCardCount(page, 6);
  const card = page.locator('.product-card').filter({ hasText: 'Стеллаж для библиотеки' });
  await card.locator('.favorite-button').click();
  assert.equal(await card.locator('.favorite-button').getAttribute('aria-pressed'), 'true');
  await page.waitForFunction(() => document.querySelector('.header-favorites')?.getAttribute('aria-label') === 'Избранное — 1');
  assert.equal(normalize(await page.locator('.header-favorites span').textContent()), '1');
  await page.waitForFunction((key) => localStorage.getItem(key) === '["product-06"]', favoritesServerKey);

  await page.locator('.header-favorites').click();
  await page.waitForURL((url) => url.pathname === '/favorites');
  await waitForCardCount(page, 1);
  assert.deepEqual(await cardNames(page), ['Стеллаж для библиотеки']);
  assert.equal(normalize(await page.locator('.listing-heading [role=status]').textContent()), '1 изделие');

  await page.reload();
  await waitForCardCount(page, 1);
  assert.deepEqual(await cardNames(page), ['Стеллаж для библиотеки']);
  await page.waitForFunction(() => document.querySelector('.header-favorites')?.getAttribute('aria-label') === 'Избранное — 1');

  await page.locator('.favorite-button').click();
  await page.getByRole('heading', { name: 'Здесь пока пусто' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.header-favorites')?.getAttribute('aria-label') === 'Избранное — 0');
  await page.waitForFunction((key) => localStorage.getItem(key) === '[]', favoritesServerKey);
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: избранное исключает скрытые и удалённые изделия после загрузки каталога', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  await databaseRows(server, (db) => {
    db.prepare('UPDATE products SET visible = 0 WHERE id = ?').run('product-01');
    db.prepare('DELETE FROM products WHERE id = ?').run('product-06');
  });
  const { page } = await newPage(t, {
    favorites: ['product-01', 'product-06', 'product-02', 'removed-product'],
    favoritesKey: favoritesServerKey,
  });
  await page.goto(`${server.baseUrl}/catalog`);
  await waitForCardCount(page, 4);
  await page.waitForFunction(() => document.querySelector('.header-favorites')?.getAttribute('aria-label') === 'Избранное — 1');
  await page.waitForFunction((key) => localStorage.getItem(key) === '["product-02"]', favoritesServerKey);
  await page.locator('.header-favorites').click();
  await page.waitForURL((url) => url.pathname === '/favorites');
  await waitForCardCount(page, 1);
  assert.deepEqual(await cardNames(page), ['Шкаф в прихожую']);
});

test('сервер: до загрузки каталога сохранённые id избранного не показываются в счётчике', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page } = await newPage(t, {
    favorites: ['product-01'],
    favoritesKey: favoritesServerKey,
  });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let held = false;
  await page.route(/\/api\/products$/, async (route) => {
    if (!held) {
      held = true;
      await gate;
    }
    await route.continue();
  });
  await page.goto(`${server.baseUrl}/catalog`);
  await page.getByRole('status').filter({ hasText: 'Загрузка…' }).waitFor();
  assert.equal(normalize(await page.locator('.header-favorites span').textContent()), '0');
  assert.equal(await page.locator('.header-favorites').getAttribute('aria-label'), 'Избранное — 0');
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), favoritesServerKey), '["product-01"]');
  assert.equal(await page.locator('.product-card').count(), 0);

  release();
  await waitForCardCount(page, 6);
  await page.waitForFunction(() => document.querySelector('.header-favorites')?.getAttribute('aria-label') === 'Избранное — 1');
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), favoritesServerKey), '["product-01"]');
});

test('сервер: конфигуратор и калькулятор сохраняют сценарий и передают его в форму заявки', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page, requests } = await newPage(t);
  await page.goto(`${server.baseUrl}/configurator`);
  const scenario = await configureAndCalculate(page, 'path');
  assert.equal(await page.getByLabel('Тема обращения').inputValue(), 'estimate');
  assertRequestFormSummary(normalize(await page.locator('.request-summary').innerText()), scenario.estimate);
  assert.match(await page.locator('.test-contact').innerText(), /preview@example\.invalid/);
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: общая заявка сохраняется без выдуманного изделия и сметы', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page, requests } = await newPage(t);
  await page.goto(`${server.baseUrl}/contacts`);
  await page.getByRole('heading', { name: 'Заявка на мебель' }).waitFor();
  assert.match(await page.locator('.test-contact').innerText(), /preview@example\.invalid/);
  assert.ok(normalize(await page.locator('.request-summary').innerText()).includes('Общее обращение по проектированию мебели'));
  await page.getByLabel('Тема обращения').selectOption('project');
  const result = await submitServerRequest(page);
  assert.equal(result.response.status(), 201);
  assert.equal(new URL(result.request.url()).pathname, '/api/requests');
  assert.deepEqual(result.body, {
    version: 1,
    topic: 'project',
    contact: testContact,
    context: { product: null },
  });
  assert.equal(result.receipt.mode, 'server');
  assert.match(result.receipt.id, uuidPattern);
  assert.equal(result.successText, `Заявка ${result.receipt.id} сохранена на сервере.`);
  await assertNoDemoWording(page);

  const rows = await databaseRows(server, (db) => ({
    row: db.prepare('SELECT * FROM requests WHERE id = ?').get(result.receipt.id),
    total: db.prepare('SELECT count(*) AS total FROM requests').get().total,
  }));
  assert.equal(rows.total, 1);
  assert.equal(rows.row.topic, 'project');
  assert.equal(rows.row.contact_kind, 'test');
  assert.equal(rows.row.contact_id, testContact.id);
  assert.equal(rows.row.product_id, null);
  assert.equal(rows.row.product_snapshot_json, null);
  assert.equal(rows.row.configuration_json, null);
  assert.equal(rows.row.calculation_json, null);
  assert.equal(rows.row.created_at, result.receipt.createdAt);
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: заявка на изделие сохраняет серверный снимок изделия без сметы', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page, requests } = await newPage(t);
  await page.goto(`${server.baseUrl}/product/shkaf-v-prihozhuyu`);
  await page.getByRole('heading', { level: 1, name: 'Шкаф в прихожую' }).waitFor();
  await page.getByRole('link', { name: 'Оставить заявку' }).click();
  await page.waitForURL((url) => url.pathname === '/contacts' && url.searchParams.get('product') === 'shkaf-v-prihozhuyu');
  await page.getByRole('heading', { name: 'Заявка на мебель' }).waitFor();
  assert.ok(normalize(await page.locator('.request-summary').innerText()).includes('Изделие из каталога Шкаф в прихожую'));
  await page.getByLabel('Тема обращения').selectOption('measurement');
  const result = await submitServerRequest(page);
  assert.equal(result.response.status(), 201);
  assert.deepEqual(result.body.context, { product: { id: 'product-02', slug: 'shkaf-v-prihozhuyu' } });
  assert.equal(result.successText, `Заявка ${result.receipt.id} сохранена на сервере.`);
  await assertNoDemoWording(page);

  const productResponse = await fetch(`${server.baseUrl}/api/products/shkaf-v-prihozhuyu`);
  assert.equal(productResponse.status, 200);
  const product = await productResponse.json();
  const expectedSnapshot = {
    id: product.id,
    slug: product.slug,
    name: product.name,
    dimensions: product.dimensions,
    materialCodes: product.materialCodes,
    specifications: product.specifications,
  };
  const rows = await databaseRows(server, (db) => ({
    row: db.prepare('SELECT * FROM requests WHERE id = ?').get(result.receipt.id),
    total: db.prepare('SELECT count(*) AS total FROM requests').get().total,
  }));
  assert.equal(rows.total, 1);
  assert.equal(rows.row.topic, 'measurement');
  assert.equal(rows.row.contact_id, testContact.id);
  assert.equal(rows.row.product_id, 'product-02');
  assert.deepEqual(JSON.parse(rows.row.product_snapshot_json), expectedSnapshot);
  assert.equal(rows.row.configuration_json, null);
  assert.equal(rows.row.calculation_json, null);
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: заявка с конфигурацией и расчётом сохраняет серверную смету', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page, requests } = await newPage(t);
  await page.goto(`${server.baseUrl}/configurator`);
  const scenario = await configureAndCalculate(page, 'path');
  assert.equal(await page.getByLabel('Тема обращения').inputValue(), 'estimate');
  const result = await submitServerRequest(page);
  assert.equal(result.response.status(), 201);
  assert.deepEqual(result.body.context, {
    product: null,
    configuration: scenario.configuration,
    calculation: { input: scenario.input },
  });
  assert.equal(result.successText, `Заявка ${result.receipt.id} сохранена на сервере.`);
  await assertNoDemoWording(page);

  const rows = await databaseRows(server, (db) => ({
    row: db.prepare('SELECT * FROM requests WHERE id = ?').get(result.receipt.id),
    total: db.prepare('SELECT count(*) AS total FROM requests').get().total,
  }));
  assert.equal(rows.total, 1);
  assert.equal(rows.row.topic, 'estimate');
  assert.equal(rows.row.product_id, null);
  assert.equal(rows.row.product_snapshot_json, null);
  assert.deepEqual(JSON.parse(rows.row.configuration_json), scenario.configuration);
  assert.deepEqual(JSON.parse(rows.row.calculation_json), {
    input: scenario.input,
    estimate: scenario.estimate,
  });
  assert.equal(JSON.parse(rows.row.calculation_json).estimate.pricingVersion, 'legacy-v1');
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: ошибка API каталога показывает ошибку, не подменяет данные и восстанавливается', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page, requests } = await newPage(t, {
    favorites: ['product-01'],
    favoritesKey: favoritesServerKey,
  });
  let failNext = true;
  await page.route(/\/api\/products$/, async (route) => {
    if (failNext) {
      failNext = false;
      await route.abort();
      return;
    }
    await route.continue();
  });
  await page.goto(`${server.baseUrl}/`);
  const alert = page.getByRole('alert');
  await alert.waitFor();
  assert.equal(normalize(await alert.textContent()), 'Сервер недоступен. Повторите попытку.');
  assert.equal(await page.locator('.product-card').count(), 0);
  assert.equal(await page.locator('.category-link').count(), 0);
  assert.equal(normalize(await page.locator('.header-favorites span').textContent()), '0');
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), favoritesServerKey), '["product-01"]');

  await page.getByRole('button', { name: 'Повторить' }).click();
  await waitForCardCount(page, 3);
  await page.waitForFunction(() => document.querySelectorAll('.category-link').length === 3);
  await page.waitForFunction(() => document.querySelector('.header-favorites')?.getAttribute('aria-label') === 'Избранное — 1');
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), favoritesServerKey), '["product-01"]');
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: ошибка создания заявки не показывается как успешное сохранение', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page } = await newPage(t);
  await page.goto(`${server.baseUrl}/contacts`);
  await page.getByRole('heading', { name: 'Заявка на мебель' }).waitFor();
  await page.getByLabel('Тема обращения').selectOption('project');
  let fail = true;
  await page.route(/\/api\/requests$/, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    if (fail) {
      fail = false;
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'internal_error', message: 'Не удалось сохранить заявку. Повторите попытку.' },
        }),
      });
      return;
    }
    await route.continue();
  });
  await page.locator('form button[type=submit]').click();
  const error = page.locator('.tool-error[role=alert]');
  await error.waitFor();
  assert.equal(normalize(await error.textContent()), 'Не удалось сохранить заявку. Повторите попытку.');
  assert.equal(await page.locator('.request-success').count(), 0);
  assert.ok(!/сохранена на сервере/.test(await page.locator('body').innerText()));
  await page.waitForFunction(() => {
    const button = document.querySelector('form button[type=submit]');
    return button && !button.disabled && /Сохранить заявку/.test(button.textContent);
  });
  assert.equal(await databaseRows(server, (db) => db.prepare('SELECT count(*) AS total FROM requests').get().total), 0);

  const responsePromise = waitForApi(page, '/api/requests');
  await page.locator('form button[type=submit]').click();
  assert.equal((await responsePromise).status(), 201);
  await page.locator('.request-success').waitFor();
  assert.equal(await databaseRows(server, (db) => db.prepare('SELECT count(*) AS total FROM requests').get().total), 1);
});

test('сервер: незавершённая отправка заявки блокирует повторное создание', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page } = await newPage(t);
  await page.goto(`${server.baseUrl}/contacts`);
  await page.getByRole('heading', { name: 'Заявка на мебель' }).waitFor();
  await page.getByLabel('Тема обращения').selectOption('project');
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let routeHits = 0;
  let postRequests = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/requests') postRequests += 1;
  });
  await page.route(/\/api\/requests$/, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    routeHits += 1;
    await gate;
    await route.continue();
  });
  const successPromise = page.locator('.request-success').waitFor();
  await page.locator('form button[type=submit]').click();
  await page.getByRole('button', { name: /Сохраняем заявку/ }).waitFor();
  assert.equal(await page.locator('form button[type=submit]').isDisabled(), true);
  await page.locator('form').evaluate((form) => {
    form.requestSubmit();
    form.requestSubmit();
    form.querySelector('button[type=submit]').click();
  });
  release();
  await successPromise;
  assert.equal(routeHits, 1);
  assert.equal(postRequests, 1);
  assert.equal(await databaseRows(server, (db) => db.prepare('SELECT count(*) AS total FROM requests').get().total), 1);
  assert.match(normalize(await page.locator('.request-success').textContent()), /^Заявка [\da-f-]{36} сохранена на сервере\.$/);
});

test('сервер: защита /admin, вход, восстановление сессии, CSRF в памяти и выход', { timeout: 90000 }, async (t) => {
  const server = await startServer(t);
  await createBrowserAdmin(server);
  const { page, context, requests } = await newPage(t);

  await page.goto(`${server.baseUrl}/admin`);
  await page.waitForURL((url) => url.pathname === '/admin/login' && url.search === '');
  await page.getByRole('heading', { name: 'Вход в панель управления' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Выйти' }).count(), 0);
  assert.equal(await page.locator('.admin-account').count(), 0);

  await page.goto(`${server.baseUrl}/admin/login?next=${encodeURIComponent('https://evil.example/admin')}`);
  await page.getByRole('heading', { name: 'Вход в панель управления' }).waitFor();
  const loginResponse = await loginThroughUi(page);
  assert.equal(loginResponse.status(), 200);
  const loginBody = await loginResponse.json();
  assert.equal(loginBody.admin.email, adminEmail);
  assert.equal(typeof loginBody.csrfToken, 'string');
  await page.waitForURL((url) => url.pathname === '/admin');
  await page.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();
  assert.ok(normalize(await page.locator('.admin-account').innerText()).includes(adminEmail));

  const storageDump = await page.evaluate(() => JSON.stringify({
    local: { ...localStorage },
    session: { ...sessionStorage },
  }));
  assert.equal(storageDump.includes(loginBody.csrfToken), false, 'CSRF-токен не должен сохраняться в web storage');
  const cookie = (await context.cookies(server.baseUrl)).find(({ name }) => name === 'karkas_admin_session');
  assert.ok(cookie, 'Cookie сессии должна быть установлена');
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.sameSite, 'Lax');
  assert.equal(cookie.path, '/');
  assert.equal(cookie.secure, false);
  assert.equal(await page.evaluate(() => document.cookie.includes('karkas_admin_session')), false);

  const sessionResponsePromise = waitForApi(page, '/api/admin/auth/session');
  await page.reload();
  const sessionResponse = await sessionResponsePromise;
  assert.equal(sessionResponse.status(), 200);
  await page.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();
  assert.ok(normalize(await page.locator('.admin-account').innerText()).includes(adminEmail));
  const afterReloadStorage = await page.evaluate(() => JSON.stringify({
    local: { ...localStorage },
    session: { ...sessionStorage },
  }));
  assert.equal(afterReloadStorage.includes(loginBody.csrfToken), false);

  const logoutRequestPromise = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return request.method() === 'POST' && url.pathname === '/api/admin/auth/logout';
  });
  const logoutResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'POST' && url.pathname === '/api/admin/auth/logout';
  });
  await page.getByRole('button', { name: 'Выйти' }).click();
  const logoutRequest = await logoutRequestPromise;
  const logoutResponse = await logoutResponsePromise;
  assert.equal(logoutResponse.status(), 204);
  assert.equal(logoutRequest.headers()['x-csrf-token'], loginBody.csrfToken);
  await page.waitForURL((url) => url.pathname === '/admin/login');
  await page.getByText('Вы вышли из административного раздела.').waitFor();
  assert.equal(await page.locator('input[type=password]').count(), 1);
  assert.equal((await context.cookies(server.baseUrl)).some(({ name }) => name === 'karkas_admin_session'), false);
  assert.equal(await databaseRows(server, (db) =>
    db.prepare('SELECT count(*) AS total FROM admin_sessions').get().total), 0);

  await page.goto(`${server.baseUrl}/admin`);
  await page.waitForURL((url) => url.pathname === '/admin/login');
  await page.getByRole('heading', { name: 'Вход в панель управления' }).waitFor();
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: валидация входа и ошибки API показывают понятные состояния', { timeout: 90000 }, async (t) => {
  const server = await startServer(t);
  await createBrowserAdmin(server);
  const { page } = await newPage(t);
  let loginRequests = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/admin/auth/login') {
      loginRequests += 1;
    }
  });

  await page.goto(`${server.baseUrl}/admin/login`);
  await page.getByRole('heading', { name: 'Вход в панель управления' }).waitFor();
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.getByText('Введите e-mail.').waitFor();
  await page.getByText('Введите пароль.').waitFor();
  assert.equal(loginRequests, 0);

  await page.getByLabel('E-mail').fill('not-an-email');
  await page.getByLabel('Пароль').fill(adminPassword);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.getByText('Укажите корректный e-mail.').waitFor();
  assert.equal(loginRequests, 0);

  await page.getByLabel('E-mail').fill(adminEmail);
  await page.getByLabel('Пароль').fill('неверный длинный пароль');
  const wrongResponsePromise = waitForApi(page, '/api/admin/auth/login');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  assert.equal((await wrongResponsePromise).status(), 401);
  await page.getByRole('alert').filter({ hasText: 'Неверный e-mail или пароль.' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Войти', exact: true }).isDisabled(), false);

  const loginPattern = /\/api\/admin\/auth\/login$/;
  const limitedRoute = (route) => route.fulfill({
    status: 429,
    contentType: 'application/json',
    headers: { 'Retry-After': '7' },
    body: JSON.stringify({
      error: { code: 'rate_limited', message: 'Слишком много попыток входа. Повторите позже.' },
    }),
  });
  await page.route(loginPattern, limitedRoute);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: /Слишком много попыток входа/ }).waitFor();
  assert.match(normalize(await page.getByRole('alert').textContent()), /Повторите через 7 с\./);
  await page.unroute(loginPattern, limitedRoute);

  const unavailableRoute = (route) => route.abort();
  await page.route(loginPattern, unavailableRoute);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'Сервер недоступен. Повторите попытку.' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Войти', exact: true }).isDisabled(), false);
  assert.equal(new URL(page.url()).pathname, '/admin/login');
  await page.unroute(loginPattern, unavailableRoute);
});

test('сервер: недоступность API при проверке сессии не путается с выходом и повторяется', { timeout: 90000 }, async (t) => {
  const server = await startServer(t);
  const { page, requests } = await newPage(t);
  let failSession = true;
  const sessionPattern = /\/api\/admin\/auth\/session$/;
  const sessionRoute = async (route) => {
    if (failSession) {
      failSession = false;
      await route.abort();
      return;
    }
    await route.continue();
  };
  await page.route(sessionPattern, sessionRoute);

  await page.goto(`${server.baseUrl}/admin`);
  await page.getByRole('heading', { name: 'Панель недоступна' }).waitFor();
  assert.equal(normalize(await page.getByRole('alert').textContent()),
    'Сервер недоступен. Повторите попытку.');
  assert.equal(new URL(page.url()).pathname, '/admin');

  await page.getByRole('button', { name: 'Повторить' }).click();
  await page.waitForURL((url) => url.pathname === '/admin/login');
  await page.getByRole('heading', { name: 'Вход в панель управления' }).waitFor();
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: истёкшая сессия закрывает доступ, а выход с 401 возвращает на форму входа', { timeout: 120000 }, async (t) => {
  const server = await startServer(t);
  await createBrowserAdmin(server);
  const { page } = await newPage(t);
  const expireSessions = () => databaseRows(server, (db) => {
    db.prepare('UPDATE admin_sessions SET created_at = ?, expires_at = ?')
      .run('1999-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z');
  });

  await page.goto(`${server.baseUrl}/admin`);
  await page.waitForURL((url) => url.pathname === '/admin/login');
  assert.equal((await loginThroughUi(page)).status(), 200);
  await page.waitForURL((url) => url.pathname === '/admin');
  await page.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();

  await expireSessions();
  const expiredSessionPromise = waitForApi(page, '/api/admin/auth/session');
  await page.reload();
  assert.equal((await expiredSessionPromise).status(), 401);
  await page.waitForURL((url) => url.pathname === '/admin/login');
  await page.getByRole('heading', { name: 'Вход в панель управления' }).waitFor();

  assert.equal((await loginThroughUi(page)).status(), 200);
  await page.waitForURL((url) => url.pathname === '/admin');
  await page.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();

  await expireSessions();
  const expiredLogoutPromise = waitForApi(page, '/api/admin/auth/logout');
  await page.getByRole('button', { name: 'Выйти' }).click();
  assert.equal((await expiredLogoutPromise).status(), 401);
  await page.waitForURL((url) => url.pathname === '/admin/login');
  await page.getByText('Сессия истекла. Войдите снова.').waitFor();
  assert.equal(await databaseRows(server, (db) =>
    db.prepare('SELECT count(*) AS total FROM admin_sessions').get().total), 0);
});

test('сервер: поздний ответ проверки сессии не сбрасывает успешный вход и CSRF-токен', { timeout: 90000 }, async (t) => {
  const server = await startServer(t);
  await createBrowserAdmin(server);
  const { page, requests } = await newPage(t);
  const sessionPattern = /\/api\/admin\/auth\/session$/;
  let releaseSession;
  let markSessionStarted;
  const sessionGate = new Promise((resolve) => { releaseSession = resolve; });
  const sessionStarted = new Promise((resolve) => { markSessionStarted = resolve; });
  const delayedSession = async (route) => {
    markSessionStarted();
    await sessionGate;
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'unauthenticated', message: 'Требуется вход администратора.' },
      }),
    });
  };
  await page.route(sessionPattern, delayedSession);
  t.after(() => releaseSession());

  await page.goto(`${server.baseUrl}/admin/login`);
  await page.getByRole('heading', { name: 'Вход в панель управления' }).waitFor();
  await sessionStarted;
  const loginResponse = await loginThroughUi(page);
  assert.equal(loginResponse.status(), 200);
  const loginBody = await loginResponse.json();
  await page.waitForURL((url) => url.pathname === '/admin');
  await page.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();

  const staleSession = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' && url.pathname === '/api/admin/auth/session';
  });
  releaseSession();
  assert.equal((await staleSession).status(), 401);
  await page.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/admin');

  const logoutResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'POST' && url.pathname === '/api/admin/auth/logout';
  });
  await page.getByRole('button', { name: 'Выйти' }).click();
  const logout = await logoutResponse;
  assert.equal(logout.status(), 204);
  assert.equal(logout.request().headers()['x-csrf-token'], loginBody.csrfToken);
  await page.waitForURL((url) => url.pathname === '/admin/login');
  assertNoExternalRequests(requests, server.baseUrl);
});

// ---------------------------------------------------------------------------
// Статический режим
// ---------------------------------------------------------------------------

test('статика: главная, три категории, шесть изделий и отсутствие обращений к API', { timeout: 60000 }, async (t) => {
  const stat = await startStaticServer(t);
  const { page, requests } = await newPage(t, { favoritesKey: favoritesDemoKey });
  await page.goto(stat.baseUrl);
  await page.getByRole('heading', { name: /Мебель по/ }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.category-link').length === 3);
  assert.deepEqual(
    (await page.locator('.category-link > span:nth-child(2)').allTextContents()).map((text) => text.trim()),
    ['Встроенные шкафы', 'Гардеробные', 'Стеллажи и ТВ-зоны'],
  );
  await waitForCardCount(page, 3);
  await assertImagesLoaded(page, '.hero-figure img, .product-card img');
  await page.locator('.home-catalog-link').click();
  await page.waitForURL((url) => url.hash.startsWith('#/catalog'));
  await waitForCardCount(page, 6);
  assert.deepEqual(await cardNames(page), productNamesNewest);
  await assertImagesLoaded(page, '.catalog-grid img');
  await page.waitForLoadState('networkidle');
  const apiResponse = await page.request.get(`${stat.origin}/api/categories`);
  assert.equal(apiResponse.status(), 404);
  assertNoApiRequests(requests, { catalogImages: true });
  assertNoExternalRequests(requests, stat.origin);
});

test('статика: поиск, фильтрация, сортировка и пустая выдача работают локально', { timeout: 60000 }, async (t) => {
  const stat = await startStaticServer(t);
  const { page, requests } = await newPage(t, { favoritesKey: favoritesDemoKey });
  await page.goto(stat.route('/catalog'));
  await waitForCardCount(page, 6);

  await applyCatalogFilters(page, { q: 'библиотеки' });
  await waitForCardCount(page, 1);
  assert.deepEqual(await cardNames(page), ['Стеллаж для библиотеки']);
  await page.locator('.filter-reset').click();
  await waitForCardCount(page, 6);

  await applyCatalogFilters(page, { material: 'mdf' });
  await waitForCardCount(page, 3);
  assert.deepEqual(await cardNames(page), ['Стеллаж для библиотеки', 'ТВ-зона со стеллажом', 'Шкаф в прихожую']);
  await page.locator('.filter-reset').click();
  await waitForCardCount(page, 6);

  await applyCatalogFilters(page, { min: 150000, max: 200000 });
  await waitForCardCount(page, 2);
  assert.deepEqual(await cardNames(page), ['ТВ-зона со стеллажом', 'Встроенный шкаф в спальню']);
  await page.locator('.filter-reset').click();
  await waitForCardCount(page, 6);

  await page.locator('.results-bar select').selectOption('price-asc');
  await page.waitForFunction(() => {
    const prices = [...document.querySelectorAll('.product-card .product-price')]
      .map((element) => Number(element.textContent.replace(/\D/g, '')));
    return JSON.stringify(prices) === JSON.stringify([137000, 139000, 142000, 168000, 178000, 254000]);
  });
  await page.locator('.results-bar select').selectOption('price-desc');
  await page.waitForFunction(() => {
    const prices = [...document.querySelectorAll('.product-card .product-price')]
      .map((element) => Number(element.textContent.replace(/\D/g, '')));
    return JSON.stringify(prices) === JSON.stringify([254000, 178000, 168000, 142000, 139000, 137000]);
  });

  await page.locator('.catalog-categories').getByRole('link', { name: 'Гардеробные', exact: true }).click();
  await waitForCardCount(page, 2);
  await page.locator('.filter-reset').click();
  await waitForCardCount(page, 6);

  await applyCatalogFilters(page, { q: 'несуществующее слово' });
  await page.getByRole('heading', { name: 'Изделия не найдены' }).waitFor();
  assert.equal(await page.locator('.product-card').count(), 0);
  assertNoApiRequests(requests, { catalogImages: true });
});

test('статика: страница изделия, похожие и прямое открытие по hash-маршруту', { timeout: 60000 }, async (t) => {
  const stat = await startStaticServer(t);
  const { page, requests } = await newPage(t, { favoritesKey: favoritesDemoKey });
  await page.goto(stat.route('/catalog'));
  await waitForCardCount(page, 6);
  await page.locator('.product-card').filter({ hasText: 'Шкаф в прихожую' })
    .locator('.product-card-link').click();
  await page.waitForURL((url) => url.hash.startsWith('#/product/shkaf-v-prihozhuyu'));
  await page.getByRole('heading', { level: 1, name: 'Шкаф в прихожую' }).waitFor();
  await assertImagesLoaded(page, '.product-gallery img');
  const specs = normalize(await page.locator('.product-specs').innerText());
  assert.ok(specs.includes('2400 × 2650 × 600 мм'));
  assert.ok(specs.includes('МДФ, эмаль'));
  assert.ok(normalize(await page.locator('.product-cost').innerText()).includes(`от ${formatRubles(139000)}`));
  await page.getByRole('heading', { name: 'Похожие изделия' }).waitFor();
  assert.deepEqual(await cardNames(page, '.related-products .product-card'), ['Встроенный шкаф в спальню']);

  await page.reload();
  await page.getByRole('heading', { level: 1, name: 'Шкаф в прихожую' }).waitFor();
  await assertImagesLoaded(page, '.product-gallery img');

  await page.goto(stat.route('/product/vstroennyy-shkaf-v-spalnyu'));
  await page.getByRole('heading', { level: 1, name: 'Встроенный шкаф в спальню' }).waitFor();
  await page.goto(stat.route('/product/ne-sushestvuyushchiy-slug'));
  await page.getByRole('heading', { name: 'Страница не найдена' }).waitFor();
  assertNoApiRequests(requests, { catalogImages: true });
  assertNoExternalRequests(requests, stat.origin);
});

test('статика: избранное хранится в localStorage и переживает перезагрузку', { timeout: 60000 }, async (t) => {
  const stat = await startStaticServer(t);
  const { page, requests } = await newPage(t, { favoritesKey: favoritesDemoKey });
  await page.goto(stat.route('/catalog'));
  await waitForCardCount(page, 6);
  const card = page.locator('.product-card').filter({ hasText: 'Стеллаж для библиотеки' });
  await card.locator('.favorite-button').click();
  await page.waitForFunction(() => document.querySelector('.header-favorites')?.getAttribute('aria-label') === 'Избранное — 1');
  await page.waitForFunction((key) => localStorage.getItem(key) === '["product-06"]', favoritesDemoKey);
  await page.locator('.header-favorites').click();
  await page.waitForURL((url) => url.hash === '#/favorites');
  await waitForCardCount(page, 1);
  assert.deepEqual(await cardNames(page), ['Стеллаж для библиотеки']);
  await page.reload();
  await waitForCardCount(page, 1);
  await page.waitForFunction(() => document.querySelector('.header-favorites')?.getAttribute('aria-label') === 'Избранное — 1');
  await page.locator('.favorite-button').click();
  await page.getByRole('heading', { name: 'Здесь пока пусто' }).waitFor();
  await page.waitForFunction((key) => localStorage.getItem(key) === '[]', favoritesDemoKey);
  assertNoApiRequests(requests, { catalogImages: true });
  assertNoExternalRequests(requests, stat.origin);
});

test('статика: конфигуратор, калькулятор и локальная демо-заявка без запросов к API', { timeout: 60000 }, async (t) => {
  const stat = await startStaticServer(t);
  const { page, requests } = await newPage(t, { favoritesKey: favoritesDemoKey });
  await page.goto(stat.route('/configurator'));
  const scenario = await configureAndCalculate(page, 'hash');
  assert.equal(await page.getByLabel('Тема обращения').inputValue(), 'estimate');
  assertRequestFormSummary(normalize(await page.locator('.request-summary').innerText()), scenario.estimate);
  assert.match(await page.locator('.test-contact').innerText(), /preview@example\.invalid/);
  await page.getByRole('button', { name: /Создать демо-заявку/ }).click();
  const success = page.locator('.request-success');
  await success.waitFor();
  assert.equal(normalize(await success.textContent()), 'Демо-заявка DEMO-1 создана в текущем сеансе.');
  assert.equal(await page.locator('.tool-error').count(), 0);
  await page.waitForLoadState('networkidle');
  assertNoApiRequests(requests, { catalogImages: true });
  assertNoExternalRequests(requests, stat.origin);
});

test('статика: сборка не содержит серверного auth-адаптера и вызовов /api/admin', { timeout: 30000 }, async () => {
  const assetsDirectory = resolve(root, 'dist', 'assets');
  const scripts = (await readdir(assetsDirectory)).filter((name) => name.endsWith('.js'));
  assert.ok(scripts.length > 0, 'В сборке dist должен быть JS-бандл');
  const bundle = (await Promise.all(scripts.map((name) =>
    readFile(resolve(assetsDirectory, name), 'utf8')))).join('\n');
  assert.equal(bundle.includes('/api/admin'), false, 'Серверный auth-адаптер не должен попадать в статический бандл');
  assert.equal(bundle.includes('karkas_admin_session'), false, 'Имя серверной cookie не должно попадать в статический бандл');
  assert.equal(bundle.includes('demo-admin'), true, 'Статический бандл должен использовать демо-адаптер авторизации');
});

test('статика: открытая демо-админка работает без входа и запросов к API', { timeout: 60000 }, async (t) => {
  const stat = await startStaticServer(t);
  const { page, requests, context } = await newPage(t, { favoritesKey: favoritesDemoKey });
  await page.goto(stat.route('/admin'));
  await page.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Открытая демо-админка' }).waitFor();
  assert.equal(await page.locator('input[type=password]').count(), 0);
  assert.equal(await page.getByRole('heading', { name: 'Вход в панель управления' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Выйти' }).count(), 0);
  assert.ok(normalize(await page.locator('.admin-header').innerText()).includes('Демо-режим'));
  assert.equal((await context.cookies()).length, 0);

  await page.goto(stat.route('/admin/login'));
  await page.waitForURL((url) => url.hash === '#/admin');
  await page.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();
  assert.equal(await page.locator('input[type=password]').count(), 0);
  await page.waitForLoadState('networkidle');
  assertNoApiRequests(requests, { catalogImages: true });
  assertNoExternalRequests(requests, stat.origin);

  const { page: mobile, requests: mobileRequests } = await newPage(t, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    favoritesKey: favoritesDemoKey,
  });
  await mobile.goto(stat.route('/admin'));
  await mobile.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();
  await assertNoHorizontalOverflow(mobile, 'мобильная демо-админка');
  await mobile.waitForLoadState('networkidle');
  assertNoApiRequests(mobileRequests, { catalogImages: true });
  assertNoExternalRequests(mobileRequests, stat.origin);
});

// ---------------------------------------------------------------------------
// Мобильный smoke
// ---------------------------------------------------------------------------

async function mobileSmoke(t, { mode, baseUrl, route, favoriteButtonName }) {
  const { page, requests } = await newPage(t, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    favoritesKey: mode === 'hash' ? favoritesDemoKey : favoritesServerKey,
  });
  const isRoute = (url, path) => mode === 'hash' ? url.hash.startsWith(`#${path}`) : url.pathname === path;

  await page.goto(baseUrl);
  await page.getByRole('heading', { name: /Мебель по/ }).waitFor();
  await assertNoHorizontalOverflow(page, 'мобильная главная');
  const menuButton = page.locator('.menu-toggle');
  await menuButton.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#primary-navigation').isVisible(), false);
  await menuButton.click();
  await page.locator('#primary-navigation').waitFor({ state: 'visible' });
  assert.equal(await menuButton.getAttribute('aria-expanded'), 'true');
  await page.locator('#primary-navigation').getByRole('link', { name: 'Каталог', exact: true }).click();
  await page.waitForURL((url) => isRoute(url, '/catalog'));
  await waitForCardCount(page, 6);
  await page.waitForFunction(() => document.querySelector('.header-nav')?.dataset.open === 'false');
  await assertNoHorizontalOverflow(page, 'мобильный каталог');

  await page.locator('.product-card').filter({ hasText: 'Шкаф в прихожую' })
    .locator('.product-card-link').click();
  await page.waitForURL((url) => isRoute(url, '/product/shkaf-v-prihozhuyu'));
  await page.getByRole('heading', { level: 1, name: 'Шкаф в прихожую' }).waitFor();
  await assertImagesLoaded(page, '.product-gallery img');
  await assertNoHorizontalOverflow(page, 'мобильная страница изделия');

  await page.locator('.menu-toggle').click();
  await page.locator('#primary-navigation').getByRole('link', { name: 'Конфигуратор', exact: true }).click();
  await page.waitForURL((url) => isRoute(url, '/configurator'));
  await page.getByRole('heading', { name: 'Конфигуратор мебели' }).waitFor();
  assert.equal(await page.getByLabel('Тип мебели').isVisible(), true);
  assert.equal(await page.getByRole('link', { name: /Рассчитать стоимость/ }).isVisible(), true);
  await assertNoHorizontalOverflow(page, 'мобильный конфигуратор');

  await page.getByRole('link', { name: /Рассчитать стоимость/ }).click();
  await page.waitForURL((url) => isRoute(url, '/calculator'));
  await page.getByRole('heading', { name: 'Калькулятор стоимости' }).waitFor();
  assert.equal(await page.getByRole('button', { name: /Далее/ }).isVisible(), true);
  await assertNoHorizontalOverflow(page, 'мобильный калькулятор');

  await page.goto(route('/contacts'));
  await page.getByRole('heading', { name: 'Заявка на мебель' }).waitFor();
  assert.equal(await page.getByLabel('Тема обращения').isVisible(), true);
  assert.equal(await page.getByRole('button', { name: favoriteButtonName }).isVisible(), true);
  await assertNoHorizontalOverflow(page, 'мобильная форма заявки');

  if (mode === 'hash') assertNoApiRequests(requests, { catalogImages: true });
  assertNoExternalRequests(requests, new URL(baseUrl).origin);
}

test('мобильный smoke: серверный режим 390 × 844', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  await mobileSmoke(t, {
    mode: 'path',
    baseUrl: `${server.baseUrl}/`,
    route: (path) => `${server.baseUrl}${path}`,
    favoriteButtonName: /Сохранить заявку/,
  });
});

test('мобильный smoke: статический режим 390 × 844', { timeout: 60000 }, async (t) => {
  const stat = await startStaticServer(t);
  await mobileSmoke(t, {
    mode: 'hash',
    baseUrl: stat.baseUrl,
    route: stat.route,
    favoriteButtonName: /Создать демо-заявку/,
  });
});
