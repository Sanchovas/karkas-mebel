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

async function uploadDirectorySnapshot(directory) {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    return entries.map((entry) => {
      const stats = statSync(join(directory, entry.name));
      return {
        name: entry.name,
        directory: entry.isDirectory(),
        size: stats.size,
        mtimeMs: stats.mtimeMs,
      };
    }).sort((left, right) => left.name.localeCompare(right.name));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function startServer(t) {
  assert.ok(existsSync(join(root, 'dist-server', 'index.html')), 'Нет сборки dist-server. Запустите npm run build:server.');
  const directory = await mkdtemp(join(tmpdir(), 'karkas-browser-server-'));
  const dbPath = join(directory, 'browser.sqlite');
  const uploadsPath = join(directory, 'uploads');
  const defaultUploads = join(root, 'assets', 'uploads');
  const defaultUploadsSnapshot = await uploadDirectorySnapshot(defaultUploads);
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
      UPLOAD_DIRECTORY: uploadsPath,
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
    assert.deepEqual(
      await uploadDirectorySnapshot(defaultUploads),
      defaultUploadsSnapshot,
      'Браузерный тест изменил общий каталог загрузок assets/uploads',
    );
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
    uploadsPath,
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
  const { viewport, isMobile = false, hasTouch = isMobile, favorites, favoritesKey = favoritesServerKey } = options;
  const instance = await getBrowser();
  const context = await instance.newContext({
    viewport: viewport ?? { width: 1280, height: 800 },
    locale: 'ru-RU',
    isMobile,
    hasTouch,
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

function readDemoState(page) {
  return page.evaluate(async () => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('karkas-demo');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction('state', 'readonly');
        const request = transaction.objectStore('state').get('demo');
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      database.close();
    }
  });
}

function failNextDemoWrite(page, failure) {
  return page.evaluate((kind) => {
    const { prototype } = IDBObjectStore;
    const put = prototype.put;
    prototype.put = function (value, key) {
      if (this.name !== 'state' || key !== 'demo') return put.call(this, value, key);
      prototype.put = put;
      const write = put.call(this, value, key);
      if (kind === 'quota') throw new DOMException('Test quota failure', 'QuotaExceededError');
      // The duplicate key fails asynchronously and rolls back the queued put in the same transaction.
      this.add(value, key);
      return write;
    };
  }, failure);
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

async function createImageFile(page, {
  name, type = 'image/png', width = 64, height = 48, quality = 0.9,
}) {
  const base64 = await page.evaluate(({ width, height, type, quality }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, '#2f6b4f');
    gradient.addColorStop(1, '#d8e6d6');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    context.fillStyle = '#ffffff';
    context.fillRect(
      Math.floor(width / 4), Math.floor(height / 4),
      Math.max(1, Math.floor(width / 2)), Math.max(1, Math.floor(height / 2)),
    );
    const dataUrl = canvas.toDataURL(type, quality);
    return dataUrl.slice(dataUrl.indexOf(',') + 1);
  }, { width, height, type, quality });
  return { name, mimeType: type, buffer: Buffer.from(base64, 'base64') };
}

function collectUploadResponses(page, count, pathname) {
  return new Promise((resolve) => {
    const responses = [];
    const onResponse = (response) => {
      if (response.request().method() !== 'POST') return;
      if (new URL(response.url()).pathname !== pathname) return;
      responses.push(response);
      if (responses.length === count) {
        page.off('response', onResponse);
        resolve(responses);
      }
    };
    page.on('response', onResponse);
  });
}

async function adminPhotoSources(page) {
  return page.locator('.admin-photo-item:not(.admin-photo-uploading) img').evaluateAll(
    (images) => images.map((image) => image.getAttribute('src')),
  );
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
  await assertRequestConfirmation(page, receipt.id);
  return { request, response, body, receipt };
}

async function assertRequestConfirmation(page, receiptId, demo = false) {
  const confirmation = page.locator('.request-success');
  await confirmation.getByRole('heading', { name: 'Заявка сохранена' }).waitFor();
  assert.equal(await page.locator('.request-layout').count(), 0);
  assert.equal(await confirmation.getByRole('link', { name: 'В каталог' }).count(), 1);
  assert.equal(await confirmation.getByRole('link', { name: 'На главную' }).count(), 1);
  assert.equal(await confirmation.getByRole('link', { name: 'Открыть демо-админку' }).count(), demo ? 1 : 0);
  const text = await confirmation.innerText();
  assert.doesNotMatch(text, /DEMO-[\da-f]+|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/i);
  if (receiptId) assert.ok(!text.includes(receiptId));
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
  await assertImagesLoaded(page, '.hero-image, .product-card img');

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
  assert.equal(await page.locator('.product-specification').getAttribute('open'), '');
  await page.locator('.product-specification summary').click();
  assert.equal(await page.locator('.product-specification').getAttribute('open'), null);
  await page.locator('.product-specification summary').click();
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
  assert.ok(!(await page.locator('main').innerText()).includes(testContact.id));
  await page.getByLabel('Тема обращения').selectOption('project');
  await page.getByRole('link', { name: 'Изменить в калькуляторе' }).click();
  assert.equal(await page.locator('input[name=width]').inputValue(), '4000');
  await page.locator('input[name=width]').fill('4100');
  await page.getByRole('button', { name: 'Далее' }).click();
  assert.equal(await page.locator('input[type=radio][value=comfort]').isChecked(), true);
  assert.equal(await page.getByRole('checkbox', { name: 'Дополнительные полки' }).isChecked(), true);
  await page.getByRole('button', { name: 'Далее' }).click();
  await page.getByRole('link', { name: 'Оставить заявку' }).click();
  assert.equal(await page.getByLabel('Тема обращения').inputValue(), 'project');
  assert.match(await page.locator('.request-summary').innerText(), /4100 × 2800 × 450 мм/);
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: общая заявка сохраняется без выдуманного изделия и сметы', { timeout: 60000 }, async (t) => {
  const server = await startServer(t);
  const { page, requests } = await newPage(t);
  await page.goto(`${server.baseUrl}/contacts`);
  await page.getByRole('heading', { name: 'Заявка на мебель' }).waitFor();
  assert.ok(!(await page.locator('main').innerText()).includes(testContact.id));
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
  await assertRequestConfirmation(page);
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

test('сервер: управление категориями и товарами, скрытие и защищённый просмотр фото', { timeout: 150000 }, async (t) => {
  const server = await startServer(t);
  await createBrowserAdmin(server);
  const { page, requests } = await newPage(t);
  const mutations = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/admin/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method())) {
      mutations.push({ method: request.method(), path: url.pathname, headers: request.headers() });
    }
  });

  await page.goto(`${server.baseUrl}/admin`);
  await page.waitForURL((url) => url.pathname === '/admin/login');
  const loginResponse = await loginThroughUi(page);
  const loginBody = await loginResponse.json();
  await page.waitForURL((url) => url.pathname === '/admin');
  await page.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();

  const nav = page.getByRole('navigation', { name: 'Разделы администрирования' });
  for (const label of ['Обзор', 'Товары', 'Категории', 'Заявки']) {
    assert.equal(await nav.getByRole('link', { name: label, exact: true }).count(), 1, label);
  }
  await page.waitForFunction(() => document.querySelectorAll('.admin-stat dd').length === 6);
  assert.deepEqual(await page.locator('.admin-stat dd').allTextContents(), ['3', '6', '6', '0', '0', '0']);

  // Категории
  await nav.getByRole('link', { name: 'Категории', exact: true }).click();
  await page.getByRole('heading', { name: 'Категории', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-category-item').length === 3);

  const builtCategory = page.locator('.admin-category-item').filter({ hasText: 'Встроенные шкафы' });
  assert.equal(await builtCategory.getByRole('button', { name: 'Удалить' }).isDisabled(), true);

  await page.getByLabel('Название категории').fill('Столы');
  const createCategoryResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'POST' && url.pathname === '/api/admin/categories';
  });
  await page.getByRole('button', { name: 'Добавить категорию' }).click();
  assert.equal((await createCategoryResponse).status(), 201);
  await page.getByText('Категория добавлена.').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-category-item').length === 4);

  let newCategory = page.locator('.admin-category-item').filter({ hasText: 'Столы' });
  assert.ok(normalize(await newCategory.innerText()).includes('Адрес: /catalog/stoly'));
  await newCategory.getByRole('button', { name: 'Переименовать' }).click();
  const editingCategory = page.locator('.admin-category-item').filter({
    has: page.getByRole('button', { name: 'Сохранить', exact: true }),
  });
  await editingCategory.getByLabel('Название категории').fill('Столы и стулья');
  const saveCategoryResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'PATCH' && url.pathname.startsWith('/api/admin/categories/');
  });
  await editingCategory.getByRole('button', { name: 'Сохранить', exact: true }).click();
  assert.equal((await saveCategoryResponse).status(), 200);
  await page.getByText('Категория сохранена.').waitFor();
  newCategory = page.locator('.admin-category-item').filter({ hasText: 'Столы и стулья' });
  assert.ok(normalize(await newCategory.innerText()).includes('Адрес: /catalog/stoly'));

  const reorderResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'PUT' && url.pathname === '/api/admin/categories/order';
  });
  await newCategory.getByRole('button', { name: /Переместить категорию «Столы и стулья» выше/ }).click();
  assert.equal((await reorderResponse).status(), 200);
  await page.getByText('Порядок категорий сохранён.').waitFor();
  assert.deepEqual(
    await page.locator('.admin-category-info h2').allTextContents(),
    ['Встроенные шкафы', 'Гардеробные', 'Столы и стулья', 'Стеллажи и ТВ-зоны'],
  );

  let deleteDialog = '';
  page.once('dialog', async (dialog) => {
    deleteDialog = dialog.message();
    await dialog.accept();
  });
  const deleteCategoryResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'DELETE' && url.pathname.startsWith('/api/admin/categories/');
  });
  await newCategory.getByRole('button', { name: 'Удалить' }).click();
  assert.equal((await deleteCategoryResponse).status(), 204);
  assert.ok(deleteDialog.includes('Столы и стулья'));
  await page.getByText('Категория удалена.').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-category-item').length === 3);

  // Товары: фильтры и создание
  await nav.getByRole('link', { name: 'Товары', exact: true }).click();
  await page.getByRole('heading', { name: 'Товары', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-product-card').length === 6);
  await page.locator('select[name=category]').selectOption('category-walk');
  await page.waitForFunction(() => document.querySelectorAll('.admin-product-card').length === 2);
  await page.locator('select[name=category]').selectOption('');
  await page.waitForFunction(() => document.querySelectorAll('.admin-product-card').length === 6);

  await page.getByRole('link', { name: /Добавить товар/ }).first().click();
  await page.getByRole('heading', { name: 'Новый товар', exact: true }).waitFor();
  await page.getByText('Сохраните товар, чтобы добавить фотографии.').waitFor();
  assert.equal(await page.getByLabel('Добавить фотографии').count(), 0);
  await page.getByLabel('Название товара').fill('Тестовый комод');
  await page.locator('select[name=product-category]').selectOption('category-built');
  await page.getByLabel('Описание').fill('Комод для проверки управления каталогом.');
  await page.getByLabel('Цена от, ₽').fill('99000');
  await page.getByLabel('Ширина, мм').fill('1800');
  await page.getByLabel('Высота, мм').fill('900');
  await page.getByLabel('Глубина, мм').fill('500');
  await page.getByLabel('ЛДСП', { exact: true }).check();
  await page.getByRole('button', { name: 'Добавить характеристику' }).click();
  await page.getByLabel('Название характеристики 1').fill('Фасады');
  await page.getByLabel('Значение характеристики 1').fill('ЛДСП Egger');
  assert.equal(await page.getByLabel('Показывать товар на сайте').isChecked(), false);

  const createProductResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'POST' && url.pathname === '/api/admin/products';
  });
  await page.getByRole('button', { name: 'Создать товар' }).click();
  const createdResponse = await createProductResponse;
  assert.equal(createdResponse.status(), 201);
  const created = await createdResponse.json();
  assert.equal(created.slug, 'testovyy-komod');
  assert.equal(created.visible, false);
  await page.waitForURL((url) => url.pathname === `/admin/products/${created.id}`);
  await page.getByText('Товар создан и сохранён.').waitFor();
  await page.getByRole('heading', { name: 'Редактирование товара', exact: true }).waitFor();
  assert.equal(await page.getByLabel('Название товара').inputValue(), 'Тестовый комод');
  assert.equal(await page.getByLabel('Показывать товар на сайте').isChecked(), false);
  await page.getByRole('heading', { name: 'Фотографии' }).waitFor();
  await page.getByText('Фотографии ещё не добавлены.').waitFor();
  assert.equal((await fetch(`${server.baseUrl}/api/products/testovyy-komod`)).status, 404);

  // Редактирование, порядок характеристик, публичность и валидация
  await page.getByLabel('Цена от, ₽').fill('105000');
  await page.getByLabel('Показывать товар на сайте').check();
  await page.getByRole('button', { name: 'Добавить характеристику' }).click();
  await page.getByLabel('Название характеристики 2').fill('Ручки');
  await page.getByLabel('Значение характеристики 2').fill('Скрытые');
  await page.getByRole('button', { name: 'Переместить характеристику 2 выше' }).click();
  const saveProductResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'PATCH' && url.pathname === `/api/admin/products/${created.id}`;
  });
  await page.getByRole('button', { name: 'Сохранить товар' }).click();
  assert.equal((await saveProductResponse).status(), 200);
  await page.getByText('Изменения сохранены.').waitFor();
  const publicProductResponse = await fetch(`${server.baseUrl}/api/products/testovyy-komod`);
  assert.equal(publicProductResponse.status, 200);
  const publicProduct = await publicProductResponse.json();
  assert.equal(publicProduct.priceFrom, 105000);
  assert.deepEqual(publicProduct.specifications.map(({ name }) => name), ['Ручки', 'Фасады']);

  await page.getByLabel('Цена от, ₽').fill('100000001');
  let unexpectedPatch = 0;
  const patchCounter = (request) => {
    if (request.method() === 'PATCH' && new URL(request.url()).pathname.startsWith('/api/admin/products/')) {
      unexpectedPatch += 1;
    }
  };
  page.on('request', patchCounter);
  await page.getByRole('button', { name: 'Сохранить товар' }).click();
  await page.getByText('Цена должна быть целым числом от 0 до 100 000 000 ₽.').waitFor();
  assert.equal(unexpectedPatch, 0);
  page.off('request', patchCounter);

  // Список: скрытие товаров и защищённый просмотр фото скрытого товара
  page.once('dialog', async (dialog) => { await dialog.accept(); });
  await page.getByRole('link', { name: 'К списку товаров' }).click();
  await page.getByRole('heading', { name: 'Товары', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-product-card').length === 7);

  const customCard = page.locator('.admin-product-card').filter({ hasText: 'Тестовый комод' });
  assert.equal(await customCard.getByLabel('Показывать «Тестовый комод» на сайте').isChecked(), true);
  const hideCustomResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'PATCH' && url.pathname === `/api/admin/products/${created.id}`;
  });
  await customCard.getByLabel('Показывать «Тестовый комод» на сайте').uncheck();
  assert.equal((await hideCustomResponse).status(), 200);
  await page.getByText('Товар «Тестовый комод» скрыт с сайта.').waitFor();
  assert.equal((await fetch(`${server.baseUrl}/api/products/testovyy-komod`)).status, 404);

  const seedCard = page.locator('.admin-product-card').filter({ hasText: 'Встроенный шкаф в спальню' });
  const hideSeedResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'PATCH' && url.pathname === '/api/admin/products/product-01';
  });
  await seedCard.getByLabel('Показывать «Встроенный шкаф в спальню» на сайте').uncheck();
  assert.equal((await hideSeedResponse).status(), 200);
  await page.getByText('Товар «Встроенный шкаф в спальню» скрыт с сайта.').waitFor();
  assert.equal((await fetch(`${server.baseUrl}/api/products/vstroennyy-shkaf-v-spalnyu`)).status, 404);
  assert.equal((await fetch(`${server.baseUrl}/catalog-images/project-1.webp`)).status, 404);

  await seedCard.getByRole('link', { name: 'Встроенный шкаф в спальню' }).click();
  await page.waitForURL((url) => url.pathname === '/admin/products/product-01');
  await page.getByRole('heading', { name: 'Редактирование товара', exact: true }).waitFor();
  await page.locator('.admin-photo-item img').first().waitFor();
  const photoSrc = await page.locator('.admin-photo-item img').first().getAttribute('src');
  assert.equal(photoSrc, '/api/admin/products/product-01/images/image-01/content');
  await assertImagesLoaded(page, '.admin-photo-item img');
  assert.equal(
    (await fetch(`${server.baseUrl}/api/admin/products/product-01/images/image-01/content`)).status,
    401,
  );
  assert.equal((await fetch(`${server.baseUrl}/catalog-images/project-1.webp`)).status, 404);

  // Удаление созданного товара
  await page.getByRole('link', { name: 'К списку товаров' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.admin-product-card').length === 7);
  await page.locator('.admin-product-card').filter({ hasText: 'Тестовый комод' })
    .getByRole('link', { name: 'Тестовый комод' }).click();
  await page.waitForURL((url) => url.pathname === `/admin/products/${created.id}`);
  await page.getByRole('heading', { name: 'Редактирование товара', exact: true }).waitFor();
  let productDialog = '';
  page.once('dialog', async (dialog) => {
    productDialog = dialog.message();
    await dialog.accept();
  });
  const deleteProductResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'DELETE' && url.pathname === `/api/admin/products/${created.id}`;
  });
  await page.getByRole('button', { name: 'Удалить товар' }).click();
  assert.equal((await deleteProductResponse).status(), 204);
  assert.ok(productDialog.includes('Тестовый комод'));
  await page.waitForURL((url) => url.pathname === '/admin/products');
  await page.getByText('Товар «Тестовый комод» удалён.').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-product-card').length === 6);
  assert.equal((await fetch(`${server.baseUrl}/api/products/testovyy-komod`)).status, 404);

  const csrfMutations = mutations.filter((item) => item.path !== '/api/admin/auth/login');
  assert.ok(csrfMutations.length >= 8, 'Ожидаются изменяющие запросы администратора');
  for (const item of csrfMutations) {
    assert.equal(item.headers['x-csrf-token'], loginBody.csrfToken, `${item.method} ${item.path}`);
  }
  const storageDump = await page.evaluate(() => JSON.stringify({
    local: { ...localStorage },
    session: { ...sessionStorage },
  }));
  assert.equal(storageDump.includes(loginBody.csrfToken), false);
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: заявки — список, фильтры, карточка, смена статуса и обзор', { timeout: 90000 }, async (t) => {
  const server = await startServer(t);
  await createBrowserAdmin(server);
  const { page, requests } = await newPage(t);
  const mutations = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/admin/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method())) {
      mutations.push({ method: request.method(), path: url.pathname, headers: request.headers() });
    }
  });
  const calculationInput = {
    type: 'built',
    facade: 'cashmere',
    interior: 'basic',
    dimensions: { width: 3200, height: 2600, depth: 600 },
    options: ['shelves'],
  };
  const estimate = calculateEstimate(calculationInput);
  assert.ok(estimate);
  const createRequest = async (body) => {
    const response = await fetch(`${server.baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const measured = await createRequest({
    version: 1,
    topic: 'measurement',
    contact: testContact,
    context: {
      product: { id: 'product-01', slug: 'vstroennyy-shkaf-v-spalnyu' },
      configuration: { type: 'built', facade: 'cashmere', interior: 'basic' },
      calculation: { input: calculationInput },
    },
  });
  const project = await createRequest({
    version: 1,
    topic: 'project',
    contact: testContact,
    context: {},
  });
  await databaseRows(server, (db) => {
    db.prepare('UPDATE requests SET created_at = ? WHERE id = ?').run('2026-01-01T10:00:00.000Z', measured.id);
    db.prepare('UPDATE requests SET created_at = ? WHERE id = ?').run('2026-01-02T10:00:00.000Z', project.id);
  });

  await page.goto(`${server.baseUrl}/admin/requests`);
  await page.waitForURL((url) => url.pathname === '/admin/login');
  const loginResponse = await loginThroughUi(page);
  const loginBody = await loginResponse.json();
  await page.waitForURL((url) => url.pathname === '/admin/requests');
  await page.getByRole('heading', { name: 'Заявки', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-request-card').length === 2);
  assert.deepEqual(
    await page.locator('.admin-request-card .admin-request-info h2').allTextContents(),
    ['Без изделия', 'Встроенный шкаф в спальню'],
  );
  assert.deepEqual(
    await page.locator('.admin-request-card .admin-status').allTextContents(),
    ['Новая', 'Новая'],
  );
  await page.getByText('Найдено заявок: 2').waitFor();

  await page.locator('select[name=status]').selectOption('done');
  await page.getByText('Заявок по выбранным условиям нет.').waitFor();
  assert.equal(await page.locator('.admin-request-card').count(), 0);
  await page.locator('select[name=status]').selectOption('');
  await page.waitForFunction(() => document.querySelectorAll('.admin-request-card').length === 2);
  await page.locator('select[name=topic]').selectOption('measurement');
  await page.waitForFunction(() => document.querySelectorAll('.admin-request-card').length === 1);
  assert.deepEqual(
    await page.locator('.admin-request-card .admin-request-info h2').allTextContents(),
    ['Встроенный шкаф в спальню'],
  );
  await page.locator('select[name=topic]').selectOption('');
  await page.waitForFunction(() => document.querySelectorAll('.admin-request-card').length === 2);

  await page.locator('.admin-request-card').filter({ hasText: 'Встроенный шкаф в спальню' })
    .getByRole('link', { name: 'Встроенный шкаф в спальню' }).click();
  await page.waitForURL((url) => url.pathname === `/admin/requests/${measured.id}`);
  await page.getByRole('heading', { name: 'Заявка', exact: true }).waitFor();
  await page.getByText('Замер', { exact: true }).waitFor();
  const cardText = normalize(await page.locator('.admin-page').innerText());
  for (const expected of [
    'preview@example.invalid', 'Встроенный шкаф в спальню', '3200 × 2600 × 600 мм',
    'ЛДСП', 'Встроенный шкаф', 'Кашемир серый Egger', 'Базовое',
    'Материалы и раскрой', 'Фурнитура и наполнение', 'Доставка и монтаж',
    formatRubles(estimate.total), '12 раб. дн.',
  ]) {
    assert.ok(cardText.includes(expected), `В карточке заявки нет «${expected}»`);
  }
  assert.equal(cardText.includes('pricingVersion'), false);
  assert.equal(cardText.includes('legacy-v1'), false);
  assert.equal(await page.locator('.admin-status').first().textContent(), 'Новая');

  await page.locator('select[name=request-status]').selectOption('in_progress');
  const statusResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'PATCH' && url.pathname === `/api/admin/requests/${measured.id}`;
  });
  await page.getByRole('button', { name: 'Сохранить статус' }).click();
  const statusResponse = await statusResponsePromise;
  assert.equal(statusResponse.status(), 200);
  assert.equal(statusResponse.request().postDataJSON().status, 'in_progress');
  await page.getByText('Статус заявки сохранён.').waitFor();
  await page.waitForFunction(() => document.querySelector('.admin-status')?.textContent === 'В работе');
  assert.equal(await page.getByRole('button', { name: 'Сохранить статус' }).isDisabled(), true);
  const statusMutations = mutations.filter((item) => item.method === 'PATCH'
    && item.path === `/api/admin/requests/${measured.id}`);
  assert.equal(statusMutations.length, 1);
  assert.equal(statusMutations[0].headers['x-csrf-token'], loginBody.csrfToken);
  await databaseRows(server, (db) => {
    assert.equal(db.prepare('SELECT status FROM requests WHERE id = ?').get(measured.id).status, 'in_progress');
  });

  await page.getByRole('link', { name: 'К списку заявок' }).click();
  await page.waitForURL((url) => url.pathname === '/admin/requests');
  await page.waitForFunction(() => document.querySelectorAll('.admin-request-card').length === 2);
  assert.equal(
    await page.locator('.admin-request-card').filter({ hasText: 'Встроенный шкаф в спальню' })
      .locator('.admin-status').textContent(),
    'В работе',
  );
  await page.locator('select[name=status]').selectOption('new');
  await page.waitForFunction(() => document.querySelectorAll('.admin-request-card').length === 1);
  assert.equal(
    await page.locator('.admin-request-card .admin-request-info h2').textContent(),
    'Без изделия',
  );
  await page.locator('select[name=status]').selectOption('in_progress');
  await page.waitForFunction(() => document.querySelectorAll('.admin-request-card').length === 1);
  assert.equal(
    await page.locator('.admin-request-card .admin-request-info h2').textContent(),
    'Встроенный шкаф в спальню',
  );

  const nav = page.getByRole('navigation', { name: 'Разделы администрирования' });
  await nav.getByRole('link', { name: 'Обзор', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/admin');
  await page.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-stat dd').length === 6);
  assert.deepEqual(
    await page.locator('.admin-stat dd').allTextContents(),
    ['3', '6', '6', '0', '2', '1'],
  );
  await page.getByRole('heading', { name: 'Последние заявки' }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-request-list-compact .admin-request-card').length === 2);
  const recentText = await page.locator('.admin-request-list-compact').innerText();
  assert.ok(normalize(recentText).includes('Встроенный шкаф в спальню'));
  assert.ok(normalize(recentText).includes('В работе'));
  assert.ok(normalize(recentText).includes('Без изделия'));

  const requestsReloadPromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'GET'
      && url.pathname === '/api/admin/requests'
      && !url.searchParams.has('cursor');
  });
  await nav.getByRole('link', { name: 'Заявки', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/admin/requests');
  assert.equal((await requestsReloadPromise).status(), 200);
  await page.getByRole('heading', { name: 'Заявки', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-request-card').length === 2);
  const fresh = await createRequest({
    version: 1,
    topic: 'measurement',
    contact: testContact,
    context: {
      product: { id: 'product-02', slug: 'shkaf-v-prihozhuyu' },
    },
  });
  await databaseRows(server, (db) => {
    db.prepare('UPDATE requests SET created_at = ? WHERE id = ?')
      .run('2026-01-03T10:00:00.000Z', fresh.id);
    db.prepare("UPDATE requests SET status = 'canceled' WHERE id = ?").run(measured.id);
  });
  const refreshResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'GET'
      && url.pathname === '/api/admin/requests'
      && !url.searchParams.has('cursor');
  });
  await page.getByRole('button', { name: 'Обновить', exact: true }).click();
  assert.equal((await refreshResponsePromise).status(), 200);
  await page.waitForFunction(() => document.querySelectorAll('.admin-request-card').length === 3);
  assert.deepEqual(
    await page.locator('.admin-request-card .admin-request-info h2').allTextContents(),
    ['Шкаф в прихожую', 'Без изделия', 'Встроенный шкаф в спальню'],
  );
  assert.equal(
    await page.locator('.admin-request-card')
      .filter({ hasText: 'Встроенный шкаф в спальню' })
      .locator('.admin-status').textContent(),
    'Отменена',
  );

  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: управление фотографиями — WebP, подписи, порядок, удаление и скрытый товар', { timeout: 180000 }, async (t) => {
  const server = await startServer(t);
  await createBrowserAdmin(server);
  const { page, context, requests } = await newPage(t);
  await context.addInitScript(() => {
    const store = { created: [], revoked: [] };
    window.__blobUrls = store;
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (value) => {
      const url = create(value);
      store.created.push(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      store.revoked.push(url);
      return revoke(url);
    };
  });

  const uploadPath = '/api/admin/products/product-01/images';
  const uploadPattern = /\/api\/admin\/products\/product-01\/images$/;
  const imageSrc = (id) => `${uploadPath}/${id}/content`;
  const mutations = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/admin/')
        && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method())) {
      mutations.push({
        method: request.method(),
        path: url.pathname,
        headers: request.headers(),
        body: request.postDataBuffer(),
      });
    }
  });

  await page.goto(`${server.baseUrl}/admin/products/product-01`);
  await page.waitForURL((url) => url.pathname === '/admin/login');
  const loginResponse = await loginThroughUi(page);
  assert.equal(loginResponse.status(), 200);
  const loginBody = await loginResponse.json();
  await page.waitForURL((url) => url.pathname === '/admin/products/product-01');
  await page.getByRole('heading', { name: 'Редактирование товара', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-photo-item').length === 1);
  await assertImagesLoaded(page, '.admin-photo-item img');

  let releaseFirstUpload;
  const firstUploadGate = new Promise((resolve) => { releaseFirstUpload = resolve; });
  t.after(() => releaseFirstUpload?.());
  let gated = false;
  const gateUpload = async (route) => {
    if (!gated && route.request().method() === 'POST') {
      gated = true;
      await firstUploadGate;
    }
    await route.continue();
  };
  await page.route(uploadPattern, gateUpload);

  const pngFile = await createImageFile(page, {
    name: 'komod.png', type: 'image/png', width: 2600, height: 1300,
  });
  const jpgFile = await createImageFile(page, {
    name: 'komod.jpg', type: 'image/jpeg', width: 640, height: 480,
  });
  const webpFile = await createImageFile(page, {
    name: 'komod.webp', type: 'image/webp', width: 320, height: 240,
  });
  const firstBatchResponses = collectUploadResponses(page, 3, uploadPath);
  await page.getByLabel('Добавить фотографии').setInputFiles([pngFile, jpgFile, webpFile]);

  const previewImage = page.locator('.admin-photo-uploading img');
  await previewImage.waitFor();
  assert.match(await previewImage.getAttribute('src'), /^blob:/);
  await page.getByText('Загружаем «komod.png»… (1 из 3)').waitFor();
  releaseFirstUpload();

  const batchResponses = await firstBatchResponses;
  await page.unroute(uploadPattern, gateUpload);
  assert.deepEqual(batchResponses.map((response) => response.status()), [201, 201, 201]);
  const [uploadedPng, uploadedJpg, uploadedWebp] = await Promise.all(
    batchResponses.map((response) => response.json()),
  );
  const storedUploads = await readdir(server.uploadsPath);
  assert.equal(storedUploads.filter((name) => name.endsWith('.webp')).length, 3);
  assert.equal(uploadedPng.width, 2000);
  assert.equal(uploadedPng.height, 1000);
  assert.equal(uploadedPng.alt, 'Встроенный шкаф в спальню');
  assert.equal(uploadedJpg.width, 640);
  assert.equal(uploadedJpg.height, 480);
  assert.equal(uploadedWebp.width, 320);
  assert.equal(uploadedWebp.height, 240);
  for (const image of [uploadedPng, uploadedJpg, uploadedWebp]) {
    assert.equal(image.src, imageSrc(image.id));
    assert.equal('fileKey' in image, false);
    assert.equal('file_key' in image, false);
  }
  await page.locator('.admin-photo-uploading').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelectorAll('.admin-photo-item:not(.admin-photo-uploading)').length === 4);
  await page.getByText('Загружено фотографий: 3.').waitFor();
  await assertImagesLoaded(page, '.admin-photo-item img');

  const imageUploads = mutations.filter((item) => item.method === 'POST' && item.path === uploadPath);
  assert.equal(imageUploads.length, 3);
  for (const item of imageUploads) {
    assert.equal(item.headers['content-type'], 'image/webp');
    assert.equal(item.headers['x-csrf-token'], loginBody.csrfToken);
    assert.ok(Buffer.isBuffer(item.body));
    assert.equal(item.body.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(item.body.subarray(8, 12).toString('ascii'), 'WEBP');
  }
  const firstBlobState = await page.evaluate(() => window.__blobUrls);
  assert.ok(firstBlobState.created.length >= 6, 'Ожидались временные Blob URL для подготовки и предпросмотра');
  assert.deepEqual(
    [...new Set(firstBlobState.created)].filter((url) => !firstBlobState.revoked.includes(url)),
    [],
    'После загрузки не должно оставаться неосвобождённых Blob URL',
  );

  const photoItem = (imageId) => page.locator('.admin-photo-item').filter({
    has: page.locator(`img[src$="/images/${imageId}/content"]`),
  });

  const pngItem = photoItem(uploadedPng.id);
  const altInput = pngItem.getByLabel('Описание фотографии');
  const patchImageRequests = () => mutations.filter((item) =>
    item.method === 'PATCH' && item.path.startsWith(`${uploadPath}/`));
  const patchCount = patchImageRequests().length;
  await altInput.fill('');
  await pngItem.getByRole('button', { name: 'Сохранить подпись' }).click();
  await pngItem.getByText('Введите описание фотографии.').waitFor();
  assert.equal(await altInput.getAttribute('aria-invalid'), 'true');
  assert.equal(patchImageRequests().length, patchCount);

  await altInput.fill('Комод с деревянными фасадами');
  const altResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'PATCH'
      && url.pathname === `${uploadPath}/${uploadedPng.id}`;
  });
  await pngItem.getByRole('button', { name: 'Сохранить подпись' }).click();
  const altResponse = await altResponsePromise;
  assert.equal(altResponse.status(), 200);
  assert.equal(altResponse.request().postDataJSON().alt, 'Комод с деревянными фасадами');
  assert.equal((await altResponse.json()).alt, 'Комод с деревянными фасадами');
  await page.getByText('Описание фотографии сохранено.').waitFor();

  const firstReorderResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'PUT' && url.pathname === `${uploadPath}/order`;
  });
  await photoItem(uploadedPng.id).getByRole('button', { name: 'Влево' }).click();
  const firstReorder = await firstReorderResponse;
  assert.equal(firstReorder.status(), 200);
  assert.deepEqual(firstReorder.request().postDataJSON(), {
    ids: [uploadedPng.id, 'image-01', uploadedJpg.id, uploadedWebp.id],
  });
  await page.getByText('Порядок фотографий сохранён.').waitFor();
  assert.deepEqual(
    await adminPhotoSources(page),
    [uploadedPng.id, 'image-01', uploadedJpg.id, uploadedWebp.id].map(imageSrc),
  );

  const coverResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'PUT' && url.pathname === `${uploadPath}/order`;
  });
  await photoItem(uploadedJpg.id).getByRole('button', { name: 'Сделать обложкой' }).click();
  const coverResult = await coverResponse;
  assert.equal(coverResult.status(), 200);
  assert.deepEqual(coverResult.request().postDataJSON(), {
    ids: [uploadedJpg.id, uploadedPng.id, 'image-01', uploadedWebp.id],
  });
  await page.getByText('Фотография выбрана обложкой.').waitFor();
  assert.equal(await page.locator('.admin-photo-item img').first().getAttribute('src'), imageSrc(uploadedJpg.id));
  assert.ok(normalize(await page.locator('.admin-photo-item').first().innerText()).includes('Обложка'));

  const moveResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'PUT' && url.pathname === `${uploadPath}/order`;
  });
  await photoItem(uploadedPng.id).getByRole('button', { name: 'Вправо' }).focus();
  await page.keyboard.press('Enter');
  const moveResponse = await moveResponsePromise;
  assert.equal(moveResponse.status(), 200);
  assert.deepEqual(moveResponse.request().postDataJSON(), {
    ids: [uploadedJpg.id, 'image-01', uploadedPng.id, uploadedWebp.id],
  });
  await page.waitForFunction((expected) => {
    const sources = [...document.querySelectorAll('.admin-photo-item:not(.admin-photo-uploading) img')]
      .map((image) => image.getAttribute('src'));
    return JSON.stringify(sources) === JSON.stringify(expected);
  }, [uploadedJpg.id, 'image-01', uploadedPng.id, uploadedWebp.id].map(imageSrc));

  const uploadsBefore = mutations.filter((item) => item.method === 'POST' && item.path === uploadPath).length;
  const hugeFile = {
    name: 'huge.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(20 * 1024 * 1024 + 1, 1),
  };
  await page.getByLabel('Добавить фотографии').setInputFiles([hugeFile]);
  await page.getByRole('alert').getByText(/Исходный файл больше 20 МБ/).waitFor();
  assert.equal(
    mutations.filter((item) => item.method === 'POST' && item.path === uploadPath).length,
    uploadsBefore,
  );

  const goodA = await createImageFile(page, { name: 'good-a.png', type: 'image/png', width: 40, height: 30 });
  const goodB = await createImageFile(page, { name: 'good-b.jpg', type: 'image/jpeg', width: 48, height: 36 });
  const badFile = { name: 'bad.txt', mimeType: 'text/plain', buffer: Buffer.from('не изображение') };
  const brokenFile = {
    name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('не PNG, а повреждённые данные'),
  };
  const mixedResponses = collectUploadResponses(page, 2, uploadPath);
  await page.getByLabel('Добавить фотографии').setInputFiles([goodA, badFile, brokenFile, goodB]);
  const mixed = await mixedResponses;
  assert.deepEqual(mixed.map((response) => response.status()), [201, 201]);
  const [goodAImage] = await Promise.all(mixed.map((response) => response.json()));
  await page.locator('.admin-photo-uploading').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelectorAll('.admin-photo-item:not(.admin-photo-uploading)').length === 6);
  await page.getByText('Загружено 2 из 4 фотографий.').waitFor();
  const mixedAlert = page.getByRole('alert');
  await mixedAlert.getByText(/bad\.txt/).waitFor();
  await mixedAlert.getByText(/broken\.png/).waitFor();
  const mixedAlertText = normalize(await mixedAlert.innerText());
  assert.ok(mixedAlertText.includes('JPEG, PNG и WebP'));
  assert.ok(mixedAlertText.includes('Не удалось открыть изображение'));

  const failA = await createImageFile(page, { name: 'fail-a.png', type: 'image/png', width: 30, height: 20 });
  const failB = await createImageFile(page, { name: 'fail-b.png', type: 'image/png', width: 30, height: 20 });
  let failAttempt = 0;
  const failUploadRoute = async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    failAttempt += 1;
    if (failAttempt === 2) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'internal_error', message: 'Не удалось сохранить фотографию. Повторите попытку.' },
        }),
      });
      return;
    }
    return route.continue();
  };
  await page.route(uploadPattern, failUploadRoute);
  const partialResponses = collectUploadResponses(page, 2, uploadPath);
  await page.getByLabel('Добавить фотографии').setInputFiles([failA, failB]);
  const partial = await partialResponses;
  await page.unroute(uploadPattern, failUploadRoute);
  assert.deepEqual(partial.map((response) => response.status()), [201, 500]);
  await partial[0].json();
  await page.locator('.admin-photo-uploading').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelectorAll('.admin-photo-item:not(.admin-photo-uploading)').length === 7);
  await page.getByText('Загружено 1 из 2 фотографий.').waitFor();
  await page.getByRole('alert').getByText(/fail-b\.png/).waitFor();
  assert.ok(normalize(await page.getByRole('alert').innerText())
    .includes('Не удалось сохранить фотографию. Повторите попытку.'));

  const uploadsBeforeLimit = mutations.filter((item) => item.method === 'POST' && item.path === uploadPath).length;
  const tooMany = Array.from({ length: 6 }, (_, index) => ({
    name: `extra-${index + 1}.png`, mimeType: 'image/png', buffer: goodA.buffer,
  }));
  await page.getByLabel('Добавить фотографии').setInputFiles(tooMany);
  await page.getByRole('alert').getByText(/Сейчас можно добавить ещё 5/).waitFor();
  assert.equal(
    mutations.filter((item) => item.method === 'POST' && item.path === uploadPath).length,
    uploadsBeforeLimit,
  );
  assert.equal(await page.locator('.admin-photo-item:not(.admin-photo-uploading)').count(), 7);

  const limitFiles = Array.from({ length: 5 }, (_, index) => ({
    name: `limit-${index + 1}.png`, mimeType: 'image/png', buffer: goodA.buffer,
  }));
  const limitResponses = collectUploadResponses(page, 5, uploadPath);
  await page.getByLabel('Добавить фотографии').setInputFiles(limitFiles);
  const limitResults = await limitResponses;
  assert.ok(limitResults.every((response) => response.status() === 201));
  const limitImages = await Promise.all(limitResults.map((response) => response.json()));
  await page.locator('.admin-photo-uploading').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelectorAll('.admin-photo-item:not(.admin-photo-uploading)').length === 12);
  await page.getByText('Загружено фотографий: 5.').waitFor();
  assert.equal(await page.getByLabel('Добавить фотографии').isDisabled(), true);
  await page.getByText(/Достигнут лимит: 12 фотографий/).waitFor();

  const blobState = await page.evaluate(() => window.__blobUrls);
  assert.ok(blobState.created.length >= 10);
  assert.deepEqual(
    [...new Set(blobState.created)].filter((url) => !blobState.revoked.includes(url)),
    [],
    'После серии загрузок все временные Blob URL должны быть освобождены',
  );

  const deletePath = (id) => `${uploadPath}/${id}`;
  const deleteImageRequests = () => mutations.filter((item) =>
    item.method === 'DELETE' && item.path.startsWith(`${uploadPath}/`));
  let dismissDialog = '';
  page.once('dialog', async (dialog) => {
    dismissDialog = dialog.message();
    await dialog.dismiss();
  });
  const deleteCountBeforeCancel = deleteImageRequests().length;
  await photoItem(limitImages[4].id).getByRole('button', { name: 'Удалить' }).click();
  assert.ok(dismissDialog.length > 0);
  assert.equal(deleteImageRequests().length, deleteCountBeforeCancel);
  assert.equal(await page.locator('.admin-photo-item').count(), 12);

  let acceptedDialog = '';
  page.once('dialog', async (dialog) => {
    acceptedDialog = dialog.message();
    await dialog.accept();
  });
  const deletePngResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'DELETE' && url.pathname === deletePath(uploadedPng.id);
  });
  await photoItem(uploadedPng.id).getByRole('button', { name: 'Удалить' }).click();
  assert.equal((await deletePngResponse).status(), 204);
  assert.ok(acceptedDialog.includes('Комод с деревянными фасадами'));
  await page.getByText('Фотография удалена.').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-photo-item:not(.admin-photo-uploading)').length === 11);
  assert.equal(await page.getByLabel('Добавить фотографии').isDisabled(), false);

  page.once('dialog', async (dialog) => { await dialog.accept(); });
  const deleteCoverResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'DELETE' && url.pathname === deletePath(uploadedJpg.id);
  });
  await photoItem(uploadedJpg.id).getByRole('button', { name: 'Удалить' }).click();
  assert.equal((await deleteCoverResponse).status(), 204);
  await page.waitForFunction(() => document.querySelectorAll('.admin-photo-item:not(.admin-photo-uploading)').length === 10);
  await page.waitForFunction((src) => (
    document.querySelector('.admin-photo-item img')?.getAttribute('src') === src
  ), imageSrc('image-01'));
  assert.ok(normalize(await page.locator('.admin-photo-item').first().innerText()).includes('Обложка'));
  assert.equal(await page.locator('.admin-cover-badge').count(), 1);

  const visibility = page.getByLabel('Показывать товар на сайте');
  assert.equal(await visibility.isChecked(), true);
  await visibility.uncheck();
  const saveProductResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'PATCH' && url.pathname === '/api/admin/products/product-01';
  });
  await page.getByRole('button', { name: 'Сохранить товар' }).click();
  assert.equal((await saveProductResponse).status(), 200);
  await page.getByText('Изменения сохранены.').waitFor();

  await page.reload();
  await page.getByRole('heading', { name: 'Редактирование товара', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-photo-item').length === 10);
  await assertImagesLoaded(page, '.admin-photo-item img');
  assert.equal(
    await page.locator('.admin-photo-item img').first().getAttribute('src'),
    '/api/admin/products/product-01/images/image-01/content',
  );
  const protectedStatus = await page.evaluate(async () => {
    const response = await fetch('/api/admin/products/product-01/images/image-01/content');
    return response.status;
  });
  assert.equal(protectedStatus, 200);
  assert.equal((await fetch(`${server.baseUrl}/api/products/vstroennyy-shkaf-v-spalnyu`)).status, 404);
  assert.equal((await fetch(`${server.baseUrl}/catalog-images/project-1.webp`)).status, 404);
  assert.equal(
    (await fetch(`${server.baseUrl}/api/admin/products/product-01/images/image-01/content`)).status,
    401,
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('heading', { name: 'Фотографии' }).scrollIntoViewIfNeeded();
  assert.equal(await page.getByLabel('Добавить фотографии').isVisible(), true);
  await assertNoHorizontalOverflow(page, 'мобильная карточка товара с фотографиями');

  const csrfMutations = mutations.filter((item) => item.path !== '/api/admin/auth/login');
  assert.ok(csrfMutations.length > 10, 'Ожидаются изменяющие запросы администратора');
  for (const item of csrfMutations) {
    assert.equal(item.headers['x-csrf-token'], loginBody.csrfToken, `${item.method} ${item.path}`);
  }
  const storageDump = await page.evaluate(() => JSON.stringify({
    local: { ...localStorage },
    session: { ...sessionStorage },
  }));
  assert.equal(storageDump.includes(loginBody.csrfToken), false);
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: 401 административного API возвращает на вход с уведомлением и next', { timeout: 90000 }, async (t) => {
  const server = await startServer(t);
  await createBrowserAdmin(server);
  const { page, requests } = await newPage(t);
  await page.goto(`${server.baseUrl}/admin/login`);
  await page.getByRole('heading', { name: 'Вход в панель управления' }).waitFor();
  assert.equal((await loginThroughUi(page)).status(), 200);
  await page.waitForURL((url) => url.pathname === '/admin');
  const nav = page.getByRole('navigation', { name: 'Разделы администрирования' });
  await nav.getByRole('link', { name: 'Товары', exact: true }).click();
  await page.getByRole('heading', { name: 'Товары', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-product-card').length === 6);

  await databaseRows(server, (db) => {
    db.prepare('UPDATE admin_sessions SET created_at = ?, expires_at = ?')
      .run('1999-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z');
  });
  const expiredResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' && url.pathname === '/api/admin/categories';
  });
  await nav.getByRole('link', { name: 'Категории', exact: true }).click();
  assert.equal((await expiredResponse).status(), 401);
  await page.waitForURL((url) => url.pathname === '/admin/login' &&
    url.searchParams.get('next') === '/admin/categories');
  await page.getByText('Сессия истекла. Войдите снова.').waitFor();
  await page.getByRole('heading', { name: 'Вход в панель управления' }).waitFor();

  const relogin = await loginThroughUi(page);
  assert.equal(relogin.status(), 200);
  await page.waitForURL((url) => url.pathname === '/admin/categories');
  await page.getByRole('heading', { name: 'Категории', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-category-item').length === 3);
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: черновики предупреждают об уходе и восстанавливаются после 401', { timeout: 180000 }, async (t) => {
  const server = await startServer(t);
  await createBrowserAdmin(server);
  const { page, requests } = await newPage(t);

  await page.goto(`${server.baseUrl}/admin/products/product-01`);
  await page.waitForURL((url) => url.pathname === '/admin/login');
  assert.equal((await loginThroughUi(page)).status(), 200);
  await page.waitForURL((url) => url.pathname === '/admin/products/product-01');
  await page.getByRole('heading', { name: 'Редактирование товара', exact: true }).waitFor();
  const nav = page.getByRole('navigation', { name: 'Разделы администрирования' });
  await nav.getByRole('link', { name: 'Товары', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/admin/products');
  await page.getByRole('heading', { name: 'Товары', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-product-card').length === 6);
  await page.locator('.admin-product-card').filter({ hasText: 'Встроенный шкаф в спальню' })
    .getByRole('link', { name: 'Встроенный шкаф в спальню' }).click();
  await page.waitForURL((url) => url.pathname === '/admin/products/product-01');
  await page.getByRole('heading', { name: 'Редактирование товара', exact: true }).waitFor();

  const nameInput = page.getByLabel('Название товара');
  const originalName = await nameInput.inputValue();
  await nameInput.fill('Черновик товара');

  const beforeUnloadPrevented = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.equal(beforeUnloadPrevented, true);

  const backDialogPromise = page.waitForEvent('dialog');
  const backNavigation = page.goBack();
  const backDialog = await backDialogPromise;
  const backMessage = backDialog.message();
  await backDialog.dismiss();
  await backNavigation;
  assert.match(backMessage, /несохранённые/);
  await page.waitForFunction(() => window.location.pathname === '/admin/products/product-01');
  await page.waitForFunction(
    (expected) => document.querySelector('input[name="product-name"]')?.value === expected,
    'Черновик товара',
  );
  assert.equal(await nameInput.inputValue(), 'Черновик товара');

  const discardBackDialogPromise = page.waitForEvent('dialog');
  const discardBackNavigation = page.goBack();
  const discardBackDialog = await discardBackDialogPromise;
  assert.match(discardBackDialog.message(), /несохранённые/);
  await discardBackDialog.accept();
  await discardBackNavigation;
  await page.waitForURL((url) => url.pathname === '/admin/products');
  await page.getByRole('heading', { name: 'Товары', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-product-card').length === 6);
  assert.deepEqual(
    await page.evaluate(() => Object.keys(sessionStorage)
      .filter((key) => key.includes('product:product-01'))),
    [],
  );
  await page.locator('.admin-product-card').filter({ hasText: 'Встроенный шкаф в спальню' })
    .getByRole('link', { name: 'Встроенный шкаф в спальню' }).click();
  await page.waitForURL((url) => url.pathname === '/admin/products/product-01');
  await page.getByRole('heading', { name: 'Редактирование товара', exact: true }).waitFor();
  assert.equal(await nameInput.inputValue(), originalName);
  await nameInput.fill('Черновик товара');

  let dismissedMessage = '';
  page.once('dialog', async (dialog) => {
    dismissedMessage = dialog.message();
    await dialog.dismiss();
  });
  await nav.getByRole('link', { name: 'Категории', exact: true }).click();
  assert.match(dismissedMessage, /несохранённые изменения/);
  assert.equal(new URL(page.url()).pathname, '/admin/products/product-01');
  assert.equal(await nameInput.inputValue(), 'Черновик товара');

  let acceptedMessage = '';
  page.once('dialog', async (dialog) => {
    acceptedMessage = dialog.message();
    await dialog.accept();
  });
  await nav.getByRole('link', { name: 'Категории', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/admin/categories');
  await page.getByRole('heading', { name: 'Категории', exact: true }).waitFor();
  assert.match(acceptedMessage, /несохранённые изменения/);
  assert.deepEqual(
    await page.evaluate(() => Object.keys(sessionStorage)
      .filter((key) => key.includes('product:product-01'))),
    [],
  );

  await page.waitForFunction(() => document.querySelectorAll('.admin-category-item').length === 3);
  const categoryRows = page.locator('.admin-category-item');
  await categoryRows.nth(0).getByRole('button', { name: 'Переименовать' }).click();
  const editNameInput = page.locator('.admin-category-edit input').first();
  await editNameInput.fill('Черновик категории');
  let switchMessage = '';
  page.once('dialog', async (dialog) => {
    switchMessage = dialog.message();
    await dialog.dismiss();
  });
  await categoryRows.nth(1).getByRole('button', { name: 'Переименовать' }).click();
  assert.match(switchMessage, /несохранённые изменения/);
  assert.equal(await editNameInput.inputValue(), 'Черновик категории');
  let cancelMessage = '';
  page.once('dialog', async (dialog) => {
    cancelMessage = dialog.message();
    await dialog.accept();
  });
  await page.locator('.admin-category-edit').getByRole('button', { name: 'Отмена' }).click();
  assert.match(cancelMessage, /Отменить изменения/);
  await page.locator('.admin-category-edit').waitFor({ state: 'detached' });

  await page.goto(`${server.baseUrl}/admin/products/product-01`);
  await page.getByRole('heading', { name: 'Редактирование товара', exact: true }).waitFor();
  await page.locator('.admin-photo-item img').first().waitFor();
  const altInput = page.getByLabel('Описание фотографии').first();
  await page.getByLabel('Название товара').fill('Черновик после 401');
  await altInput.fill('Подпись после 401');

  await databaseRows(server, (db) => {
    db.prepare('UPDATE admin_sessions SET created_at = ?, expires_at = ?')
      .run('1999-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z');
  });
  const altResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'PATCH'
      && url.pathname.startsWith('/api/admin/products/product-01/images/');
  });
  await page.locator('.admin-photo-item').first()
    .getByRole('button', { name: 'Сохранить подпись' }).click();
  assert.equal((await altResponsePromise).status(), 401);
  await page.waitForURL((url) => url.pathname === '/admin/login'
    && url.searchParams.get('next') === '/admin/products/product-01');
  const draftKeysAfter401 = await page.evaluate(() => Object.keys(sessionStorage));
  assert.ok(draftKeysAfter401.includes('karkas:admin-draft:product:product-01'));
  assert.ok(draftKeysAfter401.includes('karkas:admin-draft:product-images:product-01'));

  assert.equal((await loginThroughUi(page)).status(), 200);
  await page.waitForURL((url) => url.pathname === '/admin/products/product-01');
  await page.getByRole('heading', { name: 'Редактирование товара', exact: true }).waitFor();
  await page.waitForFunction(
    (expected) => document.querySelector('input[name="product-name"]')?.value === expected,
    'Черновик после 401',
  );
  await page.locator('.admin-photo-item img').first().waitFor();
  assert.equal(await page.getByLabel('Название товара').inputValue(), 'Черновик после 401');
  assert.equal(await page.getByLabel('Описание фотографии').first().inputValue(), 'Подпись после 401');

  let logoutDismissed = '';
  page.once('dialog', async (dialog) => {
    logoutDismissed = dialog.message();
    await dialog.dismiss();
  });
  await page.getByRole('button', { name: 'Выйти' }).click();
  assert.match(logoutDismissed, /несохранённые/);
  assert.equal(new URL(page.url()).pathname, '/admin/products/product-01');
  let logoutAccepted = '';
  page.once('dialog', async (dialog) => {
    logoutAccepted = dialog.message();
    await dialog.accept();
  });
  await page.getByRole('button', { name: 'Выйти' }).click();
  assert.match(logoutAccepted, /несохранённые/);
  await page.waitForURL((url) => url.pathname === '/admin/login');
  assert.deepEqual(
    await page.evaluate(() => Object.keys(sessionStorage)
      .filter((key) => key.startsWith('karkas:admin-draft:'))),
    [],
  );
  await databaseRows(server, (db) => {
    assert.equal(db.prepare('SELECT name FROM products WHERE id = ?').get('product-01').name, originalName);
  });
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: поздний ответ создания товара сохраняет черновик новой формы', { timeout: 90000 }, async (t) => {
  const server = await startServer(t);
  await createBrowserAdmin(server);
  const { page, requests } = await newPage(t);
  await page.addInitScript(() => {
    const readJson = Response.prototype.json;
    Response.prototype.json = function (...args) {
      const body = readJson.apply(this, args);
      if (this.status === 201 && new URL(this.url).pathname === '/api/admin/products') {
        // Check the page after the promise reactions for the creation response have run.
        body.then(() => setTimeout(() => { window.creationResponseRead = true; }, 0));
      }
      return body;
    };
  });
  await page.goto(`${server.baseUrl}/admin/products/new`);
  await page.waitForURL((url) => url.pathname === '/admin/login');
  assert.equal((await loginThroughUi(page)).status(), 200);
  const heading = page.getByRole('heading', { name: 'Новый товар', exact: true });
  const nameInput = page.getByLabel('Название товара');
  await heading.waitFor();
  await nameInput.fill('Первый тестовый товар');
  await page.locator('select[name=product-category]').selectOption('category-built');
  await page.getByLabel('Описание').fill('Описание первого товара.');
  await page.getByLabel('Цена от, ₽').fill('99000');
  await page.getByLabel('Ширина, мм').fill('1800');
  await page.getByLabel('Высота, мм').fill('900');
  await page.getByLabel('Глубина, мм').fill('500');
  await page.getByLabel('ЛДСП', { exact: true }).check();

  const created = Promise.withResolvers();
  const deliverResponse = Promise.withResolvers();
  t.after(() => deliverResponse.resolve());
  await page.route(/\/api\/admin\/products$/, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    created.resolve(response.status());
    await deliverResponse.promise;
    await route.fulfill({ response });
  });

  await page.getByRole('button', { name: 'Создать товар' }).click();
  assert.equal(await created.promise, 201);
  const navigation = page.getByRole('navigation', { name: 'Разделы администрирования' });
  const dialogPromise = page.waitForEvent('dialog');
  const leaveForm = navigation.getByRole('link', { name: 'Категории', exact: true }).click();
  const dialog = await dialogPromise;
  assert.match(dialog.message(), /несохранённые изменения/);
  await dialog.accept();
  await leaveForm;
  await page.getByRole('heading', { name: 'Категории', exact: true }).waitFor();
  await navigation.getByRole('link', { name: 'Товары', exact: true }).click();
  await page.getByRole('link', { name: /Добавить товар/ }).first().click();
  await heading.waitFor();
  assert.equal(await nameInput.inputValue(), '');

  const draftKey = 'karkas:admin-draft:product:new';
  const draftName = 'Второй несохранённый черновик';
  await nameInput.fill(draftName);
  await page.waitForFunction(({ key, name }) => JSON.parse(sessionStorage.getItem(key))?.name === name,
    { key: draftKey, name: draftName });

  deliverResponse.resolve();
  await page.waitForFunction(() => window.creationResponseRead === true);
  assert.equal(new URL(page.url()).pathname, '/admin/products/new');
  assert.equal(await nameInput.inputValue(), draftName);
  assert.equal(await page.evaluate((key) => JSON.parse(sessionStorage.getItem(key))?.name, draftKey), draftName);
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: параллельные команды категорий и фото не рассинхронизируют экран', { timeout: 180000 }, async (t) => {
  const server = await startServer(t);
  await createBrowserAdmin(server);
  const { page, requests } = await newPage(t);

  let releaseInitial;
  const initialGate = new Promise((resolve) => { releaseInitial = resolve; });
  let markInitialStarted;
  const initialStarted = new Promise((resolve) => { markInitialStarted = resolve; });
  let initialGated = false;
  const categoriesPattern = /\/api\/admin\/categories$/;
  const handleInitialList = async (route) => {
    if (!initialGated && route.request().method() === 'GET') {
      initialGated = true;
      markInitialStarted();
      await initialGate;
    }
    await route.continue();
  };
  await page.route(categoriesPattern, handleInitialList);
  t.after(() => releaseInitial());

  await page.goto(`${server.baseUrl}/admin/categories`);
  await page.waitForURL((url) => url.pathname === '/admin/login');
  assert.equal((await loginThroughUi(page)).status(), 200);
  await page.waitForURL((url) => url.pathname === '/admin/categories');
  await page.getByRole('heading', { name: 'Категории', exact: true }).waitFor();
  await initialStarted;
  assert.equal(await page.locator('input[name=category-name]').isDisabled(), true);
  assert.equal(await page.getByRole('button', { name: 'Добавить категорию' }).isDisabled(), true);
  releaseInitial();
  await page.waitForFunction(() => document.querySelectorAll('.admin-category-item').length === 3);
  await page.unroute(categoriesPattern, handleInitialList);

  let releaseCreate;
  const createGate = new Promise((resolve) => { releaseCreate = resolve; });
  let markCreateStarted;
  const createStarted = new Promise((resolve) => { markCreateStarted = resolve; });
  let createGated = false;
  const handleCreate = async (route) => {
    if (!createGated && route.request().method() === 'POST') {
      createGated = true;
      markCreateStarted();
      await createGate;
    }
    await route.continue();
  };
  await page.route(categoriesPattern, handleCreate);
  t.after(() => releaseCreate());

  const createDetails = page.locator('.admin-create-panel details.admin-advanced');
  if (!(await createDetails.evaluate((element) => element.open))) {
    await createDetails.locator('summary').click();
  }
  await page.locator('input[name=category-name]').fill('Параллельные столы');
  await page.locator('input[name=category-slug]').fill('stoly-test');
  const createResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'POST' && url.pathname === '/api/admin/categories';
  });
  await page.getByRole('button', { name: 'Добавить категорию' }).click();
  await createStarted;
  const rowButtons = page.locator('.admin-category-item button');
  const rowButtonCount = await rowButtons.count();
  assert.ok(rowButtonCount > 0);
  for (let index = 0; index < rowButtonCount; index += 1) {
    assert.equal(await rowButtons.nth(index).isDisabled(), true, `Кнопка ${index} должна быть заблокирована`);
  }
  assert.equal(await page.locator('input[name=category-name]').isDisabled(), true);
  releaseCreate();
  assert.equal((await createResponsePromise).status(), 201);
  await page.getByText('Категория добавлена.').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-category-item').length === 4);
  await page.unroute(categoriesPattern, handleCreate);

  if (!(await createDetails.evaluate((element) => element.open))) {
    await createDetails.locator('summary').click();
  }
  await page.locator('input[name=category-name]').fill('Дубль');
  await page.locator('input[name=category-slug]').fill('stoly-test');
  const duplicateResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'POST' && url.pathname === '/api/admin/categories';
  });
  const rereadPromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' && url.pathname === '/api/admin/categories';
  });
  await page.getByRole('button', { name: 'Добавить категорию' }).click();
  assert.equal((await duplicateResponsePromise).status(), 409);
  assert.equal((await rereadPromise).status(), 200);
  const slugMessage = 'Такой адрес страницы уже занят. Укажите другой.';
  await page.locator('#category-slug-error').waitFor();
  assert.equal(await page.locator('#category-slug-error').textContent(), slugMessage);
  assert.equal(await createDetails.evaluate((element) => element.open), true);
  assert.equal(await page.locator('input[name=category-slug]').getAttribute('aria-invalid'), 'true');
  assert.equal(await page.locator('input[name=category-slug]').getAttribute('aria-describedby'), 'category-slug-error');
  await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'category-slug');
  await page.locator('input[name=category-name]').fill('');
  await page.locator('input[name=category-slug]').fill('');

  await page.goto(`${server.baseUrl}/admin/products/product-01`);
  await page.getByRole('heading', { name: 'Редактирование товара', exact: true }).waitFor();
  await page.locator('.admin-photo-item img').first().waitFor();

  let releasePatch;
  const patchGate = new Promise((resolve) => { releasePatch = resolve; });
  let markSnapshotReady;
  const snapshotReady = new Promise((resolve) => { markSnapshotReady = resolve; });
  const productPatchPattern = /\/api\/admin\/products\/product-01$/;
  const handleProductPatch = async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const response = await route.fetch();
    markSnapshotReady();
    await patchGate;
    await route.fulfill({ response });
  };
  await page.route(productPatchPattern, handleProductPatch);
  t.after(() => releasePatch());

  await page.getByLabel('Название товара').fill('Товар во время фото');
  await page.getByRole('button', { name: 'Сохранить товар' }).click();
  await snapshotReady;

  const uploadResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'POST'
      && url.pathname === '/api/admin/products/product-01/images';
  });
  const file = await createImageFile(page, { name: 'parallel.png', type: 'image/png', width: 40, height: 30 });
  await page.getByLabel('Добавить фотографии').setInputFiles([file]);
  const uploadResponse = await uploadResponsePromise;
  assert.equal(uploadResponse.status(), 201);
  const uploaded = await uploadResponse.json();
  await page.locator('.admin-photo-uploading').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelectorAll('.admin-photo-item:not(.admin-photo-uploading)').length === 2);

  releasePatch();
  await page.getByText('Изменения сохранены.').waitFor();
  await page.locator(`.admin-photo-item img[src$="/images/${uploaded.id}/content"]`).waitFor();
  assert.equal(await page.locator('.admin-photo-item:not(.admin-photo-uploading)').count(), 2);
  assert.equal(await page.getByLabel('Название товара').inputValue(), 'Товар во время фото');
  await page.unroute(productPatchPattern, handleProductPatch);
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: фокус заголовков, ошибки полей и клавиатурная навигация админки', { timeout: 150000 }, async (t) => {
  const server = await startServer(t);
  await createBrowserAdmin(server);
  const { page, requests } = await newPage(t);

  await page.goto(`${server.baseUrl}/admin/login`);
  await page.getByRole('heading', { name: 'Вход в панель управления' }).waitFor();
  assert.equal((await loginThroughUi(page)).status(), 200);
  await page.waitForURL((url) => url.pathname === '/admin');
  await page.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.tagName === 'H1'
    && document.activeElement.textContent.includes('Панель управления'));

  const nav = page.getByRole('navigation', { name: 'Разделы администрирования' });
  await nav.getByRole('link', { name: 'Категории', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/admin/categories');
  await page.getByRole('heading', { name: 'Категории', exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.tagName === 'H1'
    && document.activeElement.textContent.includes('Категории'));

  await nav.getByRole('link', { name: 'Товары', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/admin/products');
  await page.getByRole('heading', { name: 'Товары', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-product-card').length === 6);
  await page.locator('.admin-product-card').filter({ hasText: 'Встроенный шкаф в спальню' })
    .getByRole('link', { name: 'Встроенный шкаф в спальню' }).click();
  await page.waitForURL((url) => url.pathname === '/admin/products/product-01');
  await page.getByRole('heading', { name: 'Редактирование товара', exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.tagName === 'H1'
    && document.activeElement.textContent.includes('Редактирование товара'));
  await page.locator('.admin-photo-item img').first().waitFor();
  const nameInput = page.getByLabel('Название товара');
  await nameInput.fill('');
  await page.getByRole('button', { name: 'Сохранить товар' }).click();
  await page.locator('#product-name-error').waitFor();
  assert.equal(await page.locator('#product-name-error').textContent(), 'Введите название товара.');
  assert.equal(await nameInput.getAttribute('aria-invalid'), 'true');
  assert.equal(await nameInput.getAttribute('aria-describedby'), 'product-name-error');
  await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'product-name');

  await nameInput.fill('Встроенный шкаф в спальню');
  const details = page.locator('.admin-product-form details.admin-advanced');
  const summary = details.locator('summary');
  await summary.click();
  const slugInput = page.locator('input[name=product-slug]');
  await slugInput.fill('Bad Slug');
  await summary.click();
  assert.equal(await details.evaluate((element) => element.open), false);
  await page.getByRole('button', { name: 'Сохранить товар' }).click();
  await page.locator('#product-slug-error').waitFor();
  const slugError = 'Адрес страницы: строчные латинские буквы, цифры и дефис, до 120 символов.';
  assert.equal(await page.locator('#product-slug-error').textContent(), slugError);
  assert.equal(await details.evaluate((element) => element.open), true);
  assert.equal(await slugInput.getAttribute('aria-invalid'), 'true');
  assert.equal(await slugInput.getAttribute('aria-describedby'), 'product-slug-error');
  await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'product-slug');

  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`${server.baseUrl}/admin`);
  await page.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-nav-link').length === 4);
  await assertNoHorizontalOverflow(page, 'админка 320 px');
  const navToggle = page.getByRole('button', { name: 'Разделы администрирования' });
  assert.equal(await navToggle.getAttribute('aria-expanded'), 'false');
  await navToggle.focus();
  await page.keyboard.press('Enter');
  const navLinks = page.getByRole('navigation', { name: 'Разделы администрирования' }).getByRole('link');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const activeLink = await page.evaluate(() => ({
    text: document.activeElement?.textContent?.trim(),
    href: document.activeElement?.getAttribute('href'),
  }));
  assert.equal(activeLink.text, 'Заявки');
  assert.match(activeLink.href, /\/admin\/requests$/);
  const lastLinkBox = await navLinks.nth(3).boundingBox();
  assert.ok(lastLinkBox && lastLinkBox.x < 320 && lastLinkBox.x + lastLinkBox.width > 0,
    `Последняя ссылка меню должна пересекать видимую область: ${JSON.stringify(lastLinkBox)}`);
  const navMetrics = await page.locator('.admin-nav').evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
    columns: getComputedStyle(element).gridTemplateColumns.split(' ').length,
  }));
  assert.equal(navMetrics.columns, 1);
  assert.equal(navMetrics.scrollWidth, navMetrics.clientWidth);
  await page.keyboard.press('Escape');
  assert.equal(await navToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await navToggle.evaluate((element) => document.activeElement === element), true);
  await assertNoHorizontalOverflow(page, 'админка 320 px после клавиатуры');
  assertNoExternalRequests(requests, server.baseUrl);
});

test('сервер: поздние ответы не сбрасывают новую сессию и чужую заявку', { timeout: 180000 }, async (t) => {
  const server = await startServer(t);
  await createBrowserAdmin(server);
  const { page, requests } = await newPage(t);

  let releaseStale;
  const staleGate = new Promise((resolve) => { releaseStale = resolve; });
  let markStaleStarted;
  const staleStarted = new Promise((resolve) => { markStaleStarted = resolve; });
  let markStaleFulfilled;
  const staleFulfilled = new Promise((resolve) => { markStaleFulfilled = resolve; });
  let staleRequestCount = 0;
  const categoriesPattern = /\/api\/admin\/categories$/;
  const handleCategories = async (route) => {
    if (route.request().method() === 'GET' && staleRequestCount === 0) {
      staleRequestCount += 1;
      markStaleStarted();
      await staleGate;
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'unauthenticated', message: 'Требуется вход администратора.' },
        }),
      });
      markStaleFulfilled();
      return;
    }
    await route.continue();
  };
  await page.route(categoriesPattern, handleCategories);
  t.after(() => releaseStale());

  await page.goto(`${server.baseUrl}/admin/login`);
  await page.getByRole('heading', { name: 'Вход в панель управления' }).waitFor();
  assert.equal((await loginThroughUi(page)).status(), 200);
  await page.waitForURL((url) => url.pathname === '/admin');
  const nav = page.getByRole('navigation', { name: 'Разделы администрирования' });
  await nav.getByRole('link', { name: 'Категории', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/admin/categories');
  await staleStarted;

  const logoutResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'POST' && url.pathname === '/api/admin/auth/logout';
  });
  await page.getByRole('button', { name: 'Выйти' }).click();
  assert.equal((await logoutResponse).status(), 204);
  await page.waitForURL((url) => url.pathname === '/admin/login'
    && url.searchParams.get('next') === '/admin/categories');
  assert.equal((await loginThroughUi(page)).status(), 200);
  await page.waitForURL((url) => url.pathname === '/admin/categories');
  await page.getByRole('heading', { name: 'Категории', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.admin-category-item').length === 3);

  releaseStale();
  await staleFulfilled;
  await page.waitForTimeout(150);
  assert.equal(new URL(page.url()).pathname, '/admin/categories');
  assert.equal(await page.getByRole('heading', { name: 'Вход в панель управления' }).count(), 0);
  assert.equal(await page.locator('.admin-account').isVisible(), true);
  assert.equal(await page.getByText('Сессия истекла. Войдите снова.').count(), 0);
  await page.unroute(categoriesPattern, handleCategories);

  const createRequest = async (body) => {
    const response = await fetch(`${server.baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const requestA = await createRequest({
    version: 1,
    topic: 'project',
    contact: testContact,
    context: {},
  });
  const requestB = await createRequest({
    version: 1,
    topic: 'measurement',
    contact: testContact,
    context: { product: { id: 'product-01', slug: 'vstroennyy-shkaf-v-spalnyu' } },
  });

  let releaseStatus;
  const statusGate = new Promise((resolve) => { releaseStatus = resolve; });
  let markStatusSnapshot;
  const statusSnapshot = new Promise((resolve) => { markStatusSnapshot = resolve; });
  let markStatusFulfilled;
  const statusFulfilled = new Promise((resolve) => { markStatusFulfilled = resolve; });
  const statusPattern = new RegExp(`/api/admin/requests/${requestA.id}$`);
  const handleStatus = async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const response = await route.fetch();
    markStatusSnapshot();
    await statusGate;
    await route.fulfill({ response });
    markStatusFulfilled();
  };
  await page.route(statusPattern, handleStatus);
  t.after(() => releaseStatus());

  await page.goto(`${server.baseUrl}/admin/requests/${requestA.id}`);
  await page.getByRole('heading', { name: 'Заявка', exact: true }).waitFor();
  await page.getByText('В заявке не выбрано изделие — без изделия.').waitFor();
  await page.locator('select[name=request-status]').selectOption('in_progress');
  await page.getByRole('button', { name: 'Сохранить статус' }).click();
  await statusSnapshot;

  await page.evaluate((id) => {
    window.history.pushState({}, '', `/admin/requests/${id}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, requestB.id);
  await page.waitForURL((url) => url.pathname === `/admin/requests/${requestB.id}`);
  await page.getByRole('heading', { name: 'Встроенный шкаф в спальню', exact: true }).waitFor();
  assert.equal(await page.locator('select[name=request-status]').inputValue(), 'new');

  releaseStatus();
  await statusFulfilled;
  await page.waitForTimeout(150);
  assert.equal(new URL(page.url()).pathname, `/admin/requests/${requestB.id}`);
  assert.equal(await page.locator('select[name=request-status]').inputValue(), 'new');
  assert.equal(await page.locator('.admin-status').first().textContent(), 'Новая');
  assert.equal(await page.getByText('В заявке не выбрано изделие — без изделия.').count(), 0);
  assert.equal(await page.getByText('Статус заявки сохранён.').count(), 0);
  assert.equal(await page.getByRole('heading', { name: 'Встроенный шкаф в спальню', exact: true }).count(), 1);
  await page.unroute(statusPattern, handleStatus);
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
  await assertImagesLoaded(page, '.hero-image, .product-card img');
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
  assert.equal(await page.locator('.product-specification').getAttribute('open'), '');
  await page.locator('.product-specification summary').press('Enter');
  assert.equal(await page.locator('.product-specification').getAttribute('open'), null);
  await page.locator('.product-specification summary').press('Enter');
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

test('статика: смета, сохранение заявки, смена статуса и подтверждённый сброс', { timeout: 60000 }, async (t) => {
  const stat = await startStaticServer(t);
  const { page, requests } = await newPage(t, { favoritesKey: favoritesDemoKey });
  await page.goto(stat.route('/configurator'));
  const scenario = await configureAndCalculate(page, 'hash');
  assert.equal(await page.getByLabel('Тема обращения').inputValue(), 'estimate');
  assertRequestFormSummary(normalize(await page.locator('.request-summary').innerText()), scenario.estimate);
  assert.ok(!(await page.locator('main').innerText()).includes(testContact.id));
  await page.getByRole('button', { name: /Создать демо-заявку/ }).click();
  const success = page.locator('.request-success');
  await success.waitFor();
  await assertRequestConfirmation(page, undefined, true);
  assert.equal(await page.locator('.tool-error').count(), 0);

  await page.goto(stat.route('/admin/requests'));
  await page.reload();
  await page.locator('.admin-request-card').getByText(/Расчёт стоимости/).waitFor();
  await page.locator('.admin-request-card').getByRole('link', { name: 'Открыть' }).click();
  await page.getByRole('button', { name: 'Сохранить статус' }).waitFor();
  assert.match(await page.locator('.admin-page').innerText(), /preview@example\.invalid/);
  assert.match(normalize(await page.locator('.admin-page').innerText()), /Материалы и раскрой/);
  const status = page.locator('select[name=request-status]');
  await status.selectOption('done');
  await page.getByRole('button', { name: 'Сохранить статус' }).click();
  await page.getByText('Статус заявки сохранён.').waitFor();
  const requestUrl = page.url();
  await page.reload();
  await status.waitFor();
  assert.equal(await status.inputValue(), 'done');

  await page.goto(stat.route('/catalog'));
  await waitForCardCount(page, 6);
  await page.getByRole('button', { name: /Избранное —/ }).first().click();
  await page.goto(stat.route('/admin'));
  const reset = page.getByRole('button', { name: 'Сбросить демоданные' });
  await page.locator('.admin-stat dd').last().waitFor();
  assert.deepEqual(await page.locator('.admin-stat dd').allTextContents(), ['3', '6', '6', '0', '1', '0']);
  page.once('dialog', (dialog) => dialog.dismiss());
  await reset.click();
  assert.deepEqual(await page.locator('.admin-stat dd').allTextContents(), ['3', '6', '6', '0', '1', '0']);
  page.once('dialog', (dialog) => dialog.accept());
  await reset.click();
  await page.getByText('Исходный каталог восстановлен. Демо-заявки и избранное очищены.').waitFor();
  await page.reload();
  await page.locator('.admin-stat dd').last().waitFor();
  assert.deepEqual(await page.locator('.admin-stat dd').allTextContents(), ['3', '6', '6', '0', '0', '0']);
  await page.goto(requestUrl);
  await page.getByText('Заявка не найдена.', { exact: true }).first().waitFor();
  const favoriteIds = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), favoritesDemoKey);
  assert.deepEqual(favoriteIds, []);
  await page.waitForLoadState('networkidle');
  assertNoApiRequests(requests, { catalogImages: true });
  assertNoExternalRequests(requests, stat.origin);
});

test('статика: сборки используют независимые адаптеры авторизации и хранения', { timeout: 30000 }, async () => {
  const assetsDirectory = resolve(root, 'dist', 'assets');
  const scripts = (await readdir(assetsDirectory)).filter((name) => name.endsWith('.js'));
  assert.ok(scripts.length > 0, 'В сборке dist должен быть JS-бандл');
  const bundle = (await Promise.all(scripts.map((name) =>
    readFile(resolve(assetsDirectory, name), 'utf8')))).join('\n');
  assert.equal(bundle.includes('/api/admin'), false, 'Серверный auth-адаптер не должен попадать в статический бандл');
  assert.equal(bundle.includes('karkas_admin_session'), false, 'Имя серверной cookie не должно попадать в статический бандл');
  assert.equal(bundle.includes('demo-admin'), true, 'Статический бандл должен использовать демо-адаптер авторизации');
  const serverAssets = resolve(root, 'dist-server', 'assets');
  const serverScripts = (await readdir(serverAssets)).filter((name) => name.endsWith('.js'));
  const serverBundle = (await Promise.all(serverScripts.map((name) =>
    readFile(resolve(serverAssets, name), 'utf8')))).join('\n');
  assert.ok(serverScripts.length > 0, 'В сборке dist-server должен быть JS-бандл');
  assert.doesNotMatch(serverBundle, /indexedDB|BroadcastChannel/);
});

test('статика: открытая демо-админка работает без входа и запросов к API', { timeout: 60000 }, async (t) => {
  const stat = await startStaticServer(t);
  const { page, requests, context } = await newPage(t, { favoritesKey: favoritesDemoKey });
  await page.goto(stat.route());
  await page.getByRole('link', { name: 'Демо-админка', exact: true }).click();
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
  const demoNav = page.getByRole('navigation', { name: 'Разделы администрирования' });
  await demoNav.getByRole('link', { name: 'Заявки', exact: true }).click();
  await page.waitForURL((url) => url.hash === '#/admin/requests');
  await page.getByRole('heading', { name: 'Заявки', exact: true }).waitFor();
  await page.getByText('Заявок пока нет.').waitFor();
  assert.equal(await page.locator('select[name=status]').count(), 1);
  assert.equal(await page.locator('select[name=topic]').count(), 1);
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
  await mobile.goto(stat.route('/admin/requests'));
  await mobile.getByRole('heading', { name: 'Заявки', exact: true }).waitFor();
  await mobile.getByText('Заявок пока нет.').waitFor();
  await assertNoHorizontalOverflow(mobile, 'мобильный список заявок в демо');
  await mobile.waitForLoadState('networkidle');
  assertNoApiRequests(mobileRequests, { catalogImages: true });
  assertNoExternalRequests(mobileRequests, stat.origin);
});

test('статика: редактирование каталога и фото, синхронизация вкладок и сброс', { timeout: 90000 }, async (t) => {
  const stat = await startStaticServer(t);
  const { page, context, requests, pageErrors } = await newPage(t, { favoritesKey: favoritesDemoKey });
  const publicPage = await context.newPage();
  publicPage.setDefaultTimeout(15000);
  publicPage.on('request', (request) => requests.push(request.url()));
  publicPage.on('pageerror', (error) => pageErrors.push(error));
  await publicPage.goto(stat.route('/catalog'));
  await waitForCardCount(publicPage, 6);
  await page.goto(stat.route('/admin/categories'));

  const nav = page.getByRole('navigation', { name: 'Разделы администрирования' });
  await page.getByLabel('Название категории').fill('Столы');
  await page.getByRole('button', { name: 'Добавить категорию' }).click();
  await page.getByText('Категория добавлена.').waitFor();
  const category = page.locator('.admin-category-item').filter({ hasText: 'Столы' });
  await category.getByRole('button', { name: 'Переименовать' }).click();
  const categoryForm = page.locator('.admin-category-edit');
  await categoryForm.getByLabel('Название категории').fill('Столы и стулья');
  await categoryForm.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await page.getByText('Категория сохранена.').waitFor();
  await category.getByRole('button', { name: /Переместить категорию .* выше/ }).click();
  await page.getByText('Порядок категорий сохранён.').waitFor();
  assert.equal(await page.locator('.admin-category-info h2').nth(2).textContent(), 'Столы и стулья');
  await publicPage.getByRole('link', { name: 'Столы и стулья', exact: true }).first().waitFor();

  await nav.getByRole('link', { name: 'Товары', exact: true }).click();
  await page.getByRole('link', { name: 'Добавить товар' }).click();
  await page.getByLabel('Название товара').fill('Демо стол');
  await page.locator('select[name=product-category]').selectOption({ label: 'Столы и стулья' });
  await page.getByLabel('Описание').fill('Стол для проверки статического каталога.');
  await page.getByLabel('Цена от, ₽').fill('99000');
  await page.getByLabel('Ширина, мм').fill('1800');
  await page.getByLabel('Высота, мм').fill('900');
  await page.getByLabel('Глубина, мм').fill('500');
  await page.getByLabel('ЛДСП', { exact: true }).check();
  await page.getByRole('button', { name: 'Создать товар' }).click();
  await page.getByText('Товар создан и сохранён.').waitFor();
  const editUrl = page.url();
  assert.equal(await page.getByLabel('Показывать товар на сайте').isChecked(), false);
  await publicPage.goto(stat.route('/product/demo-stol'));
  await publicPage.getByRole('heading', { name: 'Страница не найдена' }).waitFor();

  const png = await createImageFile(page, { name: 'stol.png', type: 'image/png', width: 320, height: 240 });
  const jpg = await createImageFile(page, { name: 'stol.jpg', type: 'image/jpeg', width: 640, height: 480 });
  await page.getByLabel('Добавить фотографии').setInputFiles([png, jpg]);
  await page.getByText('Загружено фотографий: 2.').waitFor();
  const photos = page.locator('.admin-photo-item');
  assert.equal(await photos.count(), 2);
  assert.match(await photos.last().locator('img').getAttribute('src'), /^blob:/);
  await photos.last().getByLabel('Описание фотографии').fill('Демо обложка');
  await photos.last().getByRole('button', { name: 'Сохранить подпись' }).click();
  await page.getByText('Описание фотографии сохранено.').waitFor();
  await photos.last().getByRole('button', { name: 'Сделать обложкой' }).click();
  await photos.first().getByRole('img', { name: 'Демо обложка' }).waitFor();

  await page.getByLabel('Цена от, ₽').fill('105000');
  await page.getByLabel('Показывать товар на сайте').check();
  await page.getByRole('button', { name: 'Сохранить товар' }).click();
  await page.getByText('Изменения сохранены.').waitFor();
  await publicPage.getByRole('heading', { name: 'Демо стол', exact: true }).waitFor();
  await publicPage.locator('.gallery-main[alt="Демо обложка"]').waitFor();
  await assertImagesLoaded(publicPage, '.gallery-main');

  await page.reload();
  await photos.first().getByRole('img', { name: 'Демо обложка' }).waitFor();
  assert.equal(await page.getByLabel('Цена от, ₽').inputValue(), '105000');
  assert.equal(await photos.count(), 2);
  await assertImagesLoaded(page, '.admin-photo-item img');
  await publicPage.reload();
  await publicPage.locator('.gallery-main[alt="Демо обложка"]').waitFor();
  await assertImagesLoaded(publicPage, '.gallery-main');

  // Отдельный контекст на том же origin начинает с исходного каталога.
  const isolated = await newPage(t, { favoritesKey: favoritesDemoKey });
  await isolated.page.goto(stat.route('/catalog'));
  await waitForCardCount(isolated.page, 6);
  assert.equal(await isolated.page.locator('a[href$="#/catalog/stoly"]').count(), 0);

  await publicPage.goto(stat.route('/contacts?product=demo-stol'));
  await publicPage.getByLabel('Тема обращения').selectOption('measurement');
  await publicPage.getByRole('button', { name: 'Создать демо-заявку' }).click();
  await publicPage.locator('.request-success').waitFor();

  page.once('dialog', (dialog) => dialog.accept());
  await photos.last().getByRole('button', { name: 'Удалить', exact: true }).click();
  await page.getByText('Фотография удалена.').waitFor();
  assert.equal(await photos.count(), 1);
  await page.getByLabel('Показывать товар на сайте').uncheck();
  await page.getByRole('button', { name: 'Сохранить товар' }).click();
  await page.getByText('Изменения сохранены.').waitFor();
  await publicPage.goto(stat.route('/product/demo-stol'));
  await publicPage.getByRole('heading', { name: 'Страница не найдена' }).waitFor();

  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Удалить товар' }).click();
  await page.getByText('Товар «Демо стол» удалён.').waitFor();
  await nav.getByRole('link', { name: 'Заявки', exact: true }).click();
  await page.locator('.admin-request-card').getByRole('link', { name: 'Открыть' }).click();
  await page.getByText('Демо стол', { exact: true }).waitFor();
  await nav.getByRole('link', { name: 'Категории', exact: true }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await category.getByRole('button', { name: 'Удалить', exact: true }).click();
  await page.getByText('Категория удалена.').waitFor();

  // Сброс восстанавливает удалённые исходные фото и очищает загруженные.
  await page.goto(stat.route('/admin/products/product-01'));
  await publicPage.goto(stat.route('/product/vstroennyy-shkaf-v-spalnyu'));
  await publicPage.locator('.gallery-main[src*="project-1"]').waitFor();
  await page.getByLabel('Добавить фотографии').setInputFiles([png]);
  await page.getByText('Фотография загружена.', { exact: true }).waitFor();
  await photos.last().getByRole('button', { name: 'Сделать обложкой' }).click();
  await photos.first().locator('img[src^="blob:"]').waitFor();
  await publicPage.locator('.gallery-main[src^="blob:"]').waitFor();
  page.once('dialog', (dialog) => dialog.accept());
  await photos.last().getByRole('button', { name: 'Удалить', exact: true }).click();
  await page.getByText('Фотография удалена.').waitFor();
  await nav.getByRole('link', { name: 'Обзор', exact: true }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Сбросить демоданные' }).click();
  await publicPage.locator('.gallery-main[src*="project-1"]').waitFor();
  await page.goto(editUrl);
  await page.getByText('Товар не найден.', { exact: true }).first().waitFor();

  await page.waitForLoadState('networkidle');
  assertNoApiRequests(requests, { catalogImages: true });
  assertNoExternalRequests(requests, stat.origin);

  const { page: mobile, requests: mobileRequests } = await newPage(t, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    favoritesKey: favoritesDemoKey,
  });
  await mobile.goto(stat.route('/admin/products'));
  await waitForCardCount(mobile, 6, '.admin-product-card');
  await assertNoHorizontalOverflow(mobile, 'мобильный список товаров админки');
  await mobile.goto(stat.route('/admin/products/product-01'));
  await mobile.getByLabel('Добавить фотографии').waitFor();
  await assertNoHorizontalOverflow(mobile, 'мобильная карточка товара админки');
  assertNoApiRequests(mobileRequests, { catalogImages: true });
  assertNoExternalRequests(mobileRequests, stat.origin);
});

test('статика: сброс отклоняет сохранение из старой вкладки и незавершённую загрузку фото', { timeout: 60000 }, async (t) => {
  const stat = await startStaticServer(t);
  const { page: editor, context, requests, pageErrors } = await newPage(t, { favoritesKey: favoritesDemoKey });
  const resetter = await context.newPage();
  const contact = await context.newPage();
  for (const page of [resetter, contact]) {
    page.setDefaultTimeout(15000);
    page.on('request', (request) => requests.push(request.url()));
    page.on('pageerror', (error) => pageErrors.push(error));
  }

  await editor.goto(stat.route('/admin/products/product-01'));
  const name = editor.getByLabel('Название товара');
  const price = editor.getByLabel('Цена от, ₽');
  const originalName = await name.inputValue();
  const originalPrice = await price.inputValue();
  const initial = await readDemoState(editor);
  await name.fill('Название до сброса');
  const save = editor.getByRole('button', { name: 'Сохранить товар' });
  await save.click();
  await editor.getByText('Изменения сохранены.').waitFor();
  await price.fill('188881');

  await contact.goto(stat.route('/contacts'));
  await contact.getByLabel('Тема обращения').selectOption('project');
  const submitRequest = contact.getByRole('button', { name: 'Создать демо-заявку' });

  const png = await createImageFile(editor, { name: 'before-reset.png' });
  await editor.evaluate(() => {
    const decode = window.createImageBitmap;
    window.createImageBitmap = (blob) => new Promise((resolve) => {
      window.finishDemoImageDecode = () => {
        window.createImageBitmap = decode;
        resolve(decode(blob));
      };
    });
  });
  await editor.getByLabel('Добавить фотографии').setInputFiles(png);
  await editor.waitForFunction(() => typeof window.finishDemoImageDecode === 'function');

  await resetter.goto(stat.route('/admin'));
  resetter.once('dialog', (dialog) => dialog.accept());
  await resetter.getByRole('button', { name: 'Сбросить демоданные' }).click();
  await resetter.getByText('Исходный каталог восстановлен. Демо-заявки и избранное очищены.').waitFor();
  const afterReset = { ...initial, generation: initial.generation + 1 };
  assert.deepEqual(await readDemoState(resetter), afterReset);

  const conflict = 'Демоданные были сброшены. Обновите страницу и повторите действие.';
  await editor.evaluate(() => window.finishDemoImageDecode());
  await editor.locator('.admin-upload-errors').getByText(conflict, { exact: false }).waitFor();
  assert.equal(await editor.getByText('Фотография загружена.', { exact: true }).count(), 0);
  await save.click();
  await editor.getByRole('alert').getByText(conflict, { exact: true }).waitFor();
  assert.equal(await editor.getByText('Изменения сохранены.').count(), 0);
  await submitRequest.click();
  await contact.getByRole('alert').getByText(conflict, { exact: true }).waitFor();
  assert.equal(await contact.locator('.request-success').count(), 0);
  assert.deepEqual(await readDemoState(resetter), afterReset);

  editor.once('dialog', (dialog) => dialog.accept());
  await editor.reload();
  assert.equal(await name.inputValue(), originalName);
  assert.equal(await price.inputValue(), originalPrice, 'Черновик предыдущего поколения восстановился');
  await price.fill('188882');
  await save.click();
  await editor.getByText('Изменения сохранены.').waitFor();
  const saved = await readDemoState(resetter);
  assert.equal(saved.generation, afterReset.generation);
  assert.equal(saved.products[0].name, originalName);
  assert.equal(saved.products[0].priceFrom, 188882);
  assertNoApiRequests(requests, { catalogImages: true });
  assertNoExternalRequests(requests, stat.origin);
});

test('статика: ошибки записи IndexedDB откатывают заявку и сброс без подтверждения успеха', { timeout: 60000 }, async (t) => {
  const stat = await startStaticServer(t);
  const { page, requests } = await newPage(t, { favoritesKey: favoritesDemoKey });
  await page.goto(stat.route('/contacts'));
  await page.getByLabel('Тема обращения').selectOption('project');
  const initial = await readDemoState(page);
  const submit = page.getByRole('button', { name: 'Создать демо-заявку' });

  await failNextDemoWrite(page, 'quota');
  await submit.click();
  await page.getByRole('alert').getByText('В браузере закончилось место для демоданных.', { exact: false }).waitFor();
  assert.equal(await page.locator('.request-success').count(), 0);
  assert.deepEqual(await readDemoState(page), initial);

  await submit.click();
  await page.locator('.request-success').waitFor();
  const beforeReset = await readDemoState(page);
  assert.equal(beforeReset.requests.length, 1);
  await page.goto(stat.route('/catalog'));
  await page.getByRole('button', { name: /Избранное —/ }).first().click();
  await page.goto(stat.route('/admin'));
  const readFavorites = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), favoritesDemoKey);
  const favorites = await readFavorites();
  assert.equal(favorites.length, 1);

  const reset = page.getByRole('button', { name: 'Сбросить демоданные' });
  const success = page.getByText('Исходный каталог восстановлен. Демо-заявки и избранное очищены.');
  await failNextDemoWrite(page, 'duplicate_key');
  page.once('dialog', (dialog) => dialog.accept());
  await reset.click();
  await page.getByRole('alert').getByText('Не удалось открыть или сохранить демоданные.', { exact: false }).waitFor();
  assert.equal(await success.count(), 0);
  assert.deepEqual(await readDemoState(page), beforeReset);
  assert.deepEqual(await readFavorites(), favorites);

  page.once('dialog', (dialog) => dialog.accept());
  await reset.click();
  await success.waitFor();
  assert.deepEqual(await readDemoState(page), { ...initial, generation: beforeReset.generation + 1 });
  await page.waitForFunction((key) => !(JSON.parse(localStorage.getItem(key)) ?? []).length, favoritesDemoKey);
  assertNoApiRequests(requests, { catalogImages: true });
  assertNoExternalRequests(requests, stat.origin);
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
  assert.equal(await page.locator('.contact-page .listing-heading h1 + p').textContent(), mode === 'hash'
    ? 'Это демонстрационная заявка. Вводить личные данные не требуется. Заявка сохранится в вашем браузере и будет доступна в демо-админке.'
    : 'Выберите тему и проверьте данные заявки.');
  assert.equal(await page.getByLabel('Тема обращения').isVisible(), true);
  assert.equal(await page.getByRole('button', { name: favoriteButtonName }).isVisible(), true);
  await assertNoHorizontalOverflow(page, 'мобильная форма заявки');

  if (mode === 'hash') assertNoApiRequests(requests, { catalogImages: true });
  assertNoExternalRequests(requests, new URL(baseUrl).origin);
}

test('статика: мобильная навигация админки показывает ссылку с клавиатурным фокусом', { timeout: 60000 }, async (t) => {
  const stat = await startStaticServer(t);
  const { page } = await newPage(t, { viewport: { width: 320, height: 740 }, isMobile: true });
  await page.goto(stat.route('/admin'));
  const toggle = page.getByRole('button', { name: 'Разделы администрирования' });
  await toggle.focus();
  await page.keyboard.press('Enter');
  const nav = page.getByRole('navigation', { name: 'Разделы администрирования' });
  await nav.getByRole('link', { name: 'Обзор' }).focus();
  for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    assert.equal(await nav.evaluate((element) => {
      const link = element.querySelector('a:focus-visible');
      if (!link) return false;
      const bounds = element.getBoundingClientRect();
      const visible = link.getBoundingClientRect();
      return visible.left >= bounds.left - 1 && visible.right <= bounds.right + 1;
    }), true);
  }
});

test('статика: панель действий не перекрывает клавиатурный фокус в форме товара', { timeout: 60000 }, async (t) => {
  const stat = await startStaticServer(t);
  for (const viewport of [{ width: 320, height: 740 }, { width: 390, height: 664 }, { width: 768, height: 650 }]) {
    await t.test(`${viewport.width} × ${viewport.height}`, async (sizeTest) => {
      const { page } = await newPage(sizeTest, { viewport, isMobile: true });
      await page.goto(stat.route('/admin/products/new'));
      const form = page.locator('.admin-product-form');
      await form.getByRole('button', { name: 'Создать товар' }).waitFor();

      const fields = ['product-name', 'product-category', 'product-description', 'product-price',
        'product-width', 'product-height', 'product-depth', 'product-height'];
      for (const [index, name] of fields.entries()) {
        const key = index === fields.length - 1 ? 'Shift+Tab' : 'Tab';
        const field = form.locator(`[name=${name}]`);
        for (let step = 0; step < 12; step += 1) {
          await page.keyboard.press(key);
          if (await field.evaluate((element) => element === document.activeElement)) break;
        }
        assert.deepEqual(await field.evaluate(async (element) => {
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const field = element.getBoundingClientRect();
          const panel = element.form.querySelector('.admin-save-panel').getBoundingClientRect();
          const header = document.querySelector('.admin-header').getBoundingClientRect();
          return {
            focused: element === document.activeElement && element.matches(':focus-visible'),
            visible: field.top >= header.bottom && field.bottom <= window.innerHeight,
            overlapsPanel: field.bottom > panel.top && field.top < panel.bottom,
          };
        }), { focused: true, visible: true, overlapsPanel: false }, name);
      }
    });
  }
});

async function swipeTouch(page, x, y, endX, endY, cancel = false) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let step = 1; step <= 8; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x + (endX - x) * step / 8, y: y + (endY - y) * step / 8 }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
  } finally {
    await cdp.detach();
  }
}

const acceptanceViewports = [
  { width: 320, height: 740 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

for (const mode of ['server', 'demo']) {
  test(`Главная (${mode}): якоря после загрузки и клавиатурная навигация`, { timeout: 60000 }, async (t) => {
    const server = mode === 'server' ? await startServer(t) : null;
    const stat = server ? null : await startStaticServer(t);
    const route = server ? (path) => `${server.baseUrl}${path}` : stat.route;
    const { page, requests } = await newPage(t, { viewport: { width: 390, height: 844 }, isMobile: true });

    async function checkAnchor(id) {
      await page.waitForFunction((anchor) => {
        const target = document.getElementById(anchor);
        const header = document.querySelector('.site-header').getBoundingClientRect();
        const bounds = target?.getBoundingClientRect();
        return document.activeElement === target && window.scrollY > 0 &&
          bounds.top >= header.bottom && bounds.bottom < innerHeight;
      }, id);
    }

    for (const id of ['process', 'contact']) {
      await page.goto('about:blank');
      await page.goto(id === 'contact' && stat ? `${stat.baseUrl}#contact` : route(`/#${id}`));
      await checkAnchor(id);
      await page.reload();
      await checkAnchor(id);
    }
    if (stat) {
      await page.goto(`${stat.baseUrl}#process`);
      await checkAnchor('process');
    }

    const brand = page.locator('.site-header .brand');
    await brand.press('Enter');
    await page.waitForURL(route('/'));
    await page.waitForFunction(() => window.scrollY === 0 && document.activeElement?.id === 'main-content');
    assert.equal(await brand.evaluate((element) => {
      window.scrollTo(0, 1000);
      element.click();
      return window.scrollY;
    }), 1000);
    await page.waitForFunction(() => window.scrollY === 0);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await brand.evaluate((element) => {
      window.scrollTo(0, 1000);
      element.click();
      return window.scrollY;
    }), 0);

    const menu = page.locator('.site-header .menu-toggle');
    const nav = page.locator('#primary-navigation');
    await menu.press('Enter');
    await nav.getByRole('link', { name: 'Этапы работы' }).press('Enter');
    await checkAnchor('process');
    await menu.press('Enter');
    const catalogLink = nav.getByRole('link', { name: 'Каталог', exact: true });
    await catalogLink.press('Enter');
    await page.getByRole('heading', { name: 'Каталог мебели' }).waitFor();
    assert.equal(await page.locator('#main-content').evaluate((element) => document.activeElement === element), true);
    await menu.press('Enter');
    await catalogLink.press('Enter');
    assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    assert.equal(await menu.evaluate((element) => document.activeElement === element), true);
    if (stat) assertNoApiRequests(requests);
  });

  test(`Публичная часть (${mode}): адаптивная компоновка и итог расчёта`, { timeout: 90000 }, async (t) => {
    const server = mode === 'server' ? await startServer(t) : null;
    const stat = server ? null : await startStaticServer(t);
    const route = server ? (path) => `${server.baseUrl}${path}` : stat.route;
    const { page, requests } = await newPage(t);
    const screenshotDir = process.env.KARKAS_PUBLIC_SCREENSHOTS;
    const capture = async (width, name) => {
      if (!screenshotDir) return;
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(screenshotDir, mode, String(width), `${name}.jpg`),
        animations: 'disabled', quality: 87 });
    };

    for (const viewport of acceptanceViewports) {
      const { width, height } = viewport;
      await page.setViewportSize(viewport);
      await page.goto('about:blank');
      await page.goto(route('/'));
      await page.locator('.hero-image').waitFor();
      await assertImagesLoaded(page, '.hero-image');
      await page.evaluate(() => document.fonts.ready);
      await assertNoHorizontalOverflow(page, `главная, ${width} px`);
      const hero = await page.locator('.hero-scene').boundingBox();
      const header = await page.locator('.site-header').boundingBox();
      assert.equal(await page.evaluate(() => window.scrollY), 0);
      assert.ok(hero.y - header.height >= 12 && hero.y - header.height <= 16);
      const categoryList = await page.locator('.categories').boundingBox();
      const products = await page.locator('.product-section .section-heading').boundingBox();
      const sectionGap = products.y - (categoryList.y + categoryList.height);
      if (width >= 1440) {
        assert.ok(hero.y + hero.height <= height, 'Hero не помещается на первом экране');
        assert.ok(sectionGap >= 64 && sectionGap <= 80, `Отступ при ${width} px: ${sectionGap}`);
      } else {
        assert.ok(sectionGap >= 40 && sectionGap <= 80, `Отступ при ${width} px: ${sectionGap}`);
      }
      await capture(width, '01-home');

      const settings = page.locator('.configurator-settings');
      assert.equal(await settings.getByRole('heading', { name: 'Настройки' }).count(), 1);
      assert.equal(await settings.getByRole('button', { name: 'Сбросить', exact: true }).count(), 1);
      const navigation = page.locator('.calculator-navigation');
      assert.equal(await navigation.locator('nav button').evaluateAll((buttons) =>
        buttons.every((button) => button.scrollWidth <= button.clientWidth)), true);
      const reset = navigation.getByRole('button', { name: 'Сбросить расчёт' });
      const resetBefore = await reset.boundingBox();
      await page.locator('#calculate').evaluate((element) => element.scrollIntoView());
      const calculator = page.locator('.calculator');
      const next = calculator.getByRole('button', { name: 'Далее' });
      const back = calculator.getByRole('button', { name: 'Назад' });
      const currentStep = navigation.locator('[aria-current="step"]');
      const firstStep = await calculator.getByRole('group', { name: 'Тип мебели' }).boundingBox();
      const nextButton = await next.boundingBox();
      assert.ok(Math.abs((firstStep.x + firstStep.width) - (nextButton.x + nextButton.width)) <= 1,
        `Кнопка «Далее» на первом шаге, ${width} px`);
      for (const step of ['Размеры', 'Материалы', 'Итог']) {
        await next.click();
        assert.equal(await currentStep.textContent(), step);
        await assertNoHorizontalOverflow(page, `шаг «${step}», ${width} px`);
      }
      await page.waitForFunction(() => {
        const section = document.getElementById('calculate');
        const headerBottom = document.querySelector('.site-header').getBoundingClientRect().bottom;
        const distance = section.getBoundingClientRect().top - headerBottom;
        return document.activeElement?.textContent === 'Предварительная смета' && Math.abs(distance - 24) <= 1;
      });
      const resetAfter = await reset.boundingBox();
      assert.equal(resetAfter.x, resetBefore.x);
      assert.equal(resetAfter.width, resetBefore.width);
      const estimate = await page.locator('.calculator .estimate-panel').boundingBox();
      const parameters = await page.locator('.calculator-parameters').boundingBox();
      if (width <= 768) assert.ok(estimate.y + estimate.height <= parameters.y);
      else assert.ok(estimate.x + estimate.width <= parameters.x);
      await assertNoHorizontalOverflow(page, `итог калькулятора, ${width} px`);
      await capture(width, '02-estimate');
      for (const step of ['Материалы', 'Размеры', 'Изделие']) {
        await back.click();
        assert.equal(await currentStep.textContent(), step);
      }

      await page.goto(route('/product/shkaf-v-prihozhuyu'));
      await page.locator('.gallery-main').waitFor();
      await assertImagesLoaded(page, '.gallery-main');
      const specifications = page.locator('.product-specification');
      assert.equal(await specifications.evaluate((element) => element.open), width > 768);
      await assertNoHorizontalOverflow(page, `изделие, ${width} px`);
      await capture(width, '03-product');
    }
    if (stat) assertNoApiRequests(requests);
  });

  test(`Галерея изделия (${mode}): одно и несколько фото на ПК и телефоне`, { timeout: 90000 }, async (t) => {
    const server = mode === 'server' ? await startServer(t) : null;
    const stat = server ? null : await startStaticServer(t);
    const route = server ? (path) => `${server.baseUrl}${path}` : stat.route;
    if (server) await createBrowserAdmin(server);
    const productPath = '/product/vstroennyy-shkaf-v-spalnyu';

    for (const isMobile of [false, true]) {
      await t.test(isMobile ? 'телефон' : 'ПК', async (sizeTest) => {
        const { page, requests } = await newPage(sizeTest, {
          viewport: isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
          isMobile,
        });
        const gallery = page.getByRole('group', { name: 'Галерея фотографий' });
        const frame = gallery.locator('.gallery-frame');
        const image = frame.locator('.gallery-main');
        const previous = gallery.getByRole('button', { name: 'Предыдущая фотография' });
        const next = gallery.getByRole('button', { name: 'Следующая фотография' });
        const thumbnails = gallery.getByRole('group', { name: 'Выбор фотографии' }).getByRole('button');
        const assertStable = async (before) => {
          const after = await frame.boundingBox();
          assert.equal(after.width, before.width);
          assert.equal(after.height, before.height);
        };
        const swipe = async (dx, dy, cancel = false) => {
          await frame.scrollIntoViewIfNeeded();
          const box = await frame.boundingBox();
          const x = Math.round(box.x + box.width / 2);
          const y = Math.round(box.y + box.height / 2);
          await swipeTouch(page, x, y, x + dx, y + dy, cancel);
        };

        await page.goto(route('/product/shkaf-v-prihozhuyu'));
        await image.waitFor();
        await assertImagesLoaded(page, '.gallery-main');
        const singleSrc = await image.getAttribute('src');
        assert.equal(await gallery.getByRole('button').count(), 0);
        assert.equal(await frame.evaluate((element) => getComputedStyle(element).touchAction), 'auto');
        await page.keyboard.press('ArrowRight');
        if (isMobile) await swipe(-120, 0);
        assert.equal(await image.getAttribute('src'), singleSrc);
        await assertNoHorizontalOverflow(page, 'одно фото');

        if (!server || !isMobile) {
          const editPath = '/admin/products/product-01';
          await page.goto(route(editPath));
          if (server) {
            await page.waitForURL((url) => url.pathname === '/admin/login');
            assert.equal((await loginThroughUi(page)).status(), 200);
          }
          const files = await Promise.all([
            createImageFile(page, { name: 'gallery-wide.png', width: 640, height: 320 }),
            createImageFile(page, { name: 'gallery-tall.png', width: 280, height: 560 }),
          ]);
          await page.getByLabel('Добавить фотографии').setInputFiles(files);
          await page.getByText('Загружено фотографий: 2.', { exact: true }).waitFor();
        }

        await page.goto(route(productPath));
        await thumbnails.nth(2).waitFor();
        const sources = await thumbnails.locator('img').evaluateAll((images) =>
          images.map((element) => element.getAttribute('src')));
        const initial = await frame.boundingBox();
        const checkActive = async (index) => {
          await page.waitForFunction((src) =>
            document.querySelector('.gallery-main')?.getAttribute('src') === src, sources[index]);
          assert.deepEqual(await thumbnails.evaluateAll((buttons) =>
            buttons.map((button) => button.getAttribute('aria-pressed') === 'true')),
          sources.map((_, current) => current === index));
          assert.match(await gallery.getByRole('status').textContent(), new RegExp(`^Фото ${index + 1} из 3`));
          await assertStable(initial);
        };

        await checkActive(0);
        await (isMobile ? previous.tap() : previous.click());
        await checkActive(2);
        assert.equal(await image.getAttribute('height'), '560');
        assert.equal(await image.evaluate((element) => getComputedStyle(element).animationName), 'gallery-fade-in');
        await (isMobile ? next.tap() : next.click());
        await checkActive(0);
        await thumbnails.nth(1).click();
        await checkActive(1);
        assert.equal(await image.getAttribute('width'), '640');
        await thumbnails.nth(1).press('ArrowRight');
        await checkActive(2);
        assert.equal(await thumbnails.nth(1).evaluate((element) => document.activeElement === element), true);
        await thumbnails.nth(1).press('ArrowLeft');
        await checkActive(1);
        await page.getByRole('link', { name: 'Рассчитать стоимость' }).first().press('ArrowRight');
        await checkActive(1);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await next.click();
        await checkActive(2);
        assert.equal(await image.evaluate((element) => getComputedStyle(element).animationName), 'none');

        if (isMobile) {
          await swipe(-120, 4, true);
          await checkActive(2);
          await swipe(-120, 4);
          await checkActive(0);
          await swipe(120, -4);
          await checkActive(2);
          const beforeScroll = await page.evaluate(() => window.scrollY);
          await swipe(12, -145);
          await page.waitForFunction((before) => window.scrollY > before + 30, beforeScroll);
          await checkActive(2);
        }
        await assertImagesLoaded(page, '.product-gallery img');
        await assertNoHorizontalOverflow(page, 'галерея с несколькими фото');

        if (!server || isMobile) {
          await page.goto(route('/admin/products/product-01'));
          if (server) {
            await page.waitForURL((url) => url.pathname === '/admin/login');
            assert.equal((await loginThroughUi(page)).status(), 200);
          }
          await page.locator('.admin-photo-item').nth(1).getByRole('button', { name: 'Сделать обложкой' }).click();
          await page.getByText('Фотография выбрана обложкой.', { exact: true }).waitFor();
          await page.goto(route(productPath));
          await image.waitFor();
          assert.equal(await image.getAttribute('width'), '640');
          await assertStable(initial);
          await thumbnails.nth(1).click();
          await assertImagesLoaded(page, '.gallery-main');
          const square = await image.evaluate((element) => {
            const { width, height } = element.getBoundingClientRect();
            return {
              ratio: element.naturalWidth / element.naturalHeight,
              fittedWidth: Math.min(width, height * element.naturalWidth / element.naturalHeight) / width,
              fit: getComputedStyle(element).objectFit,
            };
          });
          assert.equal(square.ratio, 1);
          assert.ok(square.fittedWidth >= 0.75, 'Широкая обложка уменьшила квадратное фото');
          assert.equal(square.fit, 'contain');
        }
        if (!server) assertNoApiRequests(requests, { catalogImages: true });
      });
    }
  });
}

async function dragAdminItem(page, rows, from, to, input) {
  const handle = rows.nth(from).locator('.admin-drag-handle');
  await handle.scrollIntoViewIfNeeded();
  await rows.nth(to).scrollIntoViewIfNeeded();
  const source = await handle.boundingBox();
  const target = await rows.nth(to).boundingBox();
  const x = Math.round(source.x + source.width / 2);
  const y = Math.round(source.y + source.height / 2);
  const endX = Math.round(target.x + target.width / 2);
  const endY = Math.round(target.y + Math.min(target.height / 2, 60));
  if (input === 'mouse' || input === 'escape') {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(endX, endY, { steps: 8 });
    if (input === 'escape') {
      await page.locator('[data-sort-state="dragging"]').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('[data-sort-state]').first().waitFor({ state: 'detached' });
    }
    await page.mouse.up();
    return;
  }
  await swipeTouch(page, x, y, endX, endY, input === 'cancel');
}

for (const mode of ['server', 'demo']) {
  test(`UX админки (${mode}): сортировка и адаптивные разделы`, { timeout: 180000 }, async (t) => {
    const server = mode === 'server' ? await startServer(t) : null;
    const stat = server ? null : await startStaticServer(t);
    const route = server ? (path) => `${server.baseUrl}${path}` : stat.route;
    const { page, requests } = await newPage(t, { hasTouch: true });
    const screenshotDir = process.env.KARKAS_ADMIN_SCREENSHOTS;
    const widths = acceptanceViewports.map(({ width }) => width);
    const viewport = (width) => acceptanceViewports.find((size) => size.width === width);
    const capture = async (width, name, fullPage = true) => {
      if (!screenshotDir) return;
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map((image) => {
          image.loading = 'eager';
          return image.decode().catch(() => {});
        }));
      });
      await page.screenshot({
        path: join(screenshotDir, mode, String(width), `${name}.jpg`),
        animations: 'disabled', fullPage, quality: 87,
      });
    };

    if (server) {
      await createBrowserAdmin(server);
      const request = await fetch(`${server.baseUrl}/api/requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: 1, topic: 'project', contact: testContact, context: {} }),
      });
      assert.equal(request.status, 201);
      await page.goto(route('/admin/login'));
      await page.getByLabel('Пароль', { exact: true }).waitFor();
      for (const width of widths) {
        await page.setViewportSize(viewport(width));
        await assertNoHorizontalOverflow(page, `вход, ${width} px`);
        await capture(width, '00-login');
      }
      assert.equal((await loginThroughUi(page)).status(), 200);
      await page.getByRole('heading', { name: 'Панель управления', exact: true }).waitFor();
    } else {
      await page.goto(route('/contacts'));
      await page.getByLabel('Тема обращения').selectOption('project');
      await page.getByRole('button', { name: 'Создать демо-заявку' }).click();
      await page.locator('.request-success').waitFor();
    }

    const categoriesPath = '/admin/categories';
    const productPath = '/admin/products/product-01';
    const categories = page.locator('.admin-category-item');
    const photos = page.locator('.admin-photo-item[data-sort-id]');
    const idsOf = (items) => items.evaluateAll((elements) => elements.map((element) => element.dataset.sortId));

    async function checkSorting({ path, rows, success, earlier, cover, count, apiPath }) {
      await page.setViewportSize(viewport(1440));
      await page.goto(route(path));
      if (cover) {
        await rows.first().waitFor();
        const files = ['project-2.webp', 'project-3.webp'].map((name) => join(root, 'assets', name));
        await page.getByLabel('Добавить фотографии').setInputFiles(files);
        await page.getByText('Загружено фотографий: 2.', { exact: true }).waitFor();
      }
      await rows.nth(count - 1).waitFor();
      const [first, second, third] = await idsOf(rows);
      const verify = async (order) => {
        assert.deepEqual(await idsOf(rows), order);
        if (cover) {
          assert.equal(await rows.first().locator('.admin-cover-badge').textContent(), 'Обложка');
          assert.equal(await rows.first().evaluate((element) => element.classList.contains('admin-photo-cover')), true);
          assert.equal(await page.locator('.admin-cover-badge').count(), 1);
        }
      };
      const requestCount = requests.filter((url) => new URL(url).pathname.endsWith('/order')).length;
      const demoBeforeDrag = server ? null : await readDemoState(page);
      await dragAdminItem(page, rows, 2, 0, 'escape');
      assert.equal(requests.filter((url) => new URL(url).pathname.endsWith('/order')).length, requestCount);
      if (!server) assert.deepEqual(await readDemoState(page), demoBeforeDrag);
      await verify([first, second, third]);
      await page.reload();
      await rows.nth(count - 1).waitFor();
      await verify([first, second, third]);

      await dragAdminItem(page, rows, 2, 0, 'mouse');
      const orderStatus = page.getByRole('status').filter({ hasText: success });
      await orderStatus.waitFor();
      assert.equal(await orderStatus.evaluate((element) => getComputedStyle(element).clipPath), 'inset(50%)');
      await verify([third, first, second]);
      await page.reload();
      await rows.nth(count - 1).waitFor();
      await verify([third, first, second]);

      await page.setViewportSize(viewport(390));
      await dragAdminItem(page, rows, 0, 1, 'cancel');
      await verify([third, first, second]);
      await dragAdminItem(page, rows, 0, 1, 'touch');
      await page.getByText(success, { exact: true }).waitFor();
      await verify([first, third, second]);
      await page.reload();
      await rows.nth(count - 1).waitFor();
      await verify([first, third, second]);

      const moveButton = rows.nth(1).getByRole('button', { name: earlier });
      await moveButton.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(([selector, id]) => document.querySelector(selector)?.dataset.sortId === id,
        [cover ? '.admin-photo-item' : '.admin-category-item', third]);
      await verify([third, first, second]);
      await page.waitForFunction((id) => {
        const active = document.activeElement;
        return active?.matches('button[data-order-control]:enabled:not([aria-disabled="true"]):focus-visible') &&
          active.closest('[data-sort-id]')?.dataset.sortId === id;
      }, third);

      if (server) {
        await page.route(apiPath, (request) => request.fulfill({
          status: 500, json: { error: { code: 'internal_error' } },
        }), { times: 1 });
      } else {
        await failNextDemoWrite(page, 'abort');
      }
      await dragAdminItem(page, rows, 0, 1, 'touch');
      await page.getByRole('alert').filter({
        hasText: server ? 'Не удалось выполнить действие.' : 'Не удалось открыть или сохранить демоданные.',
      }).waitFor();
      await verify([third, first, second]);
      await page.reload();
      await rows.nth(count - 1).waitFor();
      await verify([third, first, second]);
    }

    await checkSorting({
      path: categoriesPath, rows: categories, count: 3, earlier: /Переместить категорию .* выше/,
      success: 'Порядок категорий сохранён.', apiPath: '**/api/admin/categories/order',
    });
    await checkSorting({
      path: productPath, rows: photos, count: 3, earlier: 'Влево', cover: true,
      success: 'Порядок фотографий сохранён.', apiPath: '**/api/admin/products/product-01/images/order',
    });

    const pages = [
      ['/admin', '.admin-stat', '01-overview'],
      ['/admin/products', '.admin-product-card', '02-products'],
      ['/admin/products/new', '.admin-product-form', '03-product-new'],
      [productPath, '.admin-photo-item img', '04-product-edit'],
      [categoriesPath, '.admin-category-item', '05-categories'],
      ['/admin/requests', '.admin-request-card', '06-requests'],
    ];
    for (const width of widths) {
      await page.setViewportSize(viewport(width));
      let shellPosition;
      for (const [path, ready, name] of pages) {
        await page.goto(route(path));
        await page.locator(ready).first().waitFor();
        await assertNoHorizontalOverflow(page, `${mode} ${name}, ${width} px`);
        const main = await page.locator('#admin-content').boundingBox();
        const currentPosition = [main.x, main.width];
        shellPosition ??= currentPosition;
        assert.deepEqual(currentPosition, shellPosition, `Смещение страницы ${name}, ${width} px`);
        await capture(width, name);

        if (path === productPath) {
          const sideNav = page.locator('.admin-nav');
          const sidebarBefore = width >= 1440 ? await sideNav.boundingBox() : null;
          await assertImagesLoaded(page, '.admin-photo-item img');
          const savePanel = page.locator('.admin-save-panel');
          const panelBox = await savePanel.boundingBox();
          const save = await savePanel.getByRole('button', { name: 'Сохранить товар' }).boundingBox();
          const cancel = await savePanel.getByRole('link', { name: 'Отмена' }).boundingBox();
          const remove = await savePanel.getByRole('button', { name: 'Удалить товар' }).boundingBox();
          assert.equal(save.y, cancel.y);
          assert.equal(cancel.y, remove.y);
          assert.ok(remove.x + remove.width <= panelBox.x + panelBox.width);
          assert.ok(panelBox.x + panelBox.width <= main.x + main.width);
          const gallery = page.locator('.admin-photo-grid');
          const sizes = await gallery.locator('img').evaluateAll((images) =>
            images.map((image) => [image.clientWidth, image.clientHeight]));
          assert.ok(sizes.every(([w, h]) => Math.abs(w / h - 4 / 3) < 0.04));
          assert.ok(sizes.every(([w, h]) => Math.abs(w - sizes[0][0]) <= 1 && Math.abs(h - sizes[0][1]) <= 1));
          await gallery.evaluate((element) => element.scrollIntoView({ block: 'center' }));
          assert.equal(Math.round((await page.locator('.admin-header').boundingBox()).y), 0);
          if (sidebarBefore) assert.equal((await sideNav.boundingBox()).y, sidebarBefore.y);
          await capture(width, '04b-photos', false);
        }
      }
      await page.locator('.admin-request-card').first().getByRole('link', { name: 'Открыть' }).click();
      const status = page.locator('select[name=request-status]');
      await status.waitFor();
      const statusBox = await status.boundingBox();
      const buttonBox = await page.getByRole('button', { name: 'Сохранить статус' }).boundingBox();
      assert.equal(Math.round(statusBox.width), Math.round(buttonBox.width));
      assert.equal(statusBox.height, buttonBox.height);
      await assertNoHorizontalOverflow(page, `карточка заявки, ${width} px`);
      await capture(width, '07-request-detail');

      if (width <= 768) {
        const toggle = page.getByRole('button', { name: 'Разделы администрирования' });
        await toggle.click();
        const navigation = page.getByRole('navigation', { name: 'Разделы администрирования' });
        await capture(width, '08-navigation', false);
        await navigation.getByRole('link', { name: 'Обзор' }).press('Enter');
        const overview = page.getByRole('heading', { name: 'Панель управления', exact: true });
        await overview.waitFor();
        assert.ok(await overview.evaluate((element) => document.activeElement === element));
        await toggle.press('Enter');
        await navigation.getByRole('link', { name: 'Обзор' }).press('Enter');
        assert.ok(await toggle.evaluate((element) => document.activeElement === element));
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      }
    }
    if (!server) assertNoApiRequests(requests, { catalogImages: true });
  });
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
