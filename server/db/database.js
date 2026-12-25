import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { seedDatabase } from './seed.js';

const migrationsDirectory = new URL('./migrations/', import.meta.url);

export function initializeDatabase(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ) STRICT`);
    const isApplied = db.prepare('SELECT filename FROM schema_migrations WHERE filename = ?');
    const record = db.prepare('INSERT INTO schema_migrations (filename) VALUES (?)');
    for (const filename of readdirSync(migrationsDirectory).filter((name) => name.endsWith('.sql')).sort()) {
      if (isApplied.get(filename)) continue;
      db.exec(readFileSync(new URL(filename, migrationsDirectory), 'utf8'));
      record.run(filename);
    }
    seedDatabase(db);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function withTransaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback failures so the original error is preserved.
    }
    throw error;
  }
}

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { enableForeignKeyConstraints: true, timeout: 5000 });
  try {
    initializeDatabase(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
