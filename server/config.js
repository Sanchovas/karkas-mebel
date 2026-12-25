import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

export const defaultPort = 3000;
export const assetDirectory = resolve(root, 'assets');
export const uploadDirectory = resolve(assetDirectory, 'uploads');
export const frontendDirectory = resolve(root, 'dist-server');

function isLoopbackHost(host) {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
}

function parseAdminCookieSecure(value) {
  if (value === undefined || value === '') return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error('ADMIN_COOKIE_SECURE must be "true" or "false".');
}

function parseAppOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('APP_ORIGIN must be an absolute http(s) URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value.replace(/\/$/, '') ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('APP_ORIGIN must contain only the scheme, host and optional port.');
  }
  return url.origin;
}

export function resolveDatabasePath(env = process.env) {
  return resolve(root, env.DATABASE_PATH || 'var/karkas.sqlite');
}

export function resolveUploadDirectory(env = process.env) {
  return env.UPLOAD_DIRECTORY ? resolve(root, env.UPLOAD_DIRECTORY) : uploadDirectory;
}

export function readConfig(env = process.env) {
  const port = Number(env.PORT ?? defaultPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer from 1 to 65535.');
  }
  const host = env.HOST || '127.0.0.1';
  const local = isLoopbackHost(host);
  const production = env.NODE_ENV === 'production';
  const explicitCookieSecure = parseAdminCookieSecure(env.ADMIN_COOKIE_SECURE);
  if (explicitCookieSecure === false && (!local || production)) {
    throw new Error('ADMIN_COOKIE_SECURE=false is allowed only for local development on a loopback host.');
  }
  const cookieSecure = explicitCookieSecure ?? !(local && !production);
  const appOrigin = env.APP_ORIGIN
    ? parseAppOrigin(env.APP_ORIGIN)
    : local
      ? `http://${host === '::1' ? '[::1]' : host}:${port}`
      : (() => { throw new Error('APP_ORIGIN is required when HOST is not a loopback address.'); })();
  return {
    port,
    host,
    databasePath: resolveDatabasePath(env),
    uploadDirectory: resolveUploadDirectory(env),
    cookieSecure,
    appOrigin,
  };
}
