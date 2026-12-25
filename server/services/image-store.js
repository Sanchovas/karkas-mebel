import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, statSync } from 'node:fs';
import { mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError } from '../errors.js';

// Limits for product photos. Parsing validates the RIFF container and
// headers; actual decoding and WebP re-encoding are performed separately by
// the sharp-based image processor with bounded pixels, time and concurrency.
export const imageLimits = Object.freeze({
  maxBytes: 5 * 1024 * 1024,
  maxOutputBytes: 5 * 1024 * 1024,
  maxPerProduct: 12,
  maxDimension: 8_000,
  maxPixels: 16_000_000,
  maxOutputDimension: 2_000,
  maxOutputPixels: 4_000_000,
  outputQuality: 85,
  processingTimeoutMs: 10_000,
  maxChunks: 8,
  maxConcurrentUploads: 2,
  maxQueuedUploads: 4,
  maxStorageBytes: 256 * 1024 * 1024,
});

export function resolveImageLimits(overrides = {}) {
  const limits = { ...imageLimits, ...overrides };
  for (const [key, value] of Object.entries(limits)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new Error(`imageLimits.${key} must be a positive number.`);
    }
  }
  return Object.freeze(limits);
}

const safeImageName = /^[a-z0-9-]+\.webp$/;
const managedImageName = /^upload-[a-z0-9-]+\.webp$/;
const temporaryImageName = /^\.tmp-[a-z0-9-]+$/;
const knownChunks = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ICCP', 'EXIF', 'XMP ']);

export const imageRecovery = Object.freeze({
  orphanGraceMs: 15 * 60 * 1000,
  quarantineDirectory: '.quarantine',
});

function invalidImage(message = 'Файл не является корректным изображением WebP.') {
  return new HttpError(400, 'invalid_image', message);
}

export function isSafeImageKey(fileKey) {
  return typeof fileKey === 'string' && safeImageName.test(fileKey);
}

export function isManagedImageKey(fileKey) {
  return typeof fileKey === 'string' && managedImageName.test(fileKey);
}

function checkDimensions(width, height, limits) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > limits.maxDimension || height > limits.maxDimension) {
    throw invalidImage(
      `Размеры изображения должны быть от 1 до ${limits.maxDimension.toLocaleString('ru-RU')} пикселей.`,
    );
  }
  if (width * height > limits.maxPixels) {
    throw invalidImage('Слишком большое изображение: превышен предел количества пикселей.');
  }
  return { width, height };
}

function parseVp8(data, limits) {
  if (data.length < 11) throw invalidImage();
  if ((data[0] & 0x01) !== 0) throw invalidImage();
  if (data[3] !== 0x9d || data[4] !== 0x01 || data[5] !== 0x2a) throw invalidImage();
  const widthRaw = data[6] | (data[7] << 8);
  const heightRaw = data[8] | (data[9] << 8);
  if ((widthRaw & 0xc000) !== 0 || (heightRaw & 0xc000) !== 0) throw invalidImage();
  const dimensions = checkDimensions(widthRaw & 0x3fff, heightRaw & 0x3fff, limits);
  const frameTag = data[0] | (data[1] << 8) | (data[2] << 16);
  const firstPartitionSize = frameTag >>> 5;
  if (firstPartitionSize < 1 || 10 + firstPartitionSize > data.length) throw invalidImage();
  return dimensions;
}

function parseVp8l(data, limits) {
  if (data.length < 6 || data[0] !== 0x2f) throw invalidImage();
  const bits = data.readUInt32LE(1);
  if ((bits >>> 29) !== 0) throw invalidImage();
  return checkDimensions((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1, limits);
}

function parseVp8x(data, limits) {
  if (data.length !== 10) throw invalidImage();
  const flags = data[0];
  if ((flags & 0xc1) !== 0 || data[1] !== 0 || data[2] !== 0 || data[3] !== 0) throw invalidImage();
  if ((flags & 0x02) !== 0) throw invalidImage('Анимированные изображения WebP не поддерживаются.');
  const width = (data[4] | (data[5] << 8) | (data[6] << 16)) + 1;
  const height = (data[7] | (data[8] << 8) | (data[9] << 16)) + 1;
  return { flags, ...checkDimensions(width, height, limits) };
}

function readChunkAt(buffer, offset) {
  if (offset + 8 > buffer.length) throw invalidImage();
  const id = buffer.toString('ascii', offset, offset + 4);
  const size = buffer.readUInt32LE(offset + 4);
  const dataStart = offset + 8;
  const dataEnd = dataStart + size;
  const paddedEnd = dataEnd + (size % 2);
  if (dataEnd > buffer.length || paddedEnd > buffer.length) throw invalidImage();
  if (size % 2 === 1 && buffer[dataEnd] !== 0) throw invalidImage();
  return { id, data: buffer.subarray(dataStart, dataEnd), next: paddedEnd };
}

// Structural validation of the WebP container, performed before handing the
// buffer to the decoder. Chunks are inspected sequentially with an early
// rejection limit on their count and allowed identifiers so a hostile file
// cannot force accumulation of arbitrary descriptors. Pixel decoding and
// re-encoding happen in image-processor.js.
export function parseWebp(buffer, overrideLimits) {
  const limits = overrideLimits ? { ...imageLimits, ...overrideLimits } : imageLimits;
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > limits.maxBytes) {
    throw invalidImage();
  }
  if (buffer.length < 12 || buffer.toString('ascii', 0, 4) !== 'RIFF' ||
      buffer.toString('ascii', 8, 12) !== 'WEBP') {
    throw invalidImage();
  }
  const riffSize = buffer.readUInt32LE(4);
  if (riffSize < 12 || riffSize + 8 !== buffer.length) throw invalidImage();

  const firstChunk = readChunkAt(buffer, 12);
  if (firstChunk.id === 'VP8 ' || firstChunk.id === 'VP8L') {
    if (firstChunk.next !== buffer.length) throw invalidImage();
    return firstChunk.id === 'VP8 '
      ? parseVp8(firstChunk.data, limits)
      : parseVp8l(firstChunk.data, limits);
  }
  if (firstChunk.id !== 'VP8X') throw invalidImage();

  const canvas = parseVp8x(firstChunk.data, limits);
  const seen = new Set(['VP8X']);
  let image = null;
  let alpha = null;
  let hasIccp = false;
  let hasExif = false;
  let hasXmp = false;
  let chunkCount = 1;
  let offset = firstChunk.next;

  while (offset < buffer.length) {
    if (chunkCount >= limits.maxChunks) {
      throw invalidImage('Файл WebP содержит слишком много чанков.');
    }
    const chunk = readChunkAt(buffer, offset);
    chunkCount += 1;
    if (!knownChunks.has(chunk.id) || seen.has(chunk.id)) throw invalidImage();
    seen.add(chunk.id);
    if (chunk.id === 'ALPH') {
      if (image || (canvas.flags & 0x10) === 0 || chunk.data.length < 1) throw invalidImage();
      alpha = chunk.data;
    } else if (chunk.id === 'VP8 ' || chunk.id === 'VP8L') {
      if (image) throw invalidImage();
      image = chunk;
    } else if (chunk.id === 'ICCP') {
      if ((canvas.flags & 0x20) === 0) throw invalidImage();
      hasIccp = true;
    } else if (chunk.id === 'EXIF') {
      if ((canvas.flags & 0x08) === 0) throw invalidImage();
      hasExif = true;
    } else if (chunk.id === 'XMP ') {
      if ((canvas.flags & 0x04) === 0) throw invalidImage();
      hasXmp = true;
    } else {
      throw invalidImage();
    }
    offset = chunk.next;
  }

  if (!image) throw invalidImage();
  if (hasIccp !== ((canvas.flags & 0x20) !== 0) ||
      hasExif !== ((canvas.flags & 0x08) !== 0) ||
      hasXmp !== ((canvas.flags & 0x04) !== 0)) {
    throw invalidImage();
  }
  if (canvas.flags & 0x10) {
    if (image.id === 'VP8 ' && !alpha) throw invalidImage();
    if (image.id === 'VP8L' && alpha) throw invalidImage();
  } else if (alpha) {
    throw invalidImage();
  }

  const dimensions = image.id === 'VP8 '
    ? parseVp8(image.data, limits)
    : parseVp8l(image.data, limits);
  if (dimensions.width !== canvas.width || dimensions.height !== canvas.height) {
    throw invalidImage('Размеры изображения не совпадают с размерами холста WebP.');
  }
  return dimensions;
}

async function directoryBytes(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return 0;
    throw error;
  }
  let total = 0;
  for (const entry of entries) {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      total += await directoryBytes(entryPath);
    } else if (entry.isFile()) {
      try {
        total += (await stat(entryPath)).size;
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }
  }
  return total;
}

export function createImageStore({
  assetDirectory,
  uploadDirectory = join(assetDirectory, 'uploads'),
  limits: limitOverrides,
}) {
  const limits = resolveImageLimits(limitOverrides);
  return {
    limits,

    async usageBytes() {
      return directoryBytes(uploadDirectory);
    },

    rootFor(fileKey) {
      return isManagedImageKey(fileKey) ? uploadDirectory : assetDirectory;
    },

    async save(buffer) {
      if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > limits.maxOutputBytes) {
        throw new Error('Refusing to store an image outside output limits.');
      }
      const fileKey = `upload-${randomUUID()}.webp`;
      const finalPath = join(uploadDirectory, fileKey);
      const tempPath = join(uploadDirectory, `.tmp-${randomUUID()}`);
      await mkdir(uploadDirectory, { recursive: true });
      try {
        await writeFile(tempPath, buffer, { flag: 'wx' });
        await rename(tempPath, finalPath);
      } catch (error) {
        await unlink(tempPath).catch(() => {});
        throw error;
      }
      return { fileKey };
    },

    async remove(fileKey) {
      if (!isManagedImageKey(fileKey)) return false;
      await unlink(join(uploadDirectory, fileKey));
      return true;
    },

    // Startup reconciliation never deletes user files: only stale managed
    // uploads without DB references and stale temporary files are moved to
    // the quarantine subdirectory. Fresh files are skipped so an upload that
    // is still in progress (file renamed before its DB transaction commits)
    // cannot be quarantined. Missing files referenced by the DB are reported
    // for diagnostics and their rows are left intact.
    reconcile({ referencedKeys = [], now = Date.now(), logger = console } = {}) {
      const referenced = new Set([...referencedKeys].filter(isManagedImageKey));
      let entries = [];
      try {
        entries = readdirSync(uploadDirectory, { withFileTypes: true });
      } catch (error) {
        if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
      }
      const present = new Set();
      const quarantined = [];
      const skippedRecent = [];
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const name = entry.name;
        const managed = isManagedImageKey(name);
        const temporary = temporaryImageName.test(name);
        if (!managed && !temporary) continue;
        if (managed && referenced.has(name)) {
          present.add(name);
          continue;
        }
        const sourcePath = join(uploadDirectory, name);
        let stats;
        try {
          stats = statSync(sourcePath);
        } catch (error) {
          if (error?.code === 'ENOENT') continue;
          throw error;
        }
        if (now - stats.mtimeMs < imageRecovery.orphanGraceMs) {
          skippedRecent.push(name);
          continue;
        }
        try {
          const quarantineRoot = join(uploadDirectory, imageRecovery.quarantineDirectory);
          mkdirSync(quarantineRoot, { recursive: true });
          renameSync(sourcePath, join(quarantineRoot, `${now}-${randomUUID()}-${name}`));
          quarantined.push(name);
        } catch (error) {
          logger?.error?.(`Не удалось переместить файл изображения в карантин (${name})`, error);
        }
      }
      const missingReferences = [...referenced].filter((key) => !present.has(key)).sort();
      if (missingReferences.length > 0) {
        logger?.error?.(
          `В БД есть ссылки на отсутствующие файлы изображений: ${missingReferences.join(', ')}`,
        );
      }
      return { quarantined, skippedRecent, missingReferences };
    },
  };
}
