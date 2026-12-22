export const materials = {
  ldsp: 'ЛДСП',
  mdf: 'МДФ',
  glass: 'Стекло',
};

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
