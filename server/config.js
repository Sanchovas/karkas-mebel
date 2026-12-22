import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

export const defaultPort = 3000;
export const assetDirectory = resolve(root, 'assets');
export const frontendDirectory = resolve(root, 'dist-server');

export function readConfig(env = process.env) {
  const port = Number(env.PORT ?? defaultPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer from 1 to 65535.');
  }
  return {
    port,
    host: env.HOST || '127.0.0.1',
    databasePath: resolve(root, env.DATABASE_PATH || 'var/karkas.sqlite'),
  };
}
