import {
  adminLimits,
  firstError,
  validateCategoryFields,
  validateImageAltFields,
  validateOrderFields,
  validateProductFields,
} from '../../src/domain/admin-catalog.js';
import {
  adminRequestLimits,
  isRequestStatus,
  validateRequestStatusFields,
} from '../../src/domain/admin-requests.js';
import { requestTopics } from '../../src/data/requests.js';
import { HttpError } from '../errors.js';

function invalidInput(message) {
  return new HttpError(400, 'invalid_input', message);
}

export function validateCategoryBody(body, options) {
  const { errors, values } = validateCategoryFields(body, options);
  if (Object.keys(errors).length > 0) throw invalidInput(firstError(errors));
  return values;
}

export function validateProductBody(body, options) {
  const { errors, values } = validateProductFields(body, options);
  if (Object.keys(errors).length > 0) throw invalidInput(firstError(errors));
  return values;
}

export function validateImageAltBody(body) {
  const { errors, values } = validateImageAltFields(body);
  if (Object.keys(errors).length > 0) throw invalidInput(firstError(errors));
  return values;
}

export function validateOrderBody(body, expectedIds, message) {
  const { errors, values } = validateOrderFields(body, expectedIds, message);
  if (Object.keys(errors).length > 0) throw invalidInput(firstError(errors));
  return values;
}

const requestListKeys = new Set(['status', 'topic', 'limit', 'cursor']);
const requestCursorVersion = 1;

function parsePositiveInteger(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export function encodeRequestCursor({ createdAt, id, status = null, topic = null }) {
  const payload = JSON.stringify({
    v: requestCursorVersion,
    createdAt,
    id,
    status: status ?? null,
    topic: topic ?? null,
  });
  return Buffer.from(payload, 'utf8').toString('base64url');
}

export function decodeRequestCursor(token) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 1000 ||
      !/^[A-Za-z0-9_-]+$/.test(token)) {
    return null;
  }
  let payload;
  try {
    const raw = Buffer.from(token, 'base64url');
    if (raw.toString('base64url') !== token) return null;
    payload = JSON.parse(raw.toString('utf8'));
  } catch {
    return null;
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const keys = Object.keys(payload);
  if (keys.length !== 5 || !['v', 'createdAt', 'id', 'status', 'topic'].every((key) => keys.includes(key))) {
    return null;
  }
  if (payload.v !== requestCursorVersion || typeof payload.createdAt !== 'string' ||
      payload.createdAt.length === 0 || payload.createdAt.length > 64 ||
      !Number.isFinite(Date.parse(payload.createdAt)) ||
      typeof payload.id !== 'string' || payload.id.length === 0 || payload.id.length > 200 ||
      (payload.status !== null && !isRequestStatus(payload.status)) ||
      (payload.topic !== null && !Object.hasOwn(requestTopics, payload.topic))) {
    return null;
  }
  return {
    createdAt: payload.createdAt,
    id: payload.id,
    status: payload.status,
    topic: payload.topic,
  };
}

export function validateRequestListQuery(search = '') {
  const params = new URLSearchParams(typeof search === 'string' ? search.replace(/^\?/, '') : search);
  const seen = new Set();
  const values = {};
  for (const [key, value] of params) {
    if (!requestListKeys.has(key) || seen.has(key)) {
      throw invalidInput('Проверьте фильтры и параметры списка заявок.');
    }
    seen.add(key);
    if (key === 'status') {
      if (!isRequestStatus(value)) throw invalidInput('Проверьте фильтр по статусу заявки.');
      values.status = value;
    } else if (key === 'topic') {
      if (!Object.hasOwn(requestTopics, value)) throw invalidInput('Проверьте тему обращения.');
      values.topic = value;
    } else if (key === 'limit') {
      const number = parsePositiveInteger(value);
      if (number === null || number > adminRequestLimits.limitMax) {
        throw invalidInput(`Число заявок на странице должно быть от 1 до ${adminRequestLimits.limitMax}.`);
      }
      values.limit = number;
    } else {
      values.cursorToken = value;
    }
  }
  const status = values.status ?? null;
  const topic = values.topic ?? null;
  let cursor = null;
  if (values.cursorToken !== undefined) {
    const decoded = decodeRequestCursor(values.cursorToken);
    if (!decoded || decoded.status !== status || decoded.topic !== topic) {
      throw invalidInput('Проверьте курсор списка заявок.');
    }
    cursor = { createdAt: decoded.createdAt, id: decoded.id };
  }
  return {
    status,
    topic,
    limit: values.limit ?? adminRequestLimits.limitDefault,
    cursor,
  };
}

export function validateRequestStatusBody(body) {
  const { errors, values } = validateRequestStatusFields(body);
  if (Object.keys(errors).length > 0) throw invalidInput(firstError(errors));
  return values;
}

export { invalidInput };
