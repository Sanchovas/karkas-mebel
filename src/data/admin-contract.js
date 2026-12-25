/**
 * @typedef {{id: string, slug: string, name: string, position: number, productCount: number}} AdminCategory
 * @typedef {{id: string, alt: string, width?: number, height?: number, src: string}} AdminImage
 * @typedef {{type: string, facade: string, interior: string}} AdminConfiguration
 * @typedef {{name: string, value: string}} AdminSpecification
 * @typedef {{
 *   id: string,
 *   slug: string,
 *   name: string,
 *   dimensions: {width: number, height: number, depth: number},
 *   materialCodes: string[],
 *   specifications: AdminSpecification[],
 * }} AdminProductSnapshot
 * @typedef {{
 *   input: AdminConfiguration & {
 *     dimensions: {width: number, height: number, depth: number},
 *     options: string[],
 *   },
 *   estimate: {
 *     pricingVersion: string,
 *     lines: {code: string, name: string, amount: number}[],
 *     total: number,
 *     workingDays: number,
 *   },
 * }} AdminCalculation
 * @typedef {'new' | 'in_progress' | 'done' | 'canceled'} AdminRequestStatus
 * @typedef {{id: string, topic: string, status: AdminRequestStatus, productName: string | null, createdAt: string, updatedAt: string}} AdminRequestSummary
 * @typedef {{
 *   id: string,
 *   version: number,
 *   topic: string,
 *   status: AdminRequestStatus,
 *   contact: {kind: string, id: string},
 *   createdAt: string,
 *   updatedAt: string,
 *   productId: string | null,
 *   product: AdminProductSnapshot | null,
 *   configuration: AdminConfiguration | null,
 *   calculation: AdminCalculation | null,
 * }} AdminRequest
 * @typedef {{items: AdminRequestSummary[], total: number, limit: number, nextCursor: string | null}} AdminRequestList
 * @typedef {{status?: AdminRequestStatus, topic?: string, limit?: number, cursor?: string}} AdminRequestQuery
 * @typedef {{generation?: number, signal?: AbortSignal}} AdminWriteOptions
 * @typedef {{
 *   id: string,
 *   slug: string,
 *   categoryId: string,
 *   name: string,
 *   description: string,
 *   priceFrom: number,
 *   dimensions: {width: number, height: number, depth: number},
 *   materialCodes: string[],
 *   specifications: AdminSpecification[],
 *   visible: boolean,
 *   createdAt: string,
 *   updatedAt?: string,
 *   estimatePreset?: object,
 *   images: AdminImage[],
 * }} AdminProduct
 * @typedef {{
 *   mode: 'server' | 'demo',
 *   generation?: number,
 *   sections: string[],
 *   counts: {
 *     categories: number,
 *     products: number,
 *     visibleProducts: number,
 *     hiddenProducts: number,
 *     requests: number,
 *     newRequests: number,
 *   },
 *   recentRequests: AdminRequestSummary[],
 * }} AdminOverview
 * @typedef {{name: string, slug?: string}} AdminCategoryInput
 * @typedef {{
 *   name?: string,
 *   slug?: string,
 *   categoryId?: string,
 *   description?: string,
 *   priceFrom?: number,
 *   dimensions?: {width: number, height: number, depth: number},
 *   materialCodes?: string[],
 *   specifications?: AdminSpecification[],
 *   visible?: boolean,
 * }} AdminProductInput
 * @typedef {{
 *   readOnly: boolean,
 *   resetDemo?: (options?: AdminWriteOptions) => Promise<void>,
 *   getOverview: (signal?: AbortSignal) => Promise<AdminOverview>,
 *   listCategories: (signal?: AbortSignal) => Promise<AdminCategory[]>,
 *   createCategory: (input: AdminCategoryInput, options?: AdminWriteOptions) => Promise<AdminCategory>,
 *   updateCategory: (id: string, input: AdminCategoryInput, options?: AdminWriteOptions) => Promise<AdminCategory>,
 *   deleteCategory: (id: string, options?: AdminWriteOptions) => Promise<void>,
 *   reorderCategories: (ids: string[], options?: AdminWriteOptions) => Promise<AdminCategory[]>,
 *   listProducts: (signal?: AbortSignal) => Promise<AdminProduct[]>,
 *   getProduct: (id: string, signal?: AbortSignal) => Promise<AdminProduct>,
 *   createProduct: (input: AdminProductInput, options?: AdminWriteOptions) => Promise<AdminProduct>,
 *   updateProduct: (id: string, input: AdminProductInput, options?: AdminWriteOptions) => Promise<AdminProduct>,
 *   deleteProduct: (id: string, options?: AdminWriteOptions) => Promise<void>,
 *   uploadImage: (productId: string, blob: Blob, options?: AdminWriteOptions) => Promise<AdminImage>,
 *   updateImageAlt: (productId: string, imageId: string, alt: string, options?: AdminWriteOptions) => Promise<AdminImage>,
 *   reorderImages: (productId: string, ids: string[], options?: AdminWriteOptions) => Promise<AdminImage[]>,
 *   deleteImage: (productId: string, imageId: string, options?: AdminWriteOptions) => Promise<void>,
 *   listRequests: (query?: AdminRequestQuery, signal?: AbortSignal) => Promise<AdminRequestList>,
 *   getRequest: (id: string, signal?: AbortSignal) => Promise<AdminRequest>,
 *   updateRequestStatus: (id: string, status: AdminRequestStatus, options?: AdminWriteOptions) => Promise<AdminRequest>,
 * }} AdminAdapter
 */

export class AdminError extends Error {
  constructor(message, { code = 'admin_error', status = 0 } = {}) {
    super(message);
    this.name = 'AdminError';
    this.code = code;
    this.status = status;
  }
}

export function adminErrorMessage(error, fallback) {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
