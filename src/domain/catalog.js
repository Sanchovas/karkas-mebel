export const materials = {
  ldsp: 'ЛДСП',
  mdf: 'МДФ',
  glass: 'Стекло',
};

export const isSlug = (value) => typeof value === 'string' && value.length <= 120 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);

export class CatalogQueryError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CatalogQueryError';
    this.code = code;
  }
}

const sorts = {
  newest: (first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt),
  'price-asc': (first, second) => first.priceFrom - second.priceFrom,
  'price-desc': (first, second) => second.priceFrom - first.priceFrom,
};

export function catalogPath(category) {
  return category ? `/catalog/${category.slug}` : '/catalog';
}

export function productPath(product) {
  return `/product/${product.slug}`;
}

function priceParameter(value) {
  return value && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? String(Number(value)) : '';
}

export function readCatalogFilters(params) {
  const material = params.get('material');
  const sort = params.get('sort');
  return {
    q: (params.get('q') ?? '').trim().slice(0, 120),
    material: Object.hasOwn(materials, material) ? material : '',
    min: priceParameter(params.get('min')),
    max: priceParameter(params.get('max')),
    sort: Object.hasOwn(sorts, sort) ? sort : 'newest',
  };
}

export function writeCatalogFilters(filters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value && !(key === 'sort' && value === 'newest')) params.set(key, value);
  }
  return params;
}

const catalogQueryKeys = new Set(['category', 'q', 'material', 'min', 'max', 'sort']);
const invalidFilters = () => new CatalogQueryError('invalid_filters', 'Проверьте параметры поиска и фильтрации.');

function strictPriceParameter(params, key) {
  if (!params.has(key)) return '';
  const value = params.get(key);
  if (!/^\d+$/.test(value)) throw invalidFilters();
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw invalidFilters();
  return String(number);
}

export function parseCatalogQuery(params = new URLSearchParams()) {
  for (const key of new Set(params.keys())) {
    if (!catalogQueryKeys.has(key) || params.getAll(key).length !== 1) throw invalidFilters();
  }
  const category = params.has('category') ? params.get('category') : undefined;
  if (category !== undefined && !isSlug(category)) throw invalidFilters();
  const q = params.has('q') ? params.get('q') : '';
  if (q.length > 120) throw invalidFilters();
  const material = params.has('material') ? params.get('material') : '';
  if (params.has('material') && !Object.hasOwn(materials, material)) throw invalidFilters();
  const min = strictPriceParameter(params, 'min');
  const max = strictPriceParameter(params, 'max');
  if (min && max && Number(min) > Number(max)) throw invalidFilters();
  const sort = params.has('sort') ? params.get('sort') : 'newest';
  if (params.has('sort') && !Object.hasOwn(sorts, sort)) throw invalidFilters();
  return {
    category,
    filters: {
      q: q.trim().slice(0, 120),
      material: material || '',
      min,
      max,
      sort,
    },
  };
}

export function queryCatalog(products, categories, params = new URLSearchParams()) {
  const { category: categorySlug, filters } = parseCatalogQuery(params);
  const category = categorySlug ? categories.find((item) => item.slug === categorySlug) : undefined;
  if (categorySlug && !category) throw new CatalogQueryError('not_found', 'Ресурс не найден.');
  return findProducts(products, category, filters);
}

function normalizeText(text) {
  return text.toLocaleLowerCase('ru').replaceAll('ё', 'е');
}

export function findProducts(products, category, filters) {
  const words = normalizeText(filters.q).split(/\s+/).filter(Boolean);
  return products
    .filter((product) => {
      const text = normalizeText(`${product.name} ${product.description}`);
      return (!category || product.categoryId === category.id)
        && (!filters.material || product.materialCodes.includes(filters.material))
        && (!filters.min || product.priceFrom >= Number(filters.min))
        && (!filters.max || product.priceFrom <= Number(filters.max))
        && words.every((word) => text.includes(word));
    })
    .sort((first, second) => sorts[filters.sort](first, second) || sorts.newest(first, second) || first.id.localeCompare(second.id));
}
