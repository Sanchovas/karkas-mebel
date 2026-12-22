export function catalogRepository(db) {
  const categories = db.prepare('SELECT id, slug, name FROM categories ORDER BY position, id');
  const published = db.prepare('SELECT * FROM products WHERE visible = 1 ORDER BY id');
  const bySlug = db.prepare('SELECT * FROM products WHERE visible = 1 AND slug = ?');
  const byId = db.prepare('SELECT * FROM products WHERE visible = 1 AND id = ?');
  const related = db.prepare(`
    SELECT * FROM products WHERE visible = 1 AND category_id = ? AND id != ?
    ORDER BY id LIMIT 3
  `);
  const images = db.prepare(`
    SELECT id, file_key, alt, width_px AS width, height_px AS height
    FROM product_images WHERE product_id = ? ORDER BY position
  `);
  const specifications = db.prepare(`
    SELECT name, value FROM product_specifications WHERE product_id = ? ORDER BY position
  `);
  const visibleImage = db.prepare(`
    SELECT 1
    FROM product_images
    JOIN products ON products.id = product_images.product_id
    WHERE product_images.file_key = ? AND products.visible = 1
    LIMIT 1
  `);

  function toProduct(row) {
    if (!row) return null;
    const { id, slug, name, description } = row;
    return {
      id, slug, name, description,
      categoryId: row.category_id,
      visible: Boolean(row.visible),
      createdAt: row.created_at,
      priceFrom: row.price_from,
      dimensions: { width: row.width_mm, height: row.height_mm, depth: row.depth_mm },
      materialCodes: JSON.parse(row.material_codes_json),
      ...(row.estimate_preset_json && { estimatePreset: JSON.parse(row.estimate_preset_json) }),
      specifications: specifications.all(id),
      images: images.all(id).map(({ file_key, ...image }) => ({
        ...image, src: `/catalog-images/${encodeURIComponent(file_key)}`,
      })),
    };
  }

  return {
    listCategories: () => categories.all(),
    listProducts: () => published.all().map(toProduct),
    findBySlug: (slug) => toProduct(bySlug.get(slug)),
    findById: (id) => toProduct(byId.get(id)),
    listRelated: (categoryId, id) => related.all(categoryId, id).map(toProduct),
    hasVisibleImage: (fileKey) => Boolean(visibleImage.get(fileKey)),
  };
}
