import assert from 'node:assert/strict';
import { utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { photoFrameHead } from '@hangover/shared';
import { allRows, getRow, run } from '../db/database.ts';
import { tempDir, testDatabase } from '../db/test-db.ts';
import { modules } from '../modules/index.ts';
import { deletePhoto, putPhoto } from '../modules/photos/photos.ts';
import { fileStore } from './files.ts';
import { ORPHAN_GRACE_MS, removeOrphanFiles } from './orphans.ts';
import { contextFor, NOW, seedPeople, seedWeekend } from './test-support.ts';

function setup(t: import('node:test').TestContext) {
  const db = testDatabase(t);
  const dir = tempDir(t, 'hangover-orphans-');
  const files = fileStore(dir);
  const put = (text: string, at: Date) => files.put(db, Buffer.from(text), 'image/png', at);
  const age = (name: string, at: Date) => utimesSync(path.join(dir, name), at, at);
  const names = () =>
    files
      .list()
      .map((f) => f.name)
      .sort();
  const later = new Date(NOW.getTime() + ORPHAN_GRACE_MS + 1000);
  return { db, dir, files, put, age, names, later };
}

test('N9 a file nobody names goes after the grace period, named and young ones stay', (t) => {
  const { db, files, put, age, names, later } = setup(t);
  const kept = put('kept', NOW);
  const orphan = put('orphan', NOW);
  const young = put('young', later);
  [kept, orphan, young].forEach((name) => age(name, name === young ? later : NOW));
  const named = () => [kept];

  assert.deepEqual(
    removeOrphanFiles({ db, files, now: NOW }, [named]),
    { removed: 0 },
    'inside the grace period',
  );
  assert.equal(names().length, 3);
  assert.deepEqual(removeOrphanFiles({ db, files, now: later }, [named]), { removed: 1 });
  assert.deepEqual(names(), [kept, young].sort());
  assert.equal(
    getRow(db, 'SELECT 1 FROM file WHERE sha256 = ?', orphan),
    undefined,
    'the row goes too',
  );
  assert.deepEqual(
    removeOrphanFiles({ db, files, now: later }, [named]),
    { removed: 0 },
    'a repeat changes nothing',
  );
});

test('N9 a file stored again counts from then, even if nobody named it for long', (t) => {
  const { db, files, put, later } = setup(t);
  // Picture search: a picture of an earlier shortlist comes again, its reference follows later.
  const again = put('picture', NOW);
  assert.equal(put('picture', later), again);
  assert.deepEqual(removeOrphanFiles({ db, files, now: later }, []), { removed: 0 });
  assert.ok(getRow(db, 'SELECT 1 FROM file WHERE sha256 = ?', again), 'the row stays');
  const muchLater = new Date(later.getTime() + ORPHAN_GRACE_MS + 1000);
  assert.deepEqual(removeOrphanFiles({ db, files, now: muchLater }, []), { removed: 1 });
});

test('N9 leftovers of uploads and files without a row go after the grace period', (t) => {
  const { db, dir, files, age, names, later } = setup(t);
  writeFileSync(path.join(dir, `${'a'.repeat(64)}.123.part`), 'half');
  writeFileSync(path.join(dir, 'b'.repeat(64)), 'no row');
  writeFileSync(path.join(dir, 'fresh.part'), 'now');
  age(`${'a'.repeat(64)}.123.part`, NOW);
  age('b'.repeat(64), NOW);
  age('fresh.part', later);
  assert.equal(removeOrphanFiles({ db, files, now: later }, []).removed, 2);
  assert.deepEqual(names(), ['fresh.part']);
});

test('N9 a file that a table still points to survives a module that forgot to report it', (t) => {
  const { db, files, put, names, later } = setup(t);
  const sha = put('document', NOW);
  const errors: string[] = [];
  const log = { error: (_: object, message: string) => void errors.push(message) };
  // Photo rows need a weekend and a person; the pragma of the test copy is off for this check only.
  run(db, 'PRAGMA foreign_keys = OFF');
  run(db, `INSERT INTO person (id, name, is_admin, created_at) VALUES ('p', 'P', 0, 'x')`);
  run(db, `INSERT INTO weekend (id, title, created_at, version) VALUES ('w', 'W', 'x', 1)`);
  run(db, 'PRAGMA foreign_keys = ON');
  run(
    db,
    `INSERT INTO photo (id, weekend_id, created_by, name, width, height, original_sha256, thumb_sha256, preview_sha256, created_at)
           VALUES ('f', 'w', 'p', '', 1, 1, ?, ?, ?, 'x')`,
    sha,
    sha,
    sha,
  );
  removeOrphanFiles({ db, files, now: later, log }, []);
  assert.deepEqual(names(), [sha], 'the foreign key keeps it');
  assert.deepEqual(errors, ['file is referenced but not reported']);
});

test('N9 every table that points to a file is known here and reported by its module', (t) => {
  const { db } = setup(t);
  const tables = allRows<{ name: string }>(
    db,
    `SELECT name FROM sqlite_master WHERE type = 'table'`,
  );
  const pointing = tables
    .flatMap(({ name }) =>
      allRows<{ table: string; from: string }>(
        db,
        `SELECT "table", "from" FROM pragma_foreign_key_list('${name}')`,
      )
        .filter((fk) => fk.table === 'file')
        .map((fk) => `${name}.${fk.from}`),
    )
    .sort();
  // A module with a new table of files adds it here and reports its checksums with `fileReferences`
  // in modules/index.ts; without that the clean-up would take its files (N9).
  assert.deepEqual(pointing, [
    'destination_image.file_sha256',
    'expense_receipt.file_sha256',
    'photo.original_sha256',
    'photo.preview_sha256',
    'photo.thumb_sha256',
    'program_document.file_sha256',
  ]);
  assert.deepEqual(
    modules
      .filter((m) => m.fileReferences)
      .map((m) => m.name)
      .sort(),
    ['destination', 'expenses', 'photos', 'program'],
  );
});

test('N9 the files of a deleted photo are gone within an hour, after the grace period and a job run', (t) => {
  const { db, files, names } = setup(t);
  const people = seedPeople(db);
  const weekendId = seedWeekend(contextFor(db, people.admin), people);
  // Photos are accepted from the first day of the weekend on (F8.5).
  const uploadedAt = new Date('2027-09-23T10:00:00.000Z');
  const as = (now: Date) => contextFor(db, people.participant, { files, now, today: '2027-09-23' });
  const webp = (text: string) =>
    Buffer.concat([Buffer.from('RIFF\u0001\u0002\u0003\u0004WEBPVP8 '), Buffer.from(text)]);
  const original = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('photo')]);
  const frame = Buffer.concat([
    ...photoFrameHead({ width: 4000, height: 3000, name: 'IMG_0001.JPG' }, webp('t'), webp('p')),
    original,
  ]);
  const photo = putPhoto(as(uploadedAt), weekendId, frame).photos[0]!;
  assert.equal(names().length, 3, 'original and two previews');
  deletePhoto(as(uploadedAt), weekendId, photo.id);

  const references = modules.flatMap((m) => (m.fileReferences ? [m.fileReferences] : []));
  const jobAt = (ms: number) =>
    removeOrphanFiles({ db, files, now: new Date(uploadedAt.getTime() + ms) }, references);
  assert.deepEqual(jobAt(ORPHAN_GRACE_MS - 1000), { removed: 0 }, 'inside the grace period');
  assert.equal(names().length, 3);
  // The job runs every minute (jobs/scheduler.ts): the last run that may still find the files
  // inside the grace period is followed by one a minute later, which removes them.
  const JOB_INTERVAL_MS = 60_000;
  assert.ok(ORPHAN_GRACE_MS + JOB_INTERVAL_MS <= 60 * 60_000, 'at most an hour in the worst case');
  assert.deepEqual(jobAt(ORPHAN_GRACE_MS - 1000 + JOB_INTERVAL_MS), { removed: 3 });
  assert.deepEqual(names(), []);
});
