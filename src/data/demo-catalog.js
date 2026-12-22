import { queryCatalog } from '../domain/catalog.js';
import { categories, products } from './catalog-seed.js';

const images = import.meta.glob('../../assets/project-*.webp', { eager: true, import: 'default' });
const published = products.filter(({ visible }) => visible).map((product) => ({
  ...product,
  images: product.images.map((image) => ({ ...image, src: images[`../../assets/${image.src}`] })),
}));

/** @type {import('./catalog-contract.js').CatalogReader} */
export const catalog = {
  async listCategories() {
    return structuredClone(categories);
  },
  async listProducts(params = new URLSearchParams()) {
    return structuredClone(queryCatalog(published, categories, params));
  },
  async getProduct(slug) {
    return structuredClone(published.find((product) => product.slug === slug) ?? null);
  },
  async listRelated(slug) {
    const product = published.find((item) => item.slug === slug);
    return product ? structuredClone(published.filter(({ id, categoryId }) =>
      id !== product.id && categoryId === product.categoryId).slice(0, 3)) : [];
  },
};

export { demoRequests as requests } from './requests.js';
