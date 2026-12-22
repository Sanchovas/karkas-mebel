import { categories, products } from '../../src/data/catalog-seed.js';

const seedId = 'demo-catalog-v1';

// Called inside the initialization transaction, so the marker and all inserts commit together.
export function seedDatabase(db) {
  if (db.prepare('SELECT id FROM seed_runs WHERE id = ?').get(seedId)) return;

  const addCategory = db.prepare('INSERT INTO categories (id, slug, name, position) VALUES (?, ?, ?, ?)');
  const addProduct = db.prepare(`
    INSERT INTO products (
      id, slug, category_id, name, description, price_from, width_mm, height_mm, depth_mm,
      material_codes_json, estimate_preset_json, visible, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const addImage = db.prepare(`
    INSERT INTO product_images (id, product_id, file_key, alt, width_px, height_px, position)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const addSpecification = db.prepare(`
    INSERT INTO product_specifications (id, product_id, name, value, position) VALUES (?, ?, ?, ?, ?)
  `);

  categories.forEach(({ id, slug, name }, position) => addCategory.run(id, slug, name, position));
  for (const product of products) {
    const { id, slug, categoryId, name, description, priceFrom, dimensions, materialCodes,
      estimatePreset, visible, createdAt, images, specifications } = product;
    addProduct.run(id, slug, categoryId, name, description, priceFrom,
      dimensions.width, dimensions.height, dimensions.depth, JSON.stringify(materialCodes),
      estimatePreset ? JSON.stringify(estimatePreset) : null, Number(visible), createdAt);
    images.forEach((image, position) => {
      addImage.run(image.id, id, image.src, image.alt, image.width, image.height, position);
    });
    specifications.forEach(({ name, value }, position) => {
      addSpecification.run(`${id}-spec-${position + 1}`, id, name, value, position);
    });
  }
  db.prepare('INSERT INTO seed_runs (id) VALUES (?)').run(seedId);
}
