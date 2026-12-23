import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '../../db/database.ts';
import { MIGRATIONS_DIR, migrate, readMigrations } from '../../db/migrate.ts';

test('F7.6, F7.7: migration 0080 keeps every rate in billionths and drops the column in millionths', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'hangover-rates-'));
  const db = openDatabase(path.join(root, 'test.db'));
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const all = readMigrations(MIGRATIONS_DIR);
  migrate(
    db,
    all.filter((m) => m.name < '0080'),
  );
  db.exec(`INSERT INTO weekend (id, title, created_at) VALUES ('w', 'Weekend', 't')`);
  // As v0.7.0 writes them; the trigger of 0074 fills the billionths of the one in millionths only.
  db.exec(`INSERT INTO expense_rate (weekend_id, currency, rate, rate_billionths, rate_date, updated_at)
    VALUES ('w', 'IDR', 47, 46805, NULL, 't'), ('w', 'EUR', 935412, 935412345, '2026-12-14', 't')`);
  db.exec(`INSERT INTO expense_rate (weekend_id, currency, rate, rate_date, updated_at)
    VALUES ('w', 'KRW', 650, '2026-12-14', 't')`);
  const rows = () =>
    db
      .prepare(
        'SELECT weekend_id, currency, rate_billionths, rate_date, updated_at FROM expense_rate ORDER BY currency',
      )
      .all()
      .map((r) => ({ ...r }));
  const before = rows();
  assert.equal(before.length, 3);

  assert.deepEqual(migrate(db, all), [...all.filter((m) => m.name >= '0080').map((m) => m.name)]);
  assert.deepEqual(rows(), before);
  assert.deepEqual(
    before.map((r) => [r.currency, r.rate_billionths]),
    [
      ['EUR', 935_412_345],
      ['IDR', 46_805],
      ['KRW', 650_000],
    ],
  );
  const columns = db
    .prepare(`SELECT name, "notnull" AS required FROM pragma_table_info('expense_rate')`)
    .all()
    .map((c) => [c.name, c.required]);
  assert.deepEqual(columns, [
    ['weekend_id', 1],
    ['currency', 1],
    ['rate_billionths', 1],
    ['rate_date', 0],
    ['updated_at', 1],
  ]);
  assert.deepEqual(
    db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'expense_rate'`,
      )
      .all(),
    [],
  );
  // The primary key and the check survive the rebuild.
  assert.throws(() =>
    db.exec(`INSERT INTO expense_rate (weekend_id, currency, rate_billionths, rate_date, updated_at)
      VALUES ('w', 'IDR', 1, NULL, 't')`),
  );
  assert.throws(() =>
    db.exec(`INSERT INTO expense_rate (weekend_id, currency, rate_billionths, rate_date, updated_at)
      VALUES ('w', 'USD', 0, NULL, 't')`),
  );
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
