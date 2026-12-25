import { randomUUID } from 'node:crypto';
import { adminLimits, slugify } from '../../src/domain/admin-catalog.js';
import { HttpError, notFound } from '../errors.js';
import {
  imageLimits,
  isManagedImageKey,
  parseWebp,
} from './image-store.js';
import {
  invalidInput,
  validateCategoryBody,
  validateImageAltBody,
  validateOrderBody,
  validateProductBody,
} from '../validation/admin.js';

function conflict(message = 'Такой адрес страницы уже занят. Укажите другой.') {
  return new HttpError(409, 'already_exists', message);
}

function uniqueSlug(base, ownerOf, excludeId, maxLength) {
  for (let suffix = 1; suffix <= 10_000; suffix += 1) {
    const tail = suffix === 1 ? '' : `-${suffix}`;
    const candidate = `${base.slice(0, maxLength - tail.length).replace(/-+$/g, '')}${tail}`;
    const owner = ownerOf(candidate);
    if (!owner || owner === excludeId) return candidate;
  }
  throw conflict('Не удалось подобрать свободный адрес страницы.');
}

export function adminCatalogService(
  repository,
  { images, imageProcessor, requests, logger = console },
) {
  const limits = images.limits ?? imageLimits;

  function requireCategory(id) {
    const category = repository.findCategory(id);
    if (!category) throw notFound();
    return category;
  }

  function requireProduct(id) {
    const product = repository.findProduct(id);
    if (!product) throw notFound();
    return product;
  }

  function ensureCategorySlug(slug, excludeId = null) {
    const owner = repository.categorySlugOwner(slug);
    if (owner && owner !== excludeId) throw conflict();
  }

  function ensureProductSlug(slug, excludeId = null) {
    const owner = repository.productSlugOwner(slug);
    if (owner && owner !== excludeId) throw conflict();
  }

  function requireImage(productId, imageId) {
    requireProduct(productId);
    const image = repository.findImage(productId, imageId);
    if (!image) throw notFound();
    return image;
  }

  async function removeManagedFileQuietly(fileKey, reason) {
    if (!isManagedImageKey(fileKey)) return;
    try {
      await images.remove(fileKey);
    } catch (error) {
      if (error?.code !== 'ENOENT') logger.error(`${reason} (${fileKey})`, error);
    }
  }

  async function removeFileIfUnused(fileKey, reason) {
    if (!isManagedImageKey(fileKey)) return;
    if (repository.imageFileReferenceCount(fileKey) > 0) return;
    await removeManagedFileQuietly(fileKey, reason);
  }

  function imagesLimitError() {
    return new HttpError(409, 'images_limit',
      `У товара уже ${limits.maxPerProduct} фотографий. Удалите одну, чтобы добавить новую.`);
  }

  function ensureCanUploadImage(productId) {
    requireProduct(productId);
    if (repository.countImages(productId) >= limits.maxPerProduct) throw imagesLimitError();
  }

  return {
    listCategories() {
      return repository.listCategories();
    },

    createCategory(body) {
      const values = validateCategoryBody(body, { partial: false });
      return repository.transaction(() => {
        const slug = values.slug
          ? (ensureCategorySlug(values.slug), values.slug)
          : uniqueSlug(
            slugify(values.name, 'kategoriya'),
            repository.categorySlugOwner,
            null,
            adminLimits.slugMax,
          );
        const id = randomUUID();
        repository.insertCategory({
          id,
          slug,
          name: values.name,
          position: repository.nextCategoryPosition(),
        });
        return requireCategory(id);
      });
    },

    updateCategory(id, body) {
      const values = validateCategoryBody(body, { partial: true });
      return repository.transaction(() => {
        const existing = requireCategory(id);
        const slug = values.slug ?? existing.slug;
        if (slug !== existing.slug) ensureCategorySlug(slug, id);
        repository.updateCategory(id, { name: values.name ?? existing.name, slug });
        return requireCategory(id);
      });
    },

    deleteCategory(id) {
      repository.transaction(() => {
        requireCategory(id);
        if (repository.categoryHasProducts(id)) {
          throw new HttpError(409, 'category_in_use',
            'В категории есть товары. Сначала перенесите или удалите их.');
        }
        repository.deleteCategory(id);
      });
    },

    reorderCategories(body) {
      return repository.transaction(() => {
        const ids = repository.categoryIds();
        const values = validateOrderBody(body, ids, 'Проверьте порядок категорий.');
        values.ids.forEach((id, position) => repository.setCategoryPosition(id, position));
        return repository.listCategories();
      });
    },

    listProducts() {
      return repository.listProducts();
    },

    getProduct(id) {
      return requireProduct(id);
    },

    createProduct(body) {
      const values = validateProductBody(body, { partial: false });
      return repository.transaction(() => {
        if (!repository.categoryExists(values.categoryId)) {
          throw invalidInput('Выберите существующую категорию.');
        }
        let slug;
        if (values.slug) {
          ensureProductSlug(values.slug);
          slug = values.slug;
        } else {
          slug = uniqueSlug(
            slugify(values.name, 'tovar'),
            repository.productSlugOwner,
            null,
            adminLimits.slugMax,
          );
        }
        const id = randomUUID();
        repository.insertProduct({
          id,
          slug,
          categoryId: values.categoryId,
          name: values.name,
          description: values.description,
          priceFrom: values.priceFrom,
          dimensions: values.dimensions,
          materialCodes: values.materialCodes,
          visible: values.visible,
        });
        repository.replaceSpecifications(id, values.specifications);
        return requireProduct(id);
      });
    },

    updateProduct(id, body) {
      const values = validateProductBody(body, { partial: true });
      return repository.transaction(() => {
        const existing = requireProduct(id);
        if (values.categoryId !== undefined && !repository.categoryExists(values.categoryId)) {
          throw invalidInput('Выберите существующую категорию.');
        }
        const slug = values.slug ?? existing.slug;
        if (slug !== existing.slug) ensureProductSlug(slug, id);
        repository.updateProduct(id, {
          slug,
          categoryId: values.categoryId ?? existing.categoryId,
          name: values.name ?? existing.name,
          description: values.description ?? existing.description,
          priceFrom: values.priceFrom ?? existing.priceFrom,
          dimensions: values.dimensions ?? existing.dimensions,
          materialCodes: values.materialCodes ?? existing.materialCodes,
          visible: values.visible ?? existing.visible,
        });
        if (values.specifications !== undefined) {
          repository.replaceSpecifications(id, values.specifications);
        }
        return requireProduct(id);
      });
    },

    async deleteProduct(id) {
      const fileKeys = repository.transaction(() => {
        requireProduct(id);
        const keys = new Set(repository.imageFileKeys(id));
        repository.deleteProduct(id);
        return keys;
      });
      for (const fileKey of fileKeys) {
        await removeFileIfUnused(fileKey, 'Не удалось удалить файл товара');
      }
    },

    assertCanUploadImage(productId) {
      ensureCanUploadImage(productId);
    },

    async uploadImage(productId, buffer) {
      ensureCanUploadImage(productId);
      parseWebp(buffer, limits);
      const normalized = await imageProcessor.normalize(buffer);
      const stored = await images.save(normalized.buffer);
      try {
        return repository.transaction(() => {
          const product = repository.findProduct(productId);
          if (!product) throw notFound();
          if (repository.countImages(productId) >= limits.maxPerProduct) throw imagesLimitError();
          const id = randomUUID();
          repository.insertImage({
            id,
            productId,
            fileKey: stored.fileKey,
            alt: product.name,
            width: normalized.width,
            height: normalized.height,
            position: repository.nextImagePosition(productId),
          });
          return repository.getImage(productId, id);
        });
      } catch (error) {
        await removeManagedFileQuietly(stored.fileKey, 'Не удалось удалить файл после ошибки сохранения');
        throw error;
      }
    },

    updateImageAlt(productId, imageId, body) {
      const values = validateImageAltBody(body);
      return repository.transaction(() => {
        requireImage(productId, imageId);
        repository.updateImageAlt(productId, imageId, values.alt);
        return repository.getImage(productId, imageId);
      });
    },

    reorderImages(productId, body) {
      return repository.transaction(() => {
        requireProduct(productId);
        const ids = repository.listImageIds(productId);
        const values = validateOrderBody(body, ids, 'Проверьте порядок фотографий.');
        repository.setImagePositions(productId, values.ids);
        return repository.listImages(productId);
      });
    },

    async deleteImage(productId, imageId) {
      const fileKey = repository.transaction(() => {
        const image = requireImage(productId, imageId);
        repository.deleteImage(productId, imageId);
        repository.setImagePositions(productId, repository.listImageIds(productId));
        return image.fileKey;
      });
      await removeFileIfUnused(fileKey, 'Не удалось удалить файл фотографии');
    },

    getImageFileKey(productId, imageId) {
      if (!repository.productExists(productId)) throw notFound();
      const fileKey = repository.findImageFileKey(productId, imageId);
      if (!fileKey) throw notFound();
      return fileKey;
    },

    overview() {
      const base = repository.overview();
      const requestStats = requests?.overview() ?? { total: 0, newTotal: 0, recent: [] };
      return {
        mode: 'server',
        sections: [],
        counts: {
          ...base,
          requests: requestStats.total,
          newRequests: requestStats.newTotal,
        },
        recentRequests: requestStats.recent,
      };
    },
  };
}
