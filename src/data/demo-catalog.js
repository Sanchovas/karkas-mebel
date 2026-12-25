import { queryCatalog } from '../domain/catalog.js';
import { calculateEstimate, isConfiguration } from '../domain/estimate.js';
import { productSnapshot } from './catalog-contract.js';
import { demoProduct } from './demo-images.js';
import { demoId, getDemoGeneration, readDemo, subscribeDemo, writeDemo } from './demo-store.js';
import { requestTopics, testContact } from './requests.js';

/** @type {import('./catalog-contract.js').CatalogReader} */
export const catalog = {
  getDemoGeneration,
  subscribe(listener) {
    return subscribeDemo((change) => {
      if (change === 'catalog' || change === 'reset') listener();
    });
  },
  listCategories() {
    return readDemo(({ categories }) => categories);
  },
  listProducts(params = new URLSearchParams()) {
    return readDemo(({ products, categories }) =>
      queryCatalog(products.filter(({ visible }) => visible), categories, params).map(demoProduct));
  },
  getProduct(slug) {
    return readDemo(({ products }) => {
      const product = products.find((item) => item.visible && item.slug === slug);
      return product ? demoProduct(product) : null;
    });
  },
  listRelated(slug) {
    return readDemo(({ products }) => {
      const product = products.find((item) => item.visible && item.slug === slug);
      return product ? products.filter(({ id, categoryId, visible }) =>
        visible && id !== product.id && categoryId === product.categoryId).slice(0, 3).map(demoProduct) : [];
    });
  },
};

/** @type {import('./requests.js').RequestWriter} */
export const requests = {
  async create(request, { generation } = {}) {
    if (request?.version !== 1 || typeof request.topic !== 'string' ||
        !Object.hasOwn(requestTopics, request.topic) ||
        request.contact?.kind !== testContact.kind || request.contact.id !== testContact.id) {
      throw new Error('Проверьте тему обращения и тестовый контакт.');
    }

    const { configuration, calculation, product } = request.context ?? {};
    const estimate = calculation ? calculateEstimate(calculation.input) : null;
    if ((configuration && !isConfiguration(configuration)) || (calculation && !estimate)) {
      throw new Error('Проверьте параметры проекта и сформируйте заявку заново.');
    }
    return writeDemo('requests', generation, (state) => {
      const current = product && state.products.find(({ id, slug, visible }) =>
        visible && id === product.id && slug === product.slug);
      if (product && !current) throw new Error('Изделие больше недоступно. Выберите его заново в каталоге.');
      const id = `DEMO-${demoId()}`;
      const createdAt = new Date().toISOString();
      state.requests.push({
        id,
        version: 1,
        topic: request.topic,
        contact: testContact,
        status: 'new',
        createdAt,
        updatedAt: createdAt,
        productId: current?.id ?? null,
        product: productSnapshot(current),
        configuration: configuration ?? null,
        calculation: calculation ? { input: calculation.input, estimate } : null,
      });
      return { id, createdAt, mode: 'demo' };
    });
  },
};
