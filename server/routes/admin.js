import express from 'express';
import { HttpError, notFound } from '../errors.js';
import { cookieValue } from '../security/cookies.js';
import { adminCookieName } from '../services/auth.js';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

export function adminRouter(auth, { cookieSecure, appOrigin }) {
  const router = express.Router();
  const jsonBody = express.json({ limit: '8kb', inflate: false });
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
    res.json({ mode: 'server', sections: [] });
  });

  router.use((_req, _res, next) => next(notFound()));
  return router;
}
