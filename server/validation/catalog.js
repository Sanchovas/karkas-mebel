import { CatalogQueryError, isSlug, parseCatalogQuery } from '../../src/domain/catalog.js';
import { HttpError } from '../errors.js';

export { isSlug };

export function catalogQuery(query) {
  const invalid = () => new HttpError(400, 'invalid_filters', 'Проверьте параметры поиска и фильтрации.');
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value !== 'string') throw invalid();
    params.append(key, value);
  }
  try {
    return parseCatalogQuery(params);
  } catch (error) {
    if (error instanceof CatalogQueryError && error.code === 'invalid_filters') throw invalid();
    throw error;
  }
}
