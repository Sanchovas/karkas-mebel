import { randomUUID } from 'node:crypto';
import { productSnapshot } from '../../src/data/catalog-contract.js';
import { notFound } from '../errors.js';
import { validateRequest } from '../validation/requests.js';

export function requestService(requests, catalog) {
  return {
    create(body) {
      const request = validateRequest(body);
      if (request.product) {
        const product = catalog.findById(request.product.id);
        if (!product || product.slug !== request.product.slug) throw notFound();
        request.product = productSnapshot(product);
      }
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      requests.insert({ ...request, id, createdAt });
      return { id, createdAt, mode: 'server' };
    },
  };
}
