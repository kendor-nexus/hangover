import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { openDatabase, type Database } from './database.ts';
import { migrate } from './migrate.ts';

/** Store tests: own migrated database file in a throwaway folder (docs/04-impl.md, Tests in the code). */
export function testDatabase(t: TestContext): Database {
  const dir = mkdtempSync(path.join(tmpdir(), 'hangover-store-'));
  const db = openDatabase(path.join(dir, 'test.db'));
  migrate(db);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

/** Throwaway folder, removed after the test. */
export function tempDir(t: TestContext, prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
