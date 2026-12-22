import { join } from 'node:path';
import express from 'express';
import { assetDirectory, defaultPort, frontendDirectory } from './config.js';
import { adminRepository } from './db/admins.js';
import { catalogRepository } from './db/catalog.js';
import { requestRepository } from './db/requests.js';
import { errorResponse, notFound } from './errors.js';
import { adminRouter } from './routes/admin.js';
import { apiRouter } from './routes/api.js';
import { catalogService } from './services/catalog.js';
import { createAuthService } from './services/auth.js';
import { requestService } from './services/requests.js';

export function createApp(db, { frontend = frontendDirectory, auth = {} } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });
  const defaultAppOrigin = `http://127.0.0.1:${defaultPort}`;
  const { cookieSecure = true, appOrigin = defaultAppOrigin, ...authOptions } = auth;
  const authService = createAuthService({ repository: adminRepository(db), ...authOptions });
  const catalog = catalogRepository(db);
  app.use('/api/admin', adminRouter(authService, { cookieSecure, appOrigin }));
  app.use('/api', apiRouter(catalogService(catalog), requestService(requestRepository(db), catalog)));
  app.use('/catalog-images', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.get(/^\/catalog-images\/([a-z0-9-]+\.webp)$/, (req, res, next) => {
    const fileKey = req.params[0];
    if (!catalog.hasVisibleImage(fileKey)) return next(notFound());
    res.sendFile(fileKey, { root: assetDirectory, cacheControl: false }, (error) => {
      if (!error) return;
      if (error.code === 'ENOENT' || error.status === 404) return next(notFound());
      next(error);
    });
  });
  app.use('/catalog-images', (_req, _res, next) => next(notFound()));
  if (frontend) {
    app.use(express.static(frontend, { index: false }));
    app.get('/{*path}', (req, res, next) => {
      if (!req.accepts('html') || req.path.startsWith('/assets/') || /\.[^/]+$/.test(req.path)) return next(notFound());
      res.sendFile(join(frontend, 'index.html'));
    });
  }
  app.use((_req, _res, next) => next(notFound()));
  app.use(errorResponse);
  return app;
}
