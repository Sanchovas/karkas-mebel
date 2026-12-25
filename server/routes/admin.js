import express from 'express';
import { HttpError, notFound } from '../errors.js';
import { cookieValue } from '../security/cookies.js';
import { adminCookieName } from '../services/auth.js';
import { isSafeImageKey } from '../services/image-store.js';
import { validateRequestListQuery } from '../validation/admin.js';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

function asyncHandler(work) {
  return async (req, res, next) => {
    try {
      await work(req, res);
    } catch (error) {
      next(error);
    }
  };
}

export function adminRouter(auth, {
  cookieSecure, appOrigin, catalog, requests, imageStore, imageUploadGate,
}) {
  const router = express.Router();
  const jsonBody = express.json({ limit: '8kb', inflate: false });
  const adminJsonBody = express.json({ limit: '64kb', inflate: false });
  const webpBody = express.raw({
    type: 'image/webp',
    limit: imageStore.limits.maxBytes,
    inflate: false,
  });
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: cookieSecure, path: '/' };

  const readSessionToken = (req) => {
    const value = cookieValue(req, adminCookieName);
    return typeof value === 'string' ? value : null;
  };

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const requireOrigin = (req, _res, next) => {
    if (safeMethods.has(req.method)) return next();
    if (req.get('Origin') !== appOrigin) {
      return next(new HttpError(403, 'forbidden', 'Источник запроса не разрешён.'));
    }
    next();
  };

  const requireJson = (req, _res, next) => next(req.is('application/json')
    ? undefined
    : new HttpError(415, 'unsupported_media_type', 'Отправьте данные в формате JSON.'));

  const requireAdmin = (req, res, next) => {
    const token = readSessionToken(req);
    const session = token ? auth.getSession(token) : null;
    if (!session) {
      if (token) res.clearCookie(adminCookieName, cookieOptions);
      return next(new HttpError(401, 'unauthenticated', 'Требуется вход администратора.'));
    }
    req.adminSession = session;
    req.adminSessionToken = token;
    next();
  };

  const requireCsrf = (req, _res, next) => {
    if (safeMethods.has(req.method)) return next();
    if (!auth.csrfMatches(req.adminSession, req.get('X-CSRF-Token'))) {
      return next(new HttpError(403, 'invalid_csrf', 'Обновите страницу и повторите действие.'));
    }
    next();
  };

  const requireImageType = (req, _res, next) => {
    const contentType = req.get('Content-Type');
    if (typeof contentType !== 'string' || contentType.trim().toLowerCase() !== 'image/webp') {
      return next(new HttpError(415, 'unsupported_media_type', 'Отправьте изображение в формате WebP.'));
    }
    next();
  };

  const requireUploadSlot = (req, res, next) => {
    try {
      catalog.assertCanUploadImage(req.params.id);
    } catch (error) {
      return next(error);
    }
    imageUploadGate.acquire().then((release) => {
      if (res.destroyed || req.destroyed) {
        release();
        return;
      }
      function stopWatchingResponse() {
        res.off('finish', releaseBeforeProcessing);
        res.off('close', releaseBeforeProcessing);
      }
      function releaseBeforeProcessing() {
        stopWatchingResponse();
        release();
      }
      res.once('finish', releaseBeforeProcessing);
      res.once('close', releaseBeforeProcessing);
      req.takeImageUploadRelease = () => {
        stopWatchingResponse();
        return release;
      };
      next();
    }, next);
  };

  const mutation = [requireAdmin, requireOrigin, requireCsrf];
  const jsonMutation = [...mutation, requireJson, adminJsonBody];
  const imageMutation = [
    ...mutation,
    requireImageType,
    requireUploadSlot,
    webpBody,
  ];

  router.post('/auth/login', requireOrigin, requireJson, jsonBody, async (req, res, next) => {
    try {
      const existingToken = readSessionToken(req);
      const result = await auth.login({ body: req.body, ip: req.ip, existingToken });
      res.cookie(adminCookieName, result.sessionToken, { ...cookieOptions, maxAge: auth.sessionTtlMs });
      res.json({ admin: result.admin, csrfToken: result.csrfToken });
    } catch (error) {
      next(error);
    }
  });

  router.get('/auth/session', requireAdmin, (req, res) => {
    res.json({ admin: req.adminSession.admin, csrfToken: req.adminSession.csrfToken });
  });

  router.post('/auth/logout', requireAdmin, requireOrigin, requireCsrf, (req, res) => {
    auth.logout(req.adminSessionToken);
    res.clearCookie(adminCookieName, cookieOptions);
    res.status(204).end();
  });

  router.get('/overview', requireAdmin, (_req, res) => {
    res.json(catalog.overview());
  });

  router.get('/categories', requireAdmin, (_req, res) => {
    res.json(catalog.listCategories());
  });

  router.post('/categories', ...jsonMutation, (req, res) => {
    res.status(201).json(catalog.createCategory(req.body));
  });

  router.put('/categories/order', ...jsonMutation, (req, res) => {
    res.json(catalog.reorderCategories(req.body));
  });

  router.patch('/categories/:id', ...jsonMutation, (req, res) => {
    res.json(catalog.updateCategory(req.params.id, req.body));
  });

  router.delete('/categories/:id', ...mutation, (req, res) => {
    catalog.deleteCategory(req.params.id);
    res.status(204).end();
  });

  router.get('/products', requireAdmin, (_req, res) => {
    res.json(catalog.listProducts());
  });

  router.post('/products', ...jsonMutation, (req, res) => {
    res.status(201).json(catalog.createProduct(req.body));
  });

  router.get('/products/:id', requireAdmin, (req, res) => {
    res.json(catalog.getProduct(req.params.id));
  });

  router.patch('/products/:id', ...jsonMutation, (req, res) => {
    res.json(catalog.updateProduct(req.params.id, req.body));
  });

  router.delete('/products/:id', ...mutation, asyncHandler(async (req, res) => {
    await catalog.deleteProduct(req.params.id);
    res.status(204).end();
  }));

  router.put('/products/:id/images/order', ...jsonMutation, (req, res) => {
    res.json(catalog.reorderImages(req.params.id, req.body));
  });

  router.post('/products/:id/images', ...imageMutation, asyncHandler(async (req, res) => {
    if (res.destroyed) return;
    const release = req.takeImageUploadRelease();
    try {
      const image = await catalog.uploadImage(req.params.id, req.body);
      if (!res.destroyed) res.status(201).json(image);
    } finally {
      release();
    }
  }));

  router.patch('/products/:id/images/:imageId', ...jsonMutation, (req, res) => {
    res.json(catalog.updateImageAlt(req.params.id, req.params.imageId, req.body));
  });

  router.delete('/products/:id/images/:imageId', ...mutation, asyncHandler(async (req, res) => {
    await catalog.deleteImage(req.params.id, req.params.imageId);
    res.status(204).end();
  }));

  router.get('/products/:productId/images/:imageId/content', requireAdmin, (req, res, next) => {
    const fileKey = catalog.getImageFileKey(req.params.productId, req.params.imageId);
    if (!isSafeImageKey(fileKey)) return next(notFound());
    res.type('image/webp');
    res.sendFile(fileKey, { root: imageStore.rootFor(fileKey), cacheControl: false }, (error) => {
      if (!error) return;
      if (res.headersSent) return next(error);
      if (error.code === 'ENOENT' || error.status === 404) return next(notFound());
      next(error);
    });
  });

  router.get('/requests', requireAdmin, (req, res) => {
    const queryStart = req.originalUrl.indexOf('?');
    const search = queryStart === -1 ? '' : req.originalUrl.slice(queryStart + 1);
    res.json(requests.list(validateRequestListQuery(search)));
  });

  router.get('/requests/:id', requireAdmin, (req, res) => {
    res.json(requests.get(req.params.id));
  });

  router.patch('/requests/:id', ...jsonMutation, (req, res) => {
    res.json(requests.updateStatus(req.params.id, req.body));
  });

  router.use((_req, _res, next) => next(notFound()));
  return router;
}
