import { readDemo, subscribeDemo } from './demo-store.js';

const bundledImages = import.meta.glob('../../assets/project-*.webp', { eager: true, import: 'default' });
const imageUrls = new Map();

export function demoImage({ blob, src, ...image }) {
  if (!blob) return { ...image, src: bundledImages[`../../assets/${src}`] };
  if (!imageUrls.has(image.id)) imageUrls.set(image.id, URL.createObjectURL(blob));
  return { ...image, src: imageUrls.get(image.id) };
}

export function demoProduct(product) {
  return { ...product, images: product.images.map(demoImage) };
}

subscribeDemo((change) => {
  if (change === 'requests' || imageUrls.size === 0) return;
  // Capture the URLs to check before reading, so newer uploads cannot be revoked by this read.
  const urls = [...imageUrls];
  readDemo(({ products }) => {
    const ids = new Set(products.flatMap(({ images }) => images.map(({ id }) => id)));
    for (const [id, url] of urls) {
      if (!ids.has(id) && imageUrls.get(id) === url) {
        URL.revokeObjectURL(url);
        imageUrls.delete(id);
      }
    }
  }).catch(() => {
    // Keep active URLs if local storage is temporarily unavailable.
  });
});
