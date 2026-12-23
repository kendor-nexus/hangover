import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { getRow, openDatabase, transaction } from './database.ts';

const TEMP_VARIABLES = ['TMP', 'TEMP', 'TMPDIR', 'SQLITE_TMPDIR'] as const;

test('H1 SQLite keeps its temporary data in memory', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hangover-db-'));
  const db = openDatabase(path.join(dir, 'test.db'));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  // 2 = MEMORY; the image has no writable folder for temporary files besides /data.
  assert.equal(getRow<{ temp_store: number }>(db, 'PRAGMA temp_store')?.temp_store, 2);
});

test('H1 a large statement and VACUUM work without a temporary folder', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hangover-db-'));
  const db = openDatabase(path.join(dir, 'test.db'));
  const saved = Object.fromEntries(TEMP_VARIABLES.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const name of TEMP_VARIABLES) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.exec(
    'CREATE TABLE row_item (id INTEGER PRIMARY KEY, body TEXT NOT NULL CHECK (length(body) > 0)) STRICT',
  );
  transaction(db, () => {
    const insert = db.prepare('INSERT INTO row_item (body) VALUES (?)');
    for (let i = 0; i < 8000; i += 1) insert.run('x'.repeat(400));
  });

  // Stands for the read-only root of the container. Windows reads the folder on every temporary
  // file and fails without it; Linux falls back to /tmp, there the first test carries the proof.
  const missing = path.join(dir, 'missing');
  for (const name of TEMP_VARIABLES) process.env[name] = missing;

  // An update of many rows inside a transaction keeps a statement journal beyond 64 KB.
  transaction(db, () => {
    db.exec("UPDATE row_item SET body = 'y' WHERE id = 1");
    db.exec("UPDATE row_item SET body = body || 'z'");
  });
  // VACUUM rebuilds the file through a temporary database once it passes the page cache (2 MB).
  db.exec('VACUUM');
  assert.equal(getRow<{ n: number }>(db, 'SELECT count(*) AS n FROM row_item')?.n, 8000);
});
