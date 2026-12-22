CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  category_id TEXT NOT NULL REFERENCES categories (id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  price_from INTEGER NOT NULL CHECK (price_from BETWEEN 0 AND 9007199254740991),
  width_mm INTEGER NOT NULL CHECK (width_mm > 0),
  height_mm INTEGER NOT NULL CHECK (height_mm > 0),
  depth_mm INTEGER NOT NULL CHECK (depth_mm > 0),
  material_codes_json TEXT NOT NULL CHECK (json_type(material_codes_json) = 'array'),
  estimate_preset_json TEXT CHECK (json_type(estimate_preset_json) = 'object'),
  visible INTEGER NOT NULL DEFAULT 0 CHECK (visible IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX products_by_category ON products (category_id, visible);

CREATE TABLE product_images (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  file_key TEXT NOT NULL,
  alt TEXT NOT NULL,
  width_px INTEGER NOT NULL CHECK (width_px > 0),
  height_px INTEGER NOT NULL CHECK (height_px > 0),
  position INTEGER NOT NULL CHECK (position >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (product_id, position)
) STRICT;

CREATE TABLE product_specifications (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (product_id, position)
) STRICT;

CREATE TABLE requests (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL CHECK (version = 1),
  topic TEXT NOT NULL CHECK (topic IN ('measurement', 'estimate', 'project')),
  contact_kind TEXT NOT NULL CHECK (contact_kind = 'test'),
  contact_id TEXT NOT NULL CHECK (contact_id = 'preview@example.invalid'),
  product_id TEXT REFERENCES products (id) ON DELETE SET NULL,
  product_snapshot_json TEXT CHECK (json_type(product_snapshot_json) = 'object'),
  configuration_json TEXT CHECK (json_type(configuration_json) = 'object'),
  calculation_json TEXT CHECK (json_type(calculation_json) = 'object'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX requests_by_product ON requests (product_id);

CREATE TABLE seed_runs (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
