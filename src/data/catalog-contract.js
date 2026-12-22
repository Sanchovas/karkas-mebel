/**
 * @typedef {{id: string, slug: string, name: string}} Category
 * @typedef {{id: string, src: string, alt: string, width: number, height: number}} ProductImage
 * @typedef {object} Product
 * @property {string} id
 * @property {string} slug
 * @property {string} categoryId
 * @property {string} name
 * @property {string} description
 * @property {boolean} visible
 * @property {string} createdAt Дата добавления в каталог в формате ISO 8601
 * @property {number} priceFrom Целые рубли
 * @property {{width: number, height: number, depth: number}} dimensions Миллиметры
 * @property {string[]} materialCodes
 * @property {{type: string, facade?: string, facadeAnalogue?: boolean}} [estimatePreset] Тип и подходящий тариф калькулятора, если его можно определить по описанию.
 * @property {{name: string, value: string}[]} specifications
 * @property {ProductImage[]} images Отсортированы, обложка первая
 *
 * @typedef {object} CatalogReader
 * @property {() => Promise<Category[]>} listCategories
 * @property {() => Promise<Product[]>} listProducts Публичные изделия
 */

export {};
