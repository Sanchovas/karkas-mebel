import { categories, products } from './catalog-seed.js';
import { AdminError } from './admin-contract.js';
import { adminRequestLimits } from '../domain/admin-requests.js';

const bundledImages = import.meta.glob('../../assets/project-*.webp', { eager: true, import: 'default' });

const demoCategories = categories.map((category, position) => ({
  ...category,
  position,
  productCount: products.filter((product) => product.categoryId === category.id).length,
}));

const demoProducts = products.map((product) => ({
  ...product,
  updatedAt: product.createdAt,
  specifications: product.specifications.map((specification) => ({ ...specification })),
  images: product.images.map((image) => ({
    id: image.id,
    alt: image.alt,
    width: image.width,
    height: image.height,
    src: bundledImages[`../../assets/${image.src}`] ?? image.src,
  })),
}));

function readOnly() {
  return Promise.reject(new AdminError(
    'В демо-режиме редактирование каталога и заявок появится на следующем этапе.',
    { code: 'read_only' },
  ));
}

/** @type {import('./admin-contract.js').AdminAdapter} */
export const admin = {
  readOnly: true,
  async getOverview() {
    const visibleProducts = demoProducts.filter((product) => product.visible).length;
    return {
      mode: 'demo',
      sections: [],
      counts: {
        categories: demoCategories.length,
        products: demoProducts.length,
        visibleProducts,
        hiddenProducts: demoProducts.length - visibleProducts,
        requests: 0,
        newRequests: 0,
      },
      recentRequests: [],
    };
  },
  async listCategories() {
    return structuredClone(demoCategories);
  },
  createCategory() {
    return readOnly();
  },
  updateCategory() {
    return readOnly();
  },
  deleteCategory() {
    return readOnly();
  },
  reorderCategories() {
    return readOnly();
  },
  async listProducts() {
    return structuredClone(demoProducts);
  },
  async getProduct(id) {
    const product = demoProducts.find((item) => item.id === id);
    if (!product) throw new AdminError('Товар не найден.', { code: 'not_found', status: 404 });
    return structuredClone(product);
  },
  createProduct() {
    return readOnly();
  },
  updateProduct() {
    return readOnly();
  },
  deleteProduct() {
    return readOnly();
  },
  uploadImage() {
    return readOnly();
  },
  updateImageAlt() {
    return readOnly();
  },
  reorderImages() {
    return readOnly();
  },
  deleteImage() {
    return readOnly();
  },
  async listRequests(query = {}) {
    return {
      items: [],
      total: 0,
      limit: query.limit ?? adminRequestLimits.limitDefault,
      nextCursor: null,
    };
  },
  async getRequest() {
    throw new AdminError('Заявка не найдена.', { code: 'not_found', status: 404 });
  },
  updateRequestStatus() {
    return readOnly();
  },
};
