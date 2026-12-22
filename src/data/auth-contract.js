/**
 * @typedef {{id: string, email: string}} Admin
 * @typedef {{authenticated: true, admin: Admin, demo?: boolean, csrfToken?: string}} AuthSession
 * @typedef {{authenticated: false}} AnonymousSession
 * @typedef {AuthSession | AnonymousSession} SessionResult
 * @typedef {{email: string, password: string}} LoginCredentials
 * @typedef {{expired: boolean}} LogoutResult
 * @typedef {{
 *   getSession: () => Promise<SessionResult>,
 *   login: (credentials: LoginCredentials) => Promise<AuthSession>,
 *   logout: () => Promise<LogoutResult>,
 * }} AuthAdapter
 */

export class AuthError extends Error {
  constructor(message, { code = 'auth_error', status = 0, retryAfter = null } = {}) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export function authErrorMessage(error, fallback) {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
