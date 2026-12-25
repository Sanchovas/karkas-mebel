import { adminLimits } from './admin-catalog.js';

export const sourceImageTypes = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);

const sourceImageExtension = /\.(?:jpe?g|png|webp)$/i;
const sourceImageMessage = 'Поддерживаются только изображения JPEG, PNG и WebP.';

export function validateImageSourceFile(file) {
  if (!file || typeof file.size !== 'number') return 'Файл не выбран.';
  const type = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
  const name = typeof file.name === 'string' ? file.name : '';
  const typeAllowed = sourceImageTypes.includes(type)
    || (!type && sourceImageExtension.test(name));
  if (!typeAllowed) return sourceImageMessage;
  if (file.size === 0) return 'Файл пуст. Выберите другое изображение.';
  if (file.size > adminLimits.imageSourceMaxBytes) {
    return 'Исходный файл больше 20 МБ. Выберите файл меньшего размера.';
  }
  return null;
}

function decodeImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(
      new Error('Не удалось открыть изображение. Проверьте, что файл не повреждён.'),
    );
    image.src = url;
  });
}

export async function prepareImageFile(file) {
  const validationError = validateImageSourceFile(file);
  if (validationError) throw new Error(validationError);

  const sourceUrl = URL.createObjectURL(file);
  let image = null;
  try {
    image = await decodeImage(sourceUrl);
    if (!image.naturalWidth || !image.naturalHeight) {
      throw new Error('Не удалось определить размеры изображения.');
    }
    if (image.naturalWidth * image.naturalHeight > adminLimits.imageSourceMaxPixels) {
      throw new Error('Изображение слишком большое: превышен предел количества пикселей.');
    }
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    const scale = Math.min(1, adminLimits.imageMaxSide / longest);
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Не удалось подготовить изображение в браузере.');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, width, height);

    const blob = await new Promise((resolve) => {
      try {
        canvas.toBlob(resolve, 'image/webp', adminLimits.imageQuality);
      } catch {
        resolve(null);
      }
    });
    if (!blob || (blob.type && blob.type !== 'image/webp')) {
      throw new Error(
        'Браузер не умеет сохранять изображения в WebP. Откройте сайт в современном браузере.',
      );
    }
    if (blob.size > adminLimits.imageMaxBytes) {
      throw new Error('После преобразования файл больше 5 МБ. Выберите изображение меньшего размера.');
    }
    return { blob, width, height };
  } finally {
    URL.revokeObjectURL(sourceUrl);
    if (image) image.src = '';
  }
}
