import { randomUUID } from 'node:crypto';
import { HttpError } from '../errors.js';
import { createLoginLimiter } from '../security/login-limiter.js';
import { PasswordBusyError, passwordHasher } from '../security/password.js';
import { generateToken, safeEqualStrings, sha256 } from '../security/tokens.js';
import { validateLogin, validateNewAdmin } from '../validation/auth.js';

export const adminCookieName = 'karkas_admin_session';
export const defaultSessionTtlMs = 12 * 60 * 60 * 1000;
const sessionTokenPattern = /^[A-Za-z0-9_-]{43}$/;

export class AdminExistsError extends Error {
  constructor() {
    super('Администратор уже существует. Создать первую учётную запись можно только при пустом списке администраторов.');
    this.name = 'AdminExistsError';
  }
}

export function isSessionToken(value) {
  return typeof value === 'string' && sessionTokenPattern.test(value);
}

function invalidCredentials() {
  return new HttpError(401, 'invalid_credentials', 'Неверный e-mail или пароль.');
}

function busyError() {
  const error = new HttpError(503, 'temporarily_unavailable', 'Сервер временно занят. Повторите попытку позже.');
  error.retryAfter = 1;
  return error;
}

export function createAuthService({
  repository,
  hasher = passwordHasher,
  limiter = createLoginLimiter(),
  now = () => new Date(),
  sessionTtlMs = defaultSessionTtlMs,
  generate = generateToken,
}) {
  async function runPassword(operation) {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof PasswordBusyError) throw busyError();
      throw error;
    }
  }

  return {
    sessionTtlMs,

    async createFirstAdmin({ email, password }) {
      const clean = validateNewAdmin({ email, password });
      if (repository.count() > 0) throw new AdminExistsError();
      const passwordHash = await runPassword(() => hasher.hash(clean.password));
      const id = randomUUID();
      const createdAt = now().toISOString();
      try {
        repository.createFirstAdmin({ id, email: clean.email, passwordHash, createdAt });
      } catch (error) {
        if (error.message === 'ADMIN_EXISTS') throw new AdminExistsError();
        throw error;
      }
      return { id, email: clean.email };
    },

    async login({ body, ip, existingToken }) {
      const { email, password } = validateLogin(body);
      const reservation = limiter.reserve(ip, email);
      if (!reservation.allowed) {
        const error = new HttpError(429, 'rate_limited', 'Слишком много попыток входа. Повторите позже.');
        error.retryAfter = Math.max(1, Math.ceil(reservation.retryAfterMs / 1000));
        throw error;
      }
      const admin = repository.findByEmail(email);
      if (!admin) {
        await runPassword(() => hasher.verifyDummy(password));
        throw invalidCredentials();
      }
      const verification = await runPassword(() => hasher.verify(password, admin.passwordHash));
      if (!verification.valid) throw invalidCredentials();
      limiter.reset(ip, email);
      if (verification.needsRehash) {
        const passwordHash = await runPassword(() => hasher.hash(password));
        repository.updatePassword(admin.id, passwordHash);
      }
      if (isSessionToken(existingToken)) repository.deleteSession(sha256(existingToken));
      const createdAt = now();
      const createdAtIso = createdAt.toISOString();
      const expiresAt = new Date(createdAt.getTime() + sessionTtlMs).toISOString();
      repository.deleteExpired(createdAtIso);
      const sessionToken = generate();
      const csrfToken = generate();
      repository.insertSession({
        tokenHash: sha256(sessionToken),
        adminId: admin.id,
        csrfToken,
        createdAt: createdAtIso,
        expiresAt,
      });
      return {
        admin: { id: admin.id, email: admin.email },
        csrfToken,
        sessionToken,
        expiresAt,
      };
    },

    getSession(rawToken) {
      if (!isSessionToken(rawToken)) return null;
      const tokenHash = sha256(rawToken);
      const row = repository.findSession(tokenHash);
      if (!row) return null;
      const nowIso = now().toISOString();
      if (row.expiresAt <= nowIso) {
        repository.deleteSession(tokenHash);
        return null;
      }
      return {
        admin: { id: row.adminId, email: row.email },
        csrfToken: row.csrfToken,
        expiresAt: row.expiresAt,
      };
    },

    logout(rawToken) {
      if (isSessionToken(rawToken)) repository.deleteSession(sha256(rawToken));
    },

    csrfMatches(session, provided) {
      return Boolean(session) && safeEqualStrings(provided, session.csrfToken);
    },
  };
}
