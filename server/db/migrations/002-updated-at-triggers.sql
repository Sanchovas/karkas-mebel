CREATE TRIGGER categories_set_updated_at
AFTER UPDATE ON categories
FOR EACH ROW
WHEN NEW.updated_at IS OLD.updated_at
  AND (
    NEW.id IS NOT OLD.id OR
    NEW.slug IS NOT OLD.slug OR
    NEW.name IS NOT OLD.name OR
    NEW.position IS NOT OLD.position OR
    NEW.created_at IS NOT OLD.created_at
  )
BEGIN
  UPDATE categories
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER products_set_updated_at
AFTER UPDATE ON products
FOR EACH ROW
WHEN NEW.updated_at IS OLD.updated_at
  AND (
    NEW.id IS NOT OLD.id OR
    NEW.slug IS NOT OLD.slug OR
    NEW.category_id IS NOT OLD.category_id OR
    NEW.name IS NOT OLD.name OR
    NEW.description IS NOT OLD.description OR
    NEW.price_from IS NOT OLD.price_from OR
    NEW.width_mm IS NOT OLD.width_mm OR
    NEW.height_mm IS NOT OLD.height_mm OR
    NEW.depth_mm IS NOT OLD.depth_mm OR
    NEW.material_codes_json IS NOT OLD.material_codes_json OR
    NEW.estimate_preset_json IS NOT OLD.estimate_preset_json OR
    NEW.visible IS NOT OLD.visible OR
    NEW.created_at IS NOT OLD.created_at
  )
BEGIN
  UPDATE products
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER product_images_set_updated_at
AFTER UPDATE ON product_images
FOR EACH ROW
WHEN NEW.updated_at IS OLD.updated_at
  AND (
    NEW.id IS NOT OLD.id OR
    NEW.product_id IS NOT OLD.product_id OR
    NEW.file_key IS NOT OLD.file_key OR
    NEW.alt IS NOT OLD.alt OR
    NEW.width_px IS NOT OLD.width_px OR
    NEW.height_px IS NOT OLD.height_px OR
    NEW.position IS NOT OLD.position OR
    NEW.created_at IS NOT OLD.created_at
  )
BEGIN
  UPDATE product_images
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER product_specifications_set_updated_at
AFTER UPDATE ON product_specifications
FOR EACH ROW
WHEN NEW.updated_at IS OLD.updated_at
  AND (
    NEW.id IS NOT OLD.id OR
    NEW.product_id IS NOT OLD.product_id OR
    NEW.name IS NOT OLD.name OR
    NEW.value IS NOT OLD.value OR
    NEW.position IS NOT OLD.position OR
    NEW.created_at IS NOT OLD.created_at
  )
BEGIN
  UPDATE product_specifications
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER requests_set_updated_at
AFTER UPDATE ON requests
FOR EACH ROW
WHEN NEW.updated_at IS OLD.updated_at
  AND (
    NEW.id IS NOT OLD.id OR
    NEW.version IS NOT OLD.version OR
    NEW.topic IS NOT OLD.topic OR
    NEW.contact_kind IS NOT OLD.contact_kind OR
    NEW.contact_id IS NOT OLD.contact_id OR
    NEW.product_id IS NOT OLD.product_id OR
    NEW.product_snapshot_json IS NOT OLD.product_snapshot_json OR
    NEW.configuration_json IS NOT OLD.configuration_json OR
    NEW.calculation_json IS NOT OLD.calculation_json OR
    NEW.created_at IS NOT OLD.created_at
  )
BEGIN
  UPDATE requests
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;
