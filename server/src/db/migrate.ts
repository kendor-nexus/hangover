import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Database } from './database.ts';

/** Numbered SQL files; the server bundle carries them next to main.js (server/vite.config.ts). */
export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

/** Old file names of the seven migrations renamed to English in v0.7.0, with their new names. */
const RENAMED: [string, string][] = [
  ['0002-termin.sql', '0002-dates.sql'],
  ['0003-zusagen.sql', '0003-responses.sql'],
  ['0005-ziel.sql', '0005-destination.sql'],
  ['0020-programm.sql', '0020-program.sql'],
  ['0030-ausgaben.sql', '0030-expenses.sql'],
  ['0040-fotos.sql', '0040-photos.sql'],
  ['0074-kurse-milliardstel.sql', '0074-rates-billionths.sql'],
];

const FILE_NAME = /^\d{4}-[a-z0-9-]+\.sql$/;

export type Migration = {
  name: string;
  sql: string;
  checksum: string;
};

export function readMigrations(dir: string = MIGRATIONS_DIR): Migration[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => {
      if (!FILE_NAME.test(name)) {
        throw new Error(`Migration file name must look like 0001-topic.sql: ${name}`);
      }
      const sql = readFileSync(path.join(dir, name), 'utf8');
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
    });
}

/**
 * Applies every migration not applied yet, each in its own transaction, and returns their names.
 * A changed migration stops the start; applied migrations the code does not know are skipped,
 * so the previous version still starts after a rollback (docs/04-impl.md, Persistence).
 */
export function migrate(db: Database, migrations: Migration[] = readMigrations()): string[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migration (
    name TEXT PRIMARY KEY,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL
  ) STRICT`);
  // One-time switch in v0.7.0: the renamed files keep their bytes, so their checksums stay valid.
  // Renaming and checking share one transaction: a changed migration leaves the old names, and v0.6
  // still starts. After a successful switch, v0.6 no longer starts, as it would apply the old names
  // again (docs/04-impl.md, Persistence).
  const rename = db.prepare('UPDATE schema_migration SET name = ? WHERE name = ?');
  db.exec('BEGIN IMMEDIATE');
  let applied: Map<string, string>;
  try {
    for (const [from, to] of RENAMED) rename.run(to, from);
    applied = new Map(
      db
        .prepare('SELECT name, checksum FROM schema_migration')
        .all()
        .map((row) => [String(row.name), String(row.checksum)]),
    );
    for (const migration of migrations) {
      const checksum = applied.get(migration.name);
      if (checksum !== undefined && checksum !== migration.checksum) {
        throw new Error(`Migration ${migration.name} changed after it was applied`);
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  const insert = db.prepare(
    'INSERT INTO schema_migration (name, checksum, applied_at) VALUES (?, ?, ?)',
  );
  const done: string[] = [];
  for (const migration of migrations) {
    if (applied.has(migration.name)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.sql);
      insert.run(migration.name, migration.checksum, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${migration.name} failed`, { cause: error });
    }
    done.push(migration.name);
  }
  return done;
}
