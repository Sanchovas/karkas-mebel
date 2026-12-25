import sharp from 'sharp';
import { HttpError } from '../errors.js';

// Bound libvips resources globally in addition to the per-request upload
// gate: no decoded-image cache and one worker thread per sharp operation.
sharp.cache(false);
sharp.concurrency(1);

function invalidImage(message = 'Не удалось декодировать изображение WebP. Проверьте, что файл не повреждён.') {
  return new HttpError(400, 'invalid_image', message);
}

function mapDecoderError(error) {
  if (error instanceof HttpError) return error;
  const message = typeof error?.message === 'string' ? error.message : '';
  if (/pixel limit|exceeds pixel/i.test(message)) {
    return invalidImage('Слишком большое изображение: превышен предел количества пикселей.');
  }
  return invalidImage();
}

function createSharp(buffer, limits) {
  return sharp(buffer, {
    failOn: 'warning',
    limitInputPixels: limits.maxPixels,
    sequentialRead: true,
  }).timeout({ seconds: Math.max(0.001, limits.processingTimeoutMs / 1000) });
}

export function createImageProcessor(limits) {
  return {
    async normalize(buffer) {
      if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > limits.maxBytes) {
        throw invalidImage('Файл не является корректным изображением WebP.');
      }

      let metadata;
      try {
        metadata = await createSharp(buffer, limits).metadata();
      } catch (error) {
        throw mapDecoderError(error);
      }
      if (metadata.format !== 'webp' || !metadata.width || !metadata.height) {
        throw invalidImage('Файл не является корректным изображением WebP.');
      }
      if (metadata.width > limits.maxDimension || metadata.height > limits.maxDimension ||
          metadata.width * metadata.height > limits.maxPixels) {
        throw invalidImage('Слишком большое изображение: превышен предел размеров или количества пикселей.');
      }
      if ((metadata.pages ?? 1) !== 1) {
        throw invalidImage('Анимированные изображения WebP не поддерживаются.');
      }

      try {
        const { data, info } = await createSharp(buffer, limits)
          .autoOrient()
          .resize({
            width: limits.maxOutputDimension,
            height: limits.maxOutputDimension,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .webp({
            quality: Math.min(100, Math.max(1, Math.round(limits.outputQuality))),
            effort: 4,
          })
          .toBuffer({ resolveWithObject: true });

        if (info.format !== 'webp' || !info.width || !info.height ||
            info.width > limits.maxOutputDimension || info.height > limits.maxOutputDimension ||
            info.width * info.height > limits.maxOutputPixels) {
          throw invalidImage('Не удалось подготовить изображение WebP в допустимых размерах.');
        }
        if (data.length > limits.maxOutputBytes) {
          throw invalidImage('Размер обработанного изображения превышает допустимый лимит.');
        }
        return { buffer: data, width: info.width, height: info.height };
      } catch (error) {
        throw mapDecoderError(error);
      }
    },
  };
}
