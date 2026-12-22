export function requestRepository(db) {
  const insert = db.prepare(`
    INSERT INTO requests (
      id, version, topic, contact_kind, contact_id, product_id, product_snapshot_json,
      configuration_json, calculation_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const json = (value) => value === null ? null : JSON.stringify(value);

  return {
    insert({ id, version, topic, contact, product, configuration, calculation, createdAt }) {
      insert.run(id, version, topic, contact.kind, contact.id, product?.id ?? null,
        json(product), json(configuration), json(calculation), createdAt, createdAt);
    },
  };
}
