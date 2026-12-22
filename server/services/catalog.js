import { findProducts } from '../../src/domain/catalog.js';
import { notFound } from '../errors.js';

export function catalogService(repository) {
  function getProduct(slug) {
    const product = repository.findBySlug(slug);
    if (!product) throw notFound();
    return product;
  }
  return {
    listCategories: repository.listCategories,
    listProducts({ category: slug, filters }) {
      const category = slug && repository.listCategories().find((item) => item.slug === slug);
      if (slug && !category) throw notFound();
      return findProducts(repository.listProducts(), category, filters);
    },
    getProduct,
    listRelated(slug) {
      const { id, categoryId } = getProduct(slug);
      return repository.listRelated(categoryId, id);
    },
  };
}
