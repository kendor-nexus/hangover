import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { writeBackup } from '../../core/backup.ts';
import { allRows, getRow, openDatabase } from '../../db/database.ts';
import { castBallot } from './rounds.ts';
import { setPreview, takeShortlist } from './shortlist.ts';
import { firstDestinations, setup } from './testing.ts';
import { findingOf } from './view.ts';

test('F4.8, N2: the backup holds no vote of a running round, in no page of the file', (t) => {
  const s = setup(t);
  const organizer = s.as(s.people.organizer);
  setPreview(organizer, s.weekendId, firstDestinations(4));
  takeShortlist(organizer, s.weekendId, true);
  const round = findingOf(organizer, s.weekendId).rounds.at(-1)!;
  // Two of three voters answer, so the round keeps running with their votes (F4.16).
  for (const actor of [s.people.organizer, s.people.participant]) {
    castBallot(s.as(actor), s.weekendId, round.id, {
      answers: Object.fromEntries(round.entries.map((e, i) => [e.destinationId, i % 2 === 0])),
    });
  }
  const votes = allRows<{ round_id: string; person_id: string; destination_id: string }>(
    s.db,
    'SELECT round_id, person_id, destination_id FROM vote',
  );
  assert.ok(votes.length >= 8, 'the running round has votes');

  // Precondition: the live file really contains them, so the search below is not empty.
  s.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const dbFile = getRow<{ file: string }>(
    s.db,
    "SELECT file FROM pragma_database_list WHERE name = 'main'",
  )!.file;
  const key = (v: (typeof votes)[number]) =>
    Buffer.from(v.round_id + v.person_id + v.destination_id);
  const live = readFileSync(dbFile);
  assert.ok(
    votes.every((v) => live.includes(key(v))),
    'votes stand in the live file',
  );

  const dir = mkdtempSync(path.join(tmpdir(), 'hangover-backup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = writeBackup(s.db, dir, '2027-03-01');
  const bytes = readFileSync(file);
  for (const v of votes) assert.equal(bytes.includes(key(v)), false, 'vote found in the backup');

  const copy = openDatabase(file);
  assert.equal((copy.prepare('SELECT COUNT(*) AS n FROM vote').get() as { n: number }).n, 0);
  // The rest is kept: the round itself, who may vote, the persons.
  assert.equal(
    (copy.prepare('SELECT COUNT(*) AS n FROM vote_round').get() as { n: number }).n,
    allRows(s.db, 'SELECT 1 FROM vote_round').length,
  );
  assert.equal((copy.prepare('SELECT COUNT(*) AS n FROM round_voter').get() as { n: number }).n, 3);
  assert.equal(
    (copy.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check,
    'ok',
  );
  copy.close();
  // The live database keeps its votes.
  assert.equal(getRow<{ n: number }>(s.db, 'SELECT COUNT(*) AS n FROM vote')!.n, votes.length);
});
