import { isSlug, materials } from './catalog.js';

export const adminLimits = Object.freeze({
  categoryNameMax: 80,
  productNameMax: 120,
  descriptionMax: 2000,
  slugMax: 120,
  priceMax: 100_000_000,
  dimensionMin: 100,
  dimensionMax: 20_000,
  specNameMax: 80,
  specValueMax: 400,
  specsMax: 30,
  altMax: 200,
  imagesMax: 12,
  imageSourceMaxBytes: 20 * 1024 * 1024,
  imageSourceMaxPixels: 25_000_000,
  imageMaxBytes: 5 * 1024 * 1024,
  imageMaxSide: 2000,
  imageQuality: 0.85,
});

const categoryKeys = new Set(['name', 'slug']);
const productKeys = new Set([
  'name', 'slug', 'categoryId', 'description', 'priceFrom', 'dimensions',
  'materialCodes', 'specifications', 'visible',
]);
const dimensionKeys = ['width', 'height', 'depth'];
const slugMessage = 'Адрес страницы: строчные латинские буквы, цифры и дефис, до 120 символов.';
const productSlugMessage = 'Укажите корректный адрес страницы.';
const idPattern = /^[a-zA-Z0-9_-]{1,120}$/;

const transliteration = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'shch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  і: 'i', ї: 'i', є: 'e', ґ: 'g',
};

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function slugify(value, fallback = 'item') {
  if (typeof value !== 'string') return fallback;
  let result = '';
  for (const char of value.toLocaleLowerCase('ru')) {
    if (Object.hasOwn(transliteration, char)) result += transliteration[char];
    else if (/[a-z0-9]/.test(char)) result += char;
    else result += '-';
  }
  const normalized = result.replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, adminLimits.slugMax)
    .replace(/-+$/g, '');
  return normalized || fallback;
}

function validatesSlug(value) {
  return isSlug(value) && value.length <= adminLimits.slugMax;
}

function checkSlug(input, { partial, errors, values }) {
  if (typeof input !== 'string') {
    errors.slug = productSlugMessage;
    return;
  }
  const trimmed = input.trim();
  if (!trimmed) {
    if (partial) errors.slug = productSlugMessage;
    return;
  }
  if (!validatesSlug(trimmed)) {
    errors.slug = slugMessage;
    return;
  }
  values.slug = trimmed;
}

export function validateCategoryFields(input, { partial = false } = {}) {
  const errors = {};
  const values = {};
  if (!isPlainObject(input)) {
    return { errors: { _form: 'Проверьте данные категории.' }, values };
  }
  const keys = Object.keys(input);
  if (keys.some((key) => !categoryKeys.has(key))) errors._form = 'Проверьте данные категории.';
  if (partial && keys.length === 0) errors._form = 'Нет данных для сохранения.';

  if (!partial || Object.hasOwn(input, 'name')) {
    if (typeof input.name !== 'string' || !input.name.trim()) {
      errors.name = 'Введите название категории.';
    } else if (input.name.trim().length > adminLimits.categoryNameMax) {
      errors.name = `Название категории не должно превышать ${adminLimits.categoryNameMax} символов.`;
    } else {
      values.name = input.name.trim();
    }
  }

  if (Object.hasOwn(input, 'slug')) {
    checkSlug(input.slug, { partial, errors, values });
  }

  return { errors, values };
}

function checkText(input, { field, label, max }, errors, values) {
  if (typeof input[field] !== 'string' || !input[field].trim()) {
    errors[field] = `Введите ${label}.`;
    return;
  }
  const trimmed = input[field].trim();
  if (trimmed.length > max) {
    errors[field] = `Поле «${label}» не должно превышать ${max} символов.`;
    return;
  }
  values[field] = trimmed;
}

export function validateProductFields(input, { partial = false } = {}) {
  const errors = {};
  const values = {};
  if (!isPlainObject(input)) {
    return { errors: { _form: 'Проверьте данные товара.' }, values };
  }
  const keys = Object.keys(input);
  if (keys.some((key) => !productKeys.has(key))) errors._form = 'Проверьте данные товара.';
  if (partial && keys.length === 0) errors._form = 'Нет данных для сохранения.';

  if (!partial || Object.hasOwn(input, 'name')) {
    if (typeof input.name !== 'string' || !input.name.trim()) {
      errors.name = 'Введите название товара.';
    } else if (input.name.trim().length > adminLimits.productNameMax) {
      errors.name = `Название товара не должно превышать ${adminLimits.productNameMax} символов.`;
    } else {
      values.name = input.name.trim();
    }
  }

  if (Object.hasOwn(input, 'slug')) {
    checkSlug(input.slug, { partial, errors, values });
  }

  if (!partial || Object.hasOwn(input, 'categoryId')) {
    if (typeof input.categoryId !== 'string' || !idPattern.test(input.categoryId)) {
      errors.categoryId = 'Выберите категорию.';
    } else {
      values.categoryId = input.categoryId;
    }
  }

  if (!partial || Object.hasOwn(input, 'description')) {
    if (typeof input.description !== 'string' || !input.description.trim()) {
      errors.description = 'Добавьте описание товара.';
    } else if (input.description.trim().length > adminLimits.descriptionMax) {
      errors.description = `Описание не должно превышать ${adminLimits.descriptionMax} символов.`;
    } else {
      values.description = input.description.trim();
    }
  }

  if (!partial || Object.hasOwn(input, 'priceFrom')) {
    const price = input.priceFrom;
    if (!Number.isInteger(price) || price < 0 || price > adminLimits.priceMax) {
      errors.priceFrom = 'Цена должна быть целым числом от 0 до 100 000 000 ₽.';
    } else {
      values.priceFrom = price;
    }
  }

  if (!partial || Object.hasOwn(input, 'dimensions')) {
    const dimensions = input.dimensions;
    if (!isPlainObject(dimensions) ||
        Object.keys(dimensions).length !== dimensionKeys.length ||
        Object.keys(dimensions).some((key) => !dimensionKeys.includes(key))) {
      errors.dimensions = 'Проверьте габариты изделия.';
    } else {
      const normalized = {};
      const labels = { width: 'Ширина', height: 'Высота', depth: 'Глубина' };
      for (const key of dimensionKeys) {
        const value = dimensions[key];
        if (!Number.isInteger(value) || value < adminLimits.dimensionMin || value > adminLimits.dimensionMax) {
          errors[key] = `${labels[key]}: целое число от ${adminLimits.dimensionMin} до ${adminLimits.dimensionMax} мм.`;
        } else {
          normalized[key] = value;
        }
      }
      if (!errors.width && !errors.height && !errors.depth) values.dimensions = normalized;
    }
  }

  if (!partial || Object.hasOwn(input, 'materialCodes')) {
    const codes = input.materialCodes;
    if (!Array.isArray(codes) || codes.length === 0) {
      errors.materialCodes = 'Выберите хотя бы один материал.';
    } else if (codes.some((code) => typeof code !== 'string' || !Object.hasOwn(materials, code))) {
      errors.materialCodes = 'Выберите материалы из списка.';
    } else if (new Set(codes).size !== codes.length) {
      errors.materialCodes = 'Материалы не должны повторяться.';
    } else {
      values.materialCodes = [...codes];
    }
  }

  if (!partial || Object.hasOwn(input, 'specifications')) {
    const specs = Object.hasOwn(input, 'specifications') ? input.specifications : [];
    if (!Array.isArray(specs)) {
      errors.specifications = 'Проверьте список характеристик.';
    } else if (specs.length > adminLimits.specsMax) {
      errors.specifications = `Можно добавить не более ${adminLimits.specsMax} характеристик.`;
    } else {
      const normalized = [];
      specs.forEach((spec, index) => {
        const prefix = `specifications.${index}`;
        if (!isPlainObject(spec) || Object.keys(spec).length !== 2 ||
            !Object.hasOwn(spec, 'name') || !Object.hasOwn(spec, 'value')) {
          errors[prefix] = 'Проверьте характеристику.';
          return;
        }
        let valid = true;
        const name = typeof spec.name === 'string' ? spec.name.trim() : '';
        const value = typeof spec.value === 'string' ? spec.value.trim() : '';
        if (!name) {
          errors[`${prefix}.name`] = 'Укажите название характеристики.';
          valid = false;
        } else if (name.length > adminLimits.specNameMax) {
          errors[`${prefix}.name`] = `Название характеристики не должно превышать ${adminLimits.specNameMax} символов.`;
          valid = false;
        }
        if (!value) {
          errors[`${prefix}.value`] = 'Укажите значение характеристики.';
          valid = false;
        } else if (value.length > adminLimits.specValueMax) {
          errors[`${prefix}.value`] = `Значение характеристики не должно превышать ${adminLimits.specValueMax} символов.`;
          valid = false;
        }
        if (valid) normalized.push({ name, value });
      });
      if (!errors.specifications && !Object.keys(errors).some((key) => key.startsWith('specifications.'))) {
        values.specifications = normalized;
      }
    }
  }

  if (!partial || Object.hasOwn(input, 'visible')) {
    const visible = Object.hasOwn(input, 'visible') ? input.visible : false;
    if (typeof visible !== 'boolean') {
      errors.visible = 'Проверьте видимость товара.';
    } else {
      values.visible = visible;
    }
  }

  return { errors, values };
}

export function validateImageAltFields(input) {
  const errors = {};
  const values = {};
  if (!isPlainObject(input) || Object.keys(input).some((key) => key !== 'alt')) {
    return { errors: { _form: 'Проверьте описание фотографии.' }, values };
  }
  if (typeof input.alt !== 'string' || !input.alt.trim()) {
    errors.alt = 'Введите описание фотографии.';
  } else if (input.alt.trim().length > adminLimits.altMax) {
    errors.alt = `Описание фотографии не должно превышать ${adminLimits.altMax} символов.`;
  } else {
    values.alt = input.alt.trim();
  }
  return { errors, values };
}

export function validateOrderFields(input, expectedIds, message = 'Проверьте порядок элементов.') {
  const errors = {};
  const values = {};
  if (!isPlainObject(input) || Object.keys(input).length !== 1 || !Array.isArray(input.ids)) {
    errors.ids = message;
    return { errors, values };
  }
  const expected = new Set(expectedIds);
  const ids = input.ids;
  if (ids.length !== expected.size || new Set(ids).size !== ids.length ||
      ids.some((id) => typeof id !== 'string' || !expected.has(id))) {
    errors.ids = message;
    return { errors, values };
  }
  values.ids = [...ids];
  return { errors, values };
}

export function firstError(errors) {
  if (errors._form) return errors._form;
  const message = Object.values(errors).find(Boolean);
  return message || 'Проверьте данные.';
}
