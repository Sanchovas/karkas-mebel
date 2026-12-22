import express from 'express';
import { HttpError, notFound } from '../errors.js';
import { catalogQuery, isSlug } from '../validation/catalog.js';

function requestLimit() {
  const attempts = new Map();
  const duration = 60_000;
  let resetAt = 0;
  return (req, res, next) => {
    const now = Date.now();
    if (now >= resetAt) {
      attempts.clear();
      resetAt = now + duration;
    }
    const count = attempts.get(req.ip) ?? 0;
    if (count >= 5) {
      res.set('Retry-After', String(Math.ceil((resetAt - now) / 1000)));
      return next(new HttpError(429, 'rate_limited', 'Слишком много попыток. Повторите через минуту.'));
    }
    attempts.set(req.ip, count + 1);
    next();
  };
}

export function apiRouter(catalog, requests) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.param('slug', (_req, _res, next, slug) => next(isSlug(slug) ? undefined : notFound()));
  router.get('/categories', (_req, res) => res.json(catalog.listCategories()));
  router.get('/products', (req, res) => res.json(catalog.listProducts(catalogQuery(req.query))));
  router.get('/products/:slug', (req, res) => res.json(catalog.getProduct(req.params.slug)));
  router.get('/products/:slug/related', (req, res) => res.json(catalog.listRelated(req.params.slug)));
  router.post('/requests', requestLimit(), (req, _res, next) => {
    next(req.is('application/json') ? undefined : new HttpError(415, 'unsupported_media_type', 'Отправьте заявку в формате JSON.'));
  }, express.json({ limit: '8kb', inflate: false }), (req, res) => {
    res.status(201).json(requests.create(req.body));
  });
  router.use((_req, _res, next) => next(notFound()));
  return router;
}
