import { AdminError } from './admin-contract.js';
import { demoImage, demoProduct } from './demo-images.js';
import { demoId, readDemo, resetDemo, writeDemo } from './demo-store.js';
import { requestTopics } from './requests.js';
import {
  adminLimits, firstError, slugify, validateCategoryFields, validateImageAltFields,
  validateOrderFields, validateProductFields,
} from '../domain/admin-catalog.js';
import { adminRequestLimits, isRequestStatus, validateRequestStatusFields } from '../domain/admin-requests.js';

function invalid(message) {
  return new AdminError(message, { code: 'invalid_input', status: 400 });
}

function conflict(message, code = 'already_exists') {
  return new AdminError(message, { code, status: 409 });
}

function validated({ errors, values }) {
  if (Object.keys(errors).length) throw invalid(firstError(errors));
  return values;
}

function requireItem(items, id, message) {
  const item = items.find((entry) => entry.id === id);
  if (!item) throw new AdminError(message, { code: 'not_found', status: 404 });
  return item;
}

function availableSlug(items, values, fallback, existing) {
  const taken = new Set(items.filter(({ id }) => id !== existing?.id).map(({ slug }) => slug));
  const explicit = values.slug ?? existing?.slug;
  if (explicit) {
    if (taken.has(explicit)) throw conflict('Такой адрес страницы уже занят. Укажите другой.');
    return explicit;
  }
  const base = slugify(values.name, fallback);
  let candidate = base;
  for (let suffix = 2; taken.has(candidate); suffix += 1) {
    const tail = `-${suffix}`;
    candidate = base.slice(0, adminLimits.slugMax - tail.length).replace(/-+$/g, '') + tail;
  }
  return candidate;
}

function ordered(items, ids, message) {
  const { ids: order } = validated(validateOrderFields({ ids }, items.map(({ id }) => id), message));
  const byId = new Map(items.map((item) => [item.id, item]));
  return order.map((id) => byId.get(id));
}

function categoryView(category, state) {
  return {
    ...category,
    position: state.categories.indexOf(category),
    productCount: state.products.filter(({ categoryId }) => categoryId === category.id).length,
  };
}

function requireCategory(state, id) {
  return requireItem(state.categories, id, 'Категория не найдена.');
}

function requireProduct(state, id) {
  return requireItem(state.products, id, 'Товар не найден.');
}

function requireRequest(state, id) {
  return requireItem(state.requests, id, 'Заявка не найдена.');
}

function checkProductCategory(state, { categoryId }) {
  if (categoryId !== undefined && !state.categories.some(({ id }) => id === categoryId)) {
    throw invalid('Выберите существующую категорию.');
  }
}

function requestSummary({ id, topic, status, product, createdAt, updatedAt }) {
  return { id, topic, status, productName: product?.name ?? null, createdAt, updatedAt };
}

function newestFirst(left, right) {
  return right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id);
}

async function imageDimensions(blob) {
  if (!(blob instanceof Blob) || blob.type !== 'image/webp' || !blob.size) {
    throw invalid('Выберите подготовленное изображение WebP.');
  }
  if (blob.size > adminLimits.imageMaxBytes) throw invalid('Фотография больше 5 МБ.');
  const invalidImage = 'Не удалось открыть изображение WebP. Проверьте файл.';
  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (String.fromCharCode(...header.slice(0, 4)) !== 'RIFF' ||
      String.fromCharCode(...header.slice(8)) !== 'WEBP') throw invalid(invalidImage);
  const bitmap = await createImageBitmap(blob).catch(() => { throw invalid(invalidImage); });
  try {
    const { width, height } = bitmap;
    if (Math.max(width, height) > adminLimits.imageMaxSide) {
      throw invalid('Сторона фотографии не должна превышать 2000 пикселей.');
    }
    return { width, height };
  } finally {
    bitmap.close();
  }
}

/** @type {import('./admin-contract.js').AdminAdapter} */
export const admin = {
  readOnly: false,
  resetDemo,
  getOverview() {
    return readDemo(({ categories, products, requests, generation }) => {
      const visibleProducts = products.filter(({ visible }) => visible).length;
      return {
        mode: 'demo',
        generation,
        sections: [],
        counts: {
          categories: categories.length,
          products: products.length,
          visibleProducts,
          hiddenProducts: products.length - visibleProducts,
          requests: requests.length,
          newRequests: requests.filter(({ status }) => status === 'new').length,
        },
        recentRequests: requests.sort(newestFirst).slice(0, 5).map(requestSummary),
      };
    });
  },
  listCategories() {
    return readDemo((state) => state.categories.map((category) => categoryView(category, state)));
  },
  createCategory(input, { generation } = {}) {
    return writeDemo('catalog', generation, (state) => {
      const values = validated(validateCategoryFields(input));
      const slug = availableSlug(state.categories, values, 'kategoriya');
      const category = { ...values, id: demoId(), slug };
      state.categories.push(category);
      return categoryView(category, state);
    });
  },
  updateCategory(id, input, { generation } = {}) {
    return writeDemo('catalog', generation, (state) => {
      const category = requireCategory(state, id);
      const values = validated(validateCategoryFields(input, { partial: true }));
      const slug = availableSlug(state.categories, values, 'kategoriya', category);
      Object.assign(category, values, { slug });
      return categoryView(category, state);
    });
  },
  deleteCategory(id, { generation } = {}) {
    return writeDemo('catalog', generation, (state) => {
      requireCategory(state, id);
      if (state.products.some(({ categoryId }) => categoryId === id)) {
        throw conflict('В категории есть товары. Сначала перенесите или удалите их.', 'category_in_use');
      }
      state.categories = state.categories.filter((category) => category.id !== id);
    });
  },
  reorderCategories(ids, { generation } = {}) {
    return writeDemo('catalog', generation, (state) => {
      state.categories = ordered(state.categories, ids, 'Проверьте порядок категорий.');
      return state.categories.map((category) => categoryView(category, state));
    });
  },
  listProducts() {
    return readDemo(({ products }) => products.map(demoProduct));
  },
  getProduct(id) {
    return readDemo((state) => demoProduct(requireProduct(state, id)));
  },
  async createProduct(input, { generation } = {}) {
    const product = await writeDemo('catalog', generation, (state) => {
      const values = validated(validateProductFields(input));
      checkProductCategory(state, values);
      const slug = availableSlug(state.products, values, 'tovar');
      const createdAt = new Date().toISOString();
      const created = { ...values, id: demoId(), slug, createdAt, updatedAt: createdAt, images: [] };
      state.products.unshift(created);
      return created;
    });
    return demoProduct(product);
  },
  async updateProduct(id, input, { generation } = {}) {
    const product = await writeDemo('catalog', generation, (state) => {
      const current = requireProduct(state, id);
      const values = validated(validateProductFields(input, { partial: true }));
      checkProductCategory(state, values);
      const slug = availableSlug(state.products, values, 'tovar', current);
      return Object.assign(current, values, { slug, updatedAt: new Date().toISOString() });
    });
    return demoProduct(product);
  },
  deleteProduct(id, { generation } = {}) {
    return writeDemo('catalog', generation, (state) => {
      requireProduct(state, id);
      state.products = state.products.filter((product) => product.id !== id);
      for (const request of state.requests) {
        if (request.productId === id) request.productId = null;
      }
    });
  },
  async uploadImage(productId, blob, { generation } = {}) {
    const dimensions = await imageDimensions(blob);
    const image = await writeDemo('catalog', generation, (state) => {
      const product = requireProduct(state, productId);
      if (product.images.length >= adminLimits.imagesMax) {
        throw conflict(`У товара уже ${adminLimits.imagesMax} фотографий. Удалите одну, чтобы добавить новую.`,
          'images_limit');
      }
      const uploaded = { id: demoId(), alt: product.name, ...dimensions, blob };
      product.images.push(uploaded);
      return uploaded;
    });
    return demoImage(image);
  },
  async updateImageAlt(productId, imageId, alt, { generation } = {}) {
    const image = await writeDemo('catalog', generation, (state) => {
      const { images } = requireProduct(state, productId);
      const current = requireItem(images, imageId, 'Фотография не найдена.');
      return Object.assign(current, validated(validateImageAltFields({ alt })));
    });
    return demoImage(image);
  },
  async reorderImages(productId, ids, { generation } = {}) {
    const images = await writeDemo('catalog', generation, (state) => {
      const product = requireProduct(state, productId);
      product.images = ordered(product.images, ids, 'Проверьте порядок фотографий.');
      return product.images;
    });
    return images.map(demoImage);
  },
  deleteImage(productId, imageId, { generation } = {}) {
    return writeDemo('catalog', generation, (state) => {
      const product = requireProduct(state, productId);
      requireItem(product.images, imageId, 'Фотография не найдена.');
      product.images = product.images.filter(({ id }) => id !== imageId);
    });
  },
  listRequests({ status, topic, limit = adminRequestLimits.limitDefault, cursor } = {}) {
    return readDemo(({ requests }) => {
      if ((status !== undefined && !isRequestStatus(status)) ||
          (topic !== undefined && !Object.hasOwn(requestTopics, topic)) ||
          !Number.isInteger(limit) || limit < 1 || limit > adminRequestLimits.limitMax) {
        throw invalid('Проверьте фильтры и размер страницы заявок.');
      }
      const anchor = cursor === undefined ? null : requests.find(({ id }) => id === cursor);
      if (cursor !== undefined && !anchor) throw invalid('Обновите список заявок и попробуйте снова.');
      const filtered = requests.filter((request) =>
        (!status || request.status === status) && (!topic || request.topic === topic));
      const remaining = filtered.sort(newestFirst).filter((request) => !anchor || newestFirst(request, anchor) > 0);
      const items = remaining.slice(0, limit).map(requestSummary);
      return { items, total: filtered.length, limit, nextCursor: remaining.length > limit ? items.at(-1).id : null };
    });
  },
  getRequest(id) {
    return readDemo((state) => requireRequest(state, id));
  },
  updateRequestStatus(id, status, { generation } = {}) {
    return writeDemo('requests', generation, (state) => {
      const request = requireRequest(state, id);
      const values = validated(validateRequestStatusFields({ status }));
      return Object.assign(request, values, { updatedAt: new Date().toISOString() });
    });
  },
};
