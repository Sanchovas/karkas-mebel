import { randomUUID } from 'node:crypto';
import { withTransaction } from './database.js';

export function adminCatalogRepository(db) {
  const categoryList = db.prepare(`
    SELECT c.id, c.slug, c.name, c.position, COUNT(p.id) AS product_count
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id
    GROUP BY c.id
    ORDER BY c.position, c.id
  `);
  const categoryById = db.prepare(`
    SELECT c.id, c.slug, c.name, c.position, COUNT(p.id) AS product_count
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id
    WHERE c.id = ?
    GROUP BY c.id
  `);
  const categoryIds = db.prepare('SELECT id FROM categories ORDER BY position, id');
  const categorySlugOwner = db.prepare('SELECT id FROM categories WHERE slug = ?');
  const categoryHasProducts = db.prepare('SELECT 1 FROM products WHERE category_id = ? LIMIT 1');
  const categoryNextPosition = db.prepare('SELECT COALESCE(MAX(position) + 1, 0) AS next FROM categories');
  const insertCategoryRow = db.prepare(
    'INSERT INTO categories (id, slug, name, position) VALUES (?, ?, ?, ?)',
  );
  const updateCategoryRow = db.prepare('UPDATE categories SET name = ?, slug = ? WHERE id = ?');
  const updateCategoryPositionRow = db.prepare('UPDATE categories SET position = ? WHERE id = ?');
  const deleteCategoryRow = db.prepare('DELETE FROM categories WHERE id = ?');

  const productRows = db.prepare('SELECT * FROM products ORDER BY created_at DESC, id');
  const productById = db.prepare('SELECT * FROM products WHERE id = ?');
  const productSlugOwner = db.prepare('SELECT id FROM products WHERE slug = ?');
  const insertProductRow = db.prepare(`
    INSERT INTO products (
      id, slug, category_id, name, description, price_from, width_mm, height_mm, depth_mm,
      material_codes_json, estimate_preset_json, visible
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
  `);
  const updateProductRow = db.prepare(`
    UPDATE products
    SET slug = ?, category_id = ?, name = ?, description = ?, price_from = ?,
        width_mm = ?, height_mm = ?, depth_mm = ?, material_codes_json = ?, visible = ?
    WHERE id = ?
  `);
  const deleteProductRow = db.prepare('DELETE FROM products WHERE id = ?');

  const imageRows = db.prepare(`
    SELECT id, file_key, alt, width_px AS width, height_px AS height
    FROM product_images WHERE product_id = ? ORDER BY position, id
  `);
  const imageByProduct = db.prepare(
    'SELECT file_key FROM product_images WHERE product_id = ? AND id = ?',
  );
  const imageRecord = db.prepare(`
    SELECT id, file_key, alt, width_px AS width, height_px AS height, position
    FROM product_images WHERE product_id = ? AND id = ?
  `);
  const imageIds = db.prepare(
    'SELECT id FROM product_images WHERE product_id = ? ORDER BY position, id',
  );
  const imagePositions = db.prepare(
    'SELECT id, position FROM product_images WHERE product_id = ? ORDER BY id',
  );
  const imageCount = db.prepare(
    'SELECT COUNT(*) AS total FROM product_images WHERE product_id = ?',
  );
  const nextImagePosition = db.prepare(`
    SELECT COALESCE(MAX(position) + 1, 0) AS next
    FROM product_images WHERE product_id = ?
  `);
  const insertImageRow = db.prepare(`
    INSERT INTO product_images (id, product_id, file_key, alt, width_px, height_px, position)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const updateImageAltRow = db.prepare(
    'UPDATE product_images SET alt = ? WHERE product_id = ? AND id = ?',
  );
  const updateImagePositionRow = db.prepare(
    'UPDATE product_images SET position = ? WHERE product_id = ? AND id = ?',
  );
  const deleteImageRow = db.prepare('DELETE FROM product_images WHERE product_id = ? AND id = ?');
  const imageFileKeysByProduct = db.prepare(
    'SELECT DISTINCT file_key FROM product_images WHERE product_id = ?',
  );
  const imageFileReferenceCount = db.prepare(
    'SELECT COUNT(*) AS total FROM product_images WHERE file_key = ?',
  );
  const referencedImageFileKeys = db.prepare(
    'SELECT DISTINCT file_key FROM product_images',
  );
  const specificationRows = db.prepare(
    'SELECT name, value FROM product_specifications WHERE product_id = ? ORDER BY position, id',
  );
  const deleteSpecifications = db.prepare('DELETE FROM product_specifications WHERE product_id = ?');
  const insertSpecification = db.prepare(`
    INSERT INTO product_specifications (id, product_id, name, value, position)
    VALUES (?, ?, ?, ?, ?)
  `);

  const categoryCount = db.prepare('SELECT COUNT(*) AS total FROM categories');
  const productCounts = db.prepare(`
    SELECT COUNT(*) AS total, COALESCE(SUM(visible), 0) AS visible FROM products
  `);

  function toCategory(row) {
    if (!row) return null;
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      position: row.position,
      productCount: Number(row.product_count),
    };
  }

  function imageSrc(productId, imageId) {
    return `/api/admin/products/${encodeURIComponent(productId)}/images/${encodeURIComponent(imageId)}/content`;
  }

  function toImage(productId, { id, alt, width, height }) {
    return { id, alt, width, height, src: imageSrc(productId, id) };
  }

  function toProduct(row) {
    if (!row) return null;
    const id = row.id;
    return {
      id,
      slug: row.slug,
      categoryId: row.category_id,
      name: row.name,
      description: row.description,
      visible: Boolean(row.visible),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      priceFrom: row.price_from,
      dimensions: { width: row.width_mm, height: row.height_mm, depth: row.depth_mm },
      materialCodes: JSON.parse(row.material_codes_json),
      ...(row.estimate_preset_json && { estimatePreset: JSON.parse(row.estimate_preset_json) }),
      specifications: specificationRows.all(id).map(({ name, value }) => ({ name, value })),
      images: imageRows.all(id).map(({ file_key: _fileKey, ...image }) => toImage(id, image)),
    };
  }

  function setImagePositions(productId, ids) {
    const rows = imagePositions.all(productId);
    if (rows.length === 0) return;
    const offset = Math.max(...rows.map(({ position }) => position)) + rows.length + 1;
    for (const { id, position } of rows) {
      updateImagePositionRow.run(position + offset, productId, id);
    }
    ids.forEach((id, position) => updateImagePositionRow.run(position, productId, id));
  }

  return {
    transaction: (work) => withTransaction(db, work),
    listCategories: () => categoryList.all().map(toCategory),
    findCategory: (id) => toCategory(categoryById.get(id)),
    categoryExists: (id) => Boolean(categoryById.get(id)),
    categoryIds: () => categoryIds.all().map(({ id }) => id),
    categorySlugOwner: (slug) => categorySlugOwner.get(slug)?.id ?? null,
    categoryHasProducts: (id) => Boolean(categoryHasProducts.get(id)),
    nextCategoryPosition: () => categoryNextPosition.get().next,
    insertCategory: ({ id, slug, name, position }) => insertCategoryRow.run(id, slug, name, position),
    updateCategory: (id, { name, slug }) => updateCategoryRow.run(name, slug, id),
    setCategoryPosition: (id, position) => updateCategoryPositionRow.run(position, id),
    deleteCategory: (id) => deleteCategoryRow.run(id),

    listProducts: () => productRows.all().map(toProduct),
    findProduct: (id) => toProduct(productById.get(id)),
    productExists: (id) => Boolean(productById.get(id)),
    productSlugOwner: (slug) => productSlugOwner.get(slug)?.id ?? null,
    insertProduct: ({
      id, slug, categoryId, name, description, priceFrom, dimensions, materialCodes, visible,
    }) => insertProductRow.run(
      id, slug, categoryId, name, description, priceFrom,
      dimensions.width, dimensions.height, dimensions.depth,
      JSON.stringify(materialCodes), Number(visible),
    ),
    updateProduct: (id, {
      slug, categoryId, name, description, priceFrom, dimensions, materialCodes, visible,
    }) => updateProductRow.run(
      slug, categoryId, name, description, priceFrom,
      dimensions.width, dimensions.height, dimensions.depth,
      JSON.stringify(materialCodes), Number(visible), id,
    ),
    deleteProduct: (id) => deleteProductRow.run(id),
    replaceSpecifications: (productId, specifications) => {
      deleteSpecifications.run(productId);
      specifications.forEach(({ name, value }, position) => {
        insertSpecification.run(randomUUID(), productId, name, value, position);
      });
    },

    findImageFileKey: (productId, imageId) => imageByProduct.get(productId, imageId)?.file_key ?? null,
    countImages: (productId) => Number(imageCount.get(productId).total),
    nextImagePosition: (productId) => nextImagePosition.get(productId).next,
    listImages: (productId) => imageRows.all(productId)
      .map(({ file_key: _fileKey, ...image }) => toImage(productId, image)),
    listImageIds: (productId) => imageIds.all(productId).map(({ id }) => id),
    findImage: (productId, imageId) => {
      const row = imageRecord.get(productId, imageId);
      return row ? {
        id: row.id,
        fileKey: row.file_key,
        alt: row.alt,
        width: row.width,
        height: row.height,
        position: row.position,
      } : null;
    },
    getImage: (productId, imageId) => {
      const row = imageRecord.get(productId, imageId);
      return row ? toImage(productId, row) : null;
    },
    insertImage: ({ id, productId, fileKey, alt, width, height, position }) => {
      insertImageRow.run(id, productId, fileKey, alt, width, height, position);
    },
    updateImageAlt: (productId, imageId, alt) => updateImageAltRow.run(alt, productId, imageId),
    deleteImage: (productId, imageId) => deleteImageRow.run(productId, imageId),
    setImagePositions: (productId, ids) => {
      setImagePositions(productId, ids);
      return ids;
    },
    imageFileKeys: (productId) => imageFileKeysByProduct.all(productId).map(({ file_key }) => file_key),
    imageFileReferenceCount: (fileKey) => Number(imageFileReferenceCount.get(fileKey).total),
    referencedImageFileKeys: () => referencedImageFileKeys.all().map(({ file_key }) => file_key),

    overview: () => {
      const products = productCounts.get();
      const total = Number(products.total);
      const visible = Number(products.visible);
      return {
        categories: Number(categoryCount.get().total),
        products: total,
        visibleProducts: visible,
        hiddenProducts: total - visible,
      };
    },
  };
}
