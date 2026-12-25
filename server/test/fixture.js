import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../app.js';
import { openDatabase } from '../db/database.js';

export async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stop: () => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}

export async function fixture(t, options = { frontend: null }) {
  const directory = await mkdtemp(join(tmpdir(), 'karkas-test-'));
  const path = join(directory, 'test.sqlite');
  const appOptions = {
    ...options,
    uploadDirectory: options.uploadDirectory ?? join(directory, 'uploads'),
  };
  let running;

  async function stop() {
    if (!running) return;
    await running.stop();
    running.db.close();
    running = null;
  }

  async function start() {
    const db = openDatabase(path);
    try {
      const app = createApp(db, appOptions);
      const { url, stop } = await listen(app);
      running = { db, url, stop, app };
    } catch (error) {
      db.close();
      throw error;
    }
    return running;
  }

  t.after(async () => {
    await stop();
    await rm(directory, { recursive: true, force: true });
  });
  await start();
  return {
    path,
    get db() { return running.db; },
    get url() { return running.url; },
    get app() { return running.app; },
    start,
    stop,
  };
}
