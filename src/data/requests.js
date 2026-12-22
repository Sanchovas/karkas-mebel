import { calculateEstimate, isConfiguration } from '../domain/estimate.js';

/**
 * @typedef {{type: string, facade: string, interior: string}} Configuration
 * @typedef {{width: number, height: number, depth: number}} Dimensions Габариты в мм
 * @typedef {Configuration & {dimensions: Dimensions, options: string[]}} EstimateInput
 * @typedef {NonNullable<ReturnType<typeof calculateEstimate>>} Estimate Суммы в целых рублях
 * @typedef {Pick<import('./catalog-contract.js').Product,
 *   'id' | 'slug' | 'name' | 'dimensions' | 'materialCodes' | 'specifications'>} ProductSnapshot
 * @typedef {object} RequestContext
 * @property {ProductSnapshot | null} [product]
 * @property {Configuration} [configuration]
 * @property {{input: EstimateInput, estimate: Estimate}} [calculation] Снимок для интерфейса, API пересчитает сумму по input.
 * @typedef {object} RequestInput
 * @property {1} version
 * @property {'measurement' | 'estimate' | 'project'} topic
 * @property {{kind: 'test', id: string}} contact
 * @property {RequestContext} context
 * @typedef {{id: string, createdAt: string, mode: 'demo' | 'server'}} RequestReceipt
 * @typedef {{create: (request: RequestInput) => Promise<RequestReceipt>}} RequestWriter
 */

export const testContact = { kind: 'test', id: 'preview@example.invalid' };
export const requestTopics = { measurement: 'Замер', estimate: 'Расчёт стоимости', project: 'Обсуждение проекта' };

let receiptNumber = 0;

/** @type {RequestWriter} */
export const demoRequests = {
  async create(request) {
    if (request?.version !== 1 || !Object.hasOwn(requestTopics, request.topic) ||
        request.contact?.kind !== testContact.kind || request.contact.id !== testContact.id) {
      throw new Error('Проверьте тему обращения и тестовый контакт.');
    }

    const { configuration, calculation, product } = request.context ?? {};
    if (product && (!product.id || !product.name) ||
        configuration && !isConfiguration(configuration) ||
        calculation && !calculateEstimate(calculation.input)) {
      throw new Error('Проверьте параметры проекта и сформируйте заявку заново.');
    }
    return { id: `DEMO-${++receiptNumber}`, createdAt: new Date().toISOString(), mode: 'demo' };
  },
};
