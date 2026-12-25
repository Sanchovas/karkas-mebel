import { AdminError } from './admin-contract.js';
import {
  beginSessionChange,
  currentSessionVersion,
  getCsrfToken,
  isCurrentSessionVersion,
} from './auth-token.js';
import { notifyAdminUnauthorized } from './admin-session.js';

const unavailableMessage = 'Сервер недоступен. Повторите попытку.';
const requestFailureMessage = 'Не удалось выполнить действие. Повторите попытку.';
const safeMethods = new Set(['GET', 'HEAD']);

function unauthorized(sessionVersion) {
  if (!isCurrentSessionVersion(sessionVersion)) return;
  beginSessionChange();
  notifyAdminUnauthorized();
}

async function request(path, { method = 'GET', body, raw, contentType, signal } = {}) {
  const sessionVersion = currentSessionVersion();
  const headers = { Accept: 'application/json' };
  let payload;
  if (raw !== undefined) {
    headers['Content-Type'] = contentType ?? 'image/webp';
    payload = raw;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  if (!safeMethods.has(method)) {
    const token = getCsrfToken();
    if (token) headers['X-CSRF-Token'] = token;
  }

  let response;
  try {
    response = await fetch(`/api/admin${path}`, {
      method,
      credentials: 'same-origin',
      headers,
      body: payload,
      signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new AdminError(unavailableMessage, { code: 'unavailable' });
  }

  if (response.status === 204) return null;

  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    if (response.status === 401) unauthorized(sessionVersion);
    throw new AdminError(unavailableMessage, { code: 'unavailable', status: response.status });
  }

  let data;
  try {
    data = await response.json();
  } catch {
    if (response.status === 401) unauthorized(sessionVersion);
    throw new AdminError(unavailableMessage, { code: 'unavailable', status: response.status });
  }

  if (!response.ok) {
    if (response.status === 401) unauthorized(sessionVersion);
    throw new AdminError(data?.error?.message || requestFailureMessage, {
      code: data?.error?.code || 'admin_error',
      status: response.status,
    });
  }

  return data;
}

const enc = encodeURIComponent;

/** @type {import('./admin-contract.js').AdminAdapter} */
export const admin = {
  readOnly: false,
  getOverview: (signal) => request('/overview', { signal }),
  listCategories: (signal) => request('/categories', { signal }),
  createCategory: (input, { signal } = {}) => request('/categories', { method: 'POST', body: input, signal }),
  updateCategory: (id, input, { signal } = {}) => request(`/categories/${enc(id)}`, { method: 'PATCH', body: input, signal }),
  deleteCategory: (id, { signal } = {}) => request(`/categories/${enc(id)}`, { method: 'DELETE', signal }),
  reorderCategories: (ids, { signal } = {}) => request('/categories/order', { method: 'PUT', body: { ids }, signal }),
  listProducts: (signal) => request('/products', { signal }),
  getProduct: (id, signal) => request(`/products/${enc(id)}`, { signal }),
  createProduct: (input, { signal } = {}) => request('/products', { method: 'POST', body: input, signal }),
  updateProduct: (id, input, { signal } = {}) => request(`/products/${enc(id)}`, { method: 'PATCH', body: input, signal }),
  deleteProduct: (id, { signal } = {}) => request(`/products/${enc(id)}`, { method: 'DELETE', signal }),
  uploadImage: (productId, blob, { signal } = {}) => request(`/products/${enc(productId)}/images`, {
    method: 'POST', raw: blob, contentType: 'image/webp', signal,
  }),
  updateImageAlt: (productId, imageId, alt, { signal } = {}) => request(
    `/products/${enc(productId)}/images/${enc(imageId)}`,
    { method: 'PATCH', body: { alt }, signal },
  ),
  reorderImages: (productId, ids, { signal } = {}) => request(
    `/products/${enc(productId)}/images/order`,
    { method: 'PUT', body: { ids }, signal },
  ),
  deleteImage: (productId, imageId, { signal } = {}) => request(
    `/products/${enc(productId)}/images/${enc(imageId)}`,
    { method: 'DELETE', signal },
  ),
  listRequests: (query = {}, signal) => {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.topic) params.set('topic', query.topic);
    if (query.limit !== undefined) params.set('limit', String(query.limit));
    if (query.cursor) params.set('cursor', query.cursor);
    const search = params.toString();
    return request(`/requests${search ? `?${search}` : ''}`, { signal });
  },
  getRequest: (id, signal) => request(`/requests/${enc(id)}`, { signal }),
  updateRequestStatus: (id, status, { signal } = {}) => request(`/requests/${enc(id)}`, {
    method: 'PATCH', body: { status }, signal,
  }),
};
