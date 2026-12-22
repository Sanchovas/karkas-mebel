import { requestTopics, testContact } from '../../src/data/requests.js';
import { calculateEstimate, isConfiguration } from '../../src/domain/estimate.js';
import { HttpError } from '../errors.js';
import { isSlug } from './catalog.js';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasOnly = (value, keys) => isObject(value) && Object.keys(value).every((key) => keys.includes(key));
const invalid = (message) => new HttpError(400, 'invalid_request', message);
const configurationKeys = ['type', 'facade', 'interior'];
const pickConfiguration = ({ type, facade, interior }) => ({ type, facade, interior });

export function validateRequest(body) {
  if (!hasOnly(body, ['version', 'topic', 'contact', 'context']) ||
      body.version !== 1 || typeof body.topic !== 'string' || !Object.hasOwn(requestTopics, body.topic) ||
      !hasOnly(body.contact, ['kind', 'id']) ||
      body.contact.kind !== testContact.kind || body.contact.id !== testContact.id) {
    throw invalid('Проверьте тему обращения и тестовый контакт.');
  }
  if (!hasOnly(body.context, ['product', 'configuration', 'calculation'])) {
    throw invalid('Проверьте данные проекта.');
  }
  const { product, configuration, calculation } = body.context;
  if (product != null && (!hasOnly(product, ['id', 'slug', 'name', 'dimensions', 'materialCodes', 'specifications']) ||
      typeof product.id !== 'string' || !/^[a-zA-Z0-9_-]{1,120}$/.test(product.id) || !isSlug(product.slug))) {
    throw invalid('Проверьте выбранное изделие.');
  }
  if (configuration !== undefined && (!hasOnly(configuration, configurationKeys) || !isConfiguration(configuration))) {
    throw invalid('Проверьте комплектацию мебели.');
  }
  let snapshot = null;
  if (calculation !== undefined) {
    const { input } = calculation ?? {};
    if (!hasOnly(calculation, ['input', 'estimate']) ||
        !hasOnly(input, [...configurationKeys, 'dimensions', 'options']) ||
        !hasOnly(input.dimensions, ['width', 'height', 'depth']) ||
        (configuration && configurationKeys.some((key) => configuration[key] !== input[key]))) {
      throw invalid('Проверьте исходные параметры сметы.');
    }
    const estimate = calculateEstimate(input);
    if (!estimate || new Set(input.options).size !== input.options.length) {
      throw invalid('Проверьте размеры, комплектацию и опции сметы.');
    }
    snapshot = { input, estimate };
  }
  return {
    version: body.version,
    topic: body.topic,
    contact: testContact,
    product: product ? { id: product.id, slug: product.slug } : null,
    configuration: configuration ? pickConfiguration(configuration) : null,
    calculation: snapshot,
  };
}
