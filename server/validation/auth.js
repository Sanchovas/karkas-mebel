import { HttpError } from '../errors.js';
import { passwordProblem } from '../security/password.js';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasOnly = (value, keys) => isObject(value) && Object.keys(value).every((key) => keys.includes(key));

export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 254 || !emailPattern.test(email) ||
      /[\u0000-\u001f\u007f]/.test(email)) return null;
  return email;
}

export function validateLogin(body) {
  if (!hasOnly(body, ['email', 'password']) ||
      typeof body.email !== 'string' || typeof body.password !== 'string' || body.password.length === 0 ||
      Buffer.byteLength(body.password, 'utf8') > 128) {
    throw new HttpError(400, 'invalid_input', 'Проверьте e-mail и пароль.');
  }
  const email = normalizeEmail(body.email);
  if (!email) throw new HttpError(400, 'invalid_input', 'Проверьте e-mail и пароль.');
  return { email, password: body.password };
}

export function validateNewAdmin({ email, password }) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) throw new Error('Некорректный e-mail администратора.');
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  return { email: normalizedEmail, password };
}
