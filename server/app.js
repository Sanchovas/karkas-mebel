import { join } from 'node:path';
import express from 'express';
import {
  assetDirectory as defaultAssetDirectory,
  defaultPort,
  frontendDirectory,
} from './config.js';
import { adminCatalogRepository } from './db/admin-catalog.js';
import { adminRequestRepository } from './db/admin-requests.js';
import { adminRepository } from './db/admins.js';
import { catalogRepository } from './db/catalog.js';
import { requestRepository } from './db/requests.js';
import { errorResponse, notFound } from './errors.js';
import { adminRouter } from './routes/admin.js';
import { apiRouter } from './routes/api.js';
import { adminCatalogService } from './services/admin-catalog.js';
import { adminRequestService } from './services/admin-requests.js';
import { catalogService } from './services/catalog.js';
import { createAuthService } from './services/auth.js';
import { createImageProcessor } from './services/image-processor.js';
import { createImageStore } from './services/image-store.js';
import { createImageUploadGate } from './services/image-upload-gate.js';
import { requestService } from './services/requests.js';

export function createApp(db, {
  frontend = frontendDirectory,
  auth = {},
  assetDirectory = defaultAssetDirectory,
  uploadDirectory = join(assetDirectory, 'uploads'),
  imageLimits = {},
} = {}) {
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
  const images = createImageStore({
    assetDirectory,
    uploadDirectory,
    limits: imageLimits,
  });
  const imageProcessor = createImageProcessor(images.limits);
  const imageUploadGate = createImageUploadGate({
    getUsageBytes: () => images.usageBytes(),
    limits: images.limits,
  });
  const adminCatalogRepositoryInstance = adminCatalogRepository(db);
  const imageReconciliation = images.reconcile({
    referencedKeys: adminCatalogRepositoryInstance.referencedImageFileKeys(),
  });
  app.locals.imageReconciliation = imageReconciliation;
  const adminRequests = adminRequestService(adminRequestRepository(db));
  const adminCatalog = adminCatalogService(adminCatalogRepositoryInstance, {
    images,
    imageProcessor,
    requests: adminRequests,
  });
  app.use('/api/admin', adminRouter(authService, {
    cookieSecure,
    appOrigin,
    catalog: adminCatalog,
    requests: adminRequests,
    imageStore: images,
    imageUploadGate,
  }));
  app.use('/api', apiRouter(catalogService(catalog), requestService(requestRepository(db), catalog)));
  app.use('/catalog-images', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.get(/^\/catalog-images\/([a-z0-9-]+\.webp)$/, (req, res, next) => {
    const fileKey = req.params[0];
    if (!catalog.hasVisibleImage(fileKey)) return next(notFound());
    const root = images.rootFor(fileKey);
    res.sendFile(fileKey, { root, cacheControl: false }, (error) => {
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
