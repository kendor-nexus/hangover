import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { allRows, openDatabase, run } from '../../db/database.ts';
import { migrate, readMigrations } from '../../db/migrate.ts';

test('B5 B6: rounds stored before the swap of the round kinds keep their meaning', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hangover-round-kinds-'));
  const db = openDatabase(path.join(dir, 'test.db'));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const all = readMigrations();
  migrate(
    db,
    all.filter((m) => m.name < '0079'),
  );
  run(db, "INSERT INTO weekend (id, title, created_at, version) VALUES ('w', 'W', 'x', 1)");
  // Old names: 'runoff' was the round before the final (B5), 'tiebreak' the tie for the win (B6).
  const round = (id: string, kind: string, startedAt: string) =>
    run(
      db,
      `INSERT INTO vote_round (id, weekend_id, kind, started_at, deadline, ended_at, ended_by)
       VALUES (?, 'w', ?, ?, ?, ?, 'deadline')`,
      id,
      kind,
      startedAt,
      startedAt,
      startedAt,
    );
  round('pre', 'preliminary', '2027-01-01');
  round('before-final', 'runoff', '2027-01-02');
  round('fin', 'final', '2027-01-03');
  round('tie-for-win', 'tiebreak', '2027-01-04');

  assert.deepEqual(
    migrate(
      db,
      all.filter((m) => m.name < '0080'),
    ),
    ['0079-swap-round-kinds.sql'],
  );

  const kinds = allRows<{ id: string; kind: string }>(
    db,
    'SELECT id, kind FROM vote_round ORDER BY started_at',
  ).map((row) => [row.id, row.kind]);
  assert.deepEqual(kinds, [
    ['pre', 'preliminary'],
    ['before-final', 'tiebreak'],
    ['fin', 'final'],
    ['tie-for-win', 'runoff'],
  ]);
});
