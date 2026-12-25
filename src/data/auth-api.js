import { AuthError } from './auth-contract.js';
import {
  beginSessionChange,
  clearCsrfTokenIfCurrent,
  currentSessionVersion,
  endSession,
  getCsrfToken,
  setCsrfTokenIfCurrent,
} from './auth-token.js';

const unavailableMessage = 'Сервер недоступен. Повторите попытку.';

export const initialSession = null;

async function request(path, { method = 'GET', body, headers = {} } = {}) {
  const requestHeaders = { Accept: 'application/json', ...headers };
  if (body !== undefined) requestHeaders['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(`/api/admin${path}`, {
      method,
      credentials: 'same-origin',
      headers: requestHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new AuthError(unavailableMessage, { code: 'unavailable' });
  }

  if (response.status === 204) return { status: 204, data: null };

  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    throw new AuthError(unavailableMessage, { code: 'unavailable', status: response.status });
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new AuthError(unavailableMessage, { code: 'unavailable', status: response.status });
  }

  if (!response.ok) {
    const retryAfter = Number(response.headers.get('Retry-After')) || null;
    throw new AuthError(data?.error?.message || unavailableMessage, {
      code: data?.error?.code || 'auth_error',
      status: response.status,
      retryAfter,
    });
  }

  return { status: response.status, data };
}

function parseSession(data) {
  if (!data || typeof data.admin?.id !== 'string' || typeof data.admin?.email !== 'string' ||
      typeof data.csrfToken !== 'string') {
    throw new AuthError(unavailableMessage, { code: 'unavailable' });
  }
  return { authenticated: true, admin: data.admin, csrfToken: data.csrfToken };
}

/** @type {import('./auth-contract.js').AuthAdapter} */
export const auth = {
  async getSession() {
    const version = currentSessionVersion();
    try {
      const { data } = await request('/auth/session');
      const session = parseSession(data);
      setCsrfTokenIfCurrent(session.csrfToken, version);
      return session;
    } catch (error) {
      if (error instanceof AuthError && error.status === 401) {
        clearCsrfTokenIfCurrent(version);
        return { authenticated: false };
      }
      throw error;
    }
  },

  async login({ email, password }) {
    const version = beginSessionChange();
    const { data } = await request('/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    const session = parseSession(data);
    setCsrfTokenIfCurrent(session.csrfToken, version);
    return session;
  },

  async logout() {
    try {
      await request('/auth/logout', {
        method: 'POST',
        headers: getCsrfToken() ? { 'X-CSRF-Token': getCsrfToken() } : {},
      });
      endSession();
      return { expired: false };
    } catch (error) {
      if (error instanceof AuthError && error.status === 401) {
        endSession();
        return { expired: true };
      }
      throw error;
    }
  },
};
