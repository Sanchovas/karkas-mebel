async function request(path, { missing = false, ...options } = {}) {
  const unavailable = 'Сервер недоступен. Повторите попытку.';
  let response;
  try {
    response = await fetch(`/api${path}`, { ...options, headers: { Accept: 'application/json', ...options.headers } });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error(unavailable);
  }
  if (!response.headers.get('Content-Type')?.includes('application/json')) throw new Error(unavailable);
  const result = await response.json().catch(() => { throw new Error(unavailable); });
  if (missing && response.status === 404 && result?.error?.code === 'not_found') return null;
  if (!response.ok) throw new Error(result?.error?.message || unavailable);
  return result;
}

/** @type {import('./catalog-contract.js').CatalogReader} */
export const catalog = {
  listCategories: (signal) => request('/categories', { signal }),
  listProducts: (params, signal) => request(params?.size ? `/products?${params}` : '/products', { signal }),
  getProduct: (slug, signal) => request(`/products/${encodeURIComponent(slug)}`, { missing: true, signal }),
  listRelated: (slug, signal) => request(`/products/${encodeURIComponent(slug)}/related`, { signal }),
};

/** @type {import('./requests.js').RequestWriter} */
export const requests = {
  async create(input) {
    const { context, ...data } = input ?? {};
    if (context === null || typeof context !== 'object' || Array.isArray(context)) {
      const error = new Error('Проверьте данные проекта.');
      error.code = 'invalid_request';
      throw error;
    }
    const { product, calculation, configuration } = context;
    return request('/requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...data,
        context: {
          product: product ? { id: product.id, slug: product.slug } : null,
          configuration,
          calculation: calculation ? { input: calculation.input } : undefined,
        },
      }),
    });
  },
};
