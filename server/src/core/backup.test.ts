import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { tempDir, testDatabase } from '../db/test-db.ts';
import type { Database } from '../db/database.ts';
import { backupJob, BACKUP_DAYS, isBackupStale, listBackups, writeBackup } from './backup.ts';
import { fileStore } from './files.ts';
import { addPerson, signInAdmin, testApp } from '../test-app.ts';

const log = { error: () => {}, info: () => {} };
const folder = (t: TestContext) => tempDir(t, 'hangover-backups-');

function runJob(db: Database, dir: string, iso: string) {
  backupJob(dir)({
    db,
    now: new Date(iso),
    timeZone: 'Europe/Zurich',
    progress: [],
    files: fileStore(null),
    external: undefined as never,
    log,
  });
}

test('N2 the daily backup comes once a day from 03:30 local time, 14 days stay', (t) => {
  const db = testDatabase(t);
  const dir = path.join(folder(t), 'backups');
  // 03:29 in Zurich in winter is 02:29 UTC: too early.
  runJob(db, dir, '2027-03-01T02:29:00Z');
  assert.deepEqual(listBackups(dir), []);
  runJob(db, dir, '2027-03-01T02:30:00Z');
  runJob(db, dir, '2027-03-01T10:00:00Z');
  assert.deepEqual(
    listBackups(dir).map((b) => b.day),
    ['2027-03-01'],
  );
  // Summer time: 03:30 in Zurich is 01:30 UTC.
  runJob(db, dir, '2027-07-01T01:29:00Z');
  assert.deepEqual(
    listBackups(dir).map((b) => b.day),
    ['2027-03-01'],
  );
  runJob(db, dir, '2027-07-01T01:30:00Z');
  // The backup of March is older than 14 days by then.
  assert.deepEqual(
    listBackups(dir).map((b) => b.day),
    ['2027-07-01'],
  );
  // 20 more days: only the newest 14 remain, no partial file stays behind.
  for (let day = 2; day <= 21; day += 1) {
    runJob(db, dir, `2027-08-${String(day).padStart(2, '0')}T12:00:00Z`);
  }
  const kept = listBackups(dir).map((b) => b.day);
  assert.equal(kept.length, BACKUP_DAYS);
  assert.equal(kept[0], '2027-08-21');
  assert.equal(kept.at(-1), '2027-08-08');
  assert.equal(readdirSync(dir).filter((n) => !n.endsWith('.db')).length, 0);
});

async function appWith(t: TestContext) {
  const { app, db, backupDir } = await testApp(t, { version: '1.2.3', files: true, backups: true });
  const admin = await signInAdmin(app, db);
  const member = (await addPerson(app, admin, 'Pöl')).cookie;
  return { app, db, admin, member, backupDir };
}

test('N2 the endpoints give the last backup and the directory of the files, only to the administrator', async (t) => {
  const { app, db, admin, member, backupDir } = await appWith(t);
  const get = (url: string, cookie?: string) =>
    app.inject({ url, headers: cookie ? { cookie } : {} });
  for (const url of [
    '/api/backup',
    '/api/backup/file',
    '/api/files',
    `/api/files/${'0'.repeat(64)}`,
  ]) {
    assert.equal((await get(url)).statusCode, 401, `${url} without sign-in`);
    assert.equal((await get(url, member)).statusCode, 403, `${url} as participant`);
  }
  // No backup yet.
  assert.equal((await get('/api/backup', admin)).statusCode, 404);
  assert.equal((await get('/api/backup/file', admin)).statusCode, 404);

  runJob(db, backupDir, '2027-03-01T10:00:00Z');
  runJob(db, backupDir, '2027-03-02T10:00:00Z');
  const info = (await get('/api/backup', admin)).json();
  assert.equal(info.name, 'hangover-2027-03-02.db');
  assert.equal(info.day, '2027-03-02');
  const file = await get('/api/backup/file', admin);
  assert.equal(file.statusCode, 200);
  assert.equal(file.headers['content-type'], 'application/vnd.sqlite3');
  assert.equal(file.rawPayload.length, info.size);
  assert.equal(file.rawPayload.subarray(0, 15).toString('latin1'), 'SQLite format 3');

  // Directory of the files, streamed as JSON; one file is fetched by its checksum.
  const filesDir = path.join(backupDir, '..', 'files');
  const bytes = Buffer.from('%PDF-1.4 hello');
  const store = fileStore(filesDir);
  const sha256 = store.put(db, bytes, 'application/pdf', new Date());
  assert.equal(sha256, createHash('sha256').update(bytes).digest('hex'));
  const list = await get('/api/files', admin);
  assert.equal(list.statusCode, 200);
  assert.match(String(list.headers['content-type']), /^application\/json/);
  assert.deepEqual(list.json(), {
    files: [{ sha256, type: 'application/pdf', size: bytes.length }],
  });
  const one = await get(`/api/files/${sha256}`, admin);
  assert.equal(one.statusCode, 200);
  assert.equal(one.headers['content-type'], 'application/pdf');
  assert.deepEqual(one.rawPayload, bytes);
  assert.equal((await get(`/api/files/${'a'.repeat(64)}`, admin)).statusCode, 404);
  assert.equal((await get('/api/files/..%2Fhangover.db', admin)).statusCode, 404);
  assert.equal(existsSync(path.join(filesDir, sha256)), true);
  writeFileSync(path.join(filesDir, 'x.part'), '');
  // Empty directory: still valid JSON.
  db.exec('DELETE FROM file');
  assert.deepEqual((await get('/api/files', admin)).json(), { files: [] });

  const docs = (await get('/api/docs', admin)).json();
  for (const p of ['/api/backup', '/api/backup/file', '/api/files', '/api/files/{sha256}']) {
    assert.ok(docs.paths[p]?.get, `${p} in /api/docs`);
  }
  assert.ok(docs.paths['/api/backup/file'].get.responses[200].content['application/vnd.sqlite3']);
});

test('N2 the backups are kept by date and leftover partial files are removed', (t) => {
  const db = testDatabase(t);
  const dir = path.join(folder(t), 'backups');
  runJob(db, dir, '2027-08-01T12:00:00Z');
  // The server stood still for ten days: the old backup is older than 14 days now, and a run
  // that was stopped left its partial copy behind.
  writeFileSync(path.join(dir, 'hangover-2027-08-05.db'), 'x');
  writeFileSync(path.join(dir, 'hangover-2027-08-10.db.4242.part'), 'x');
  writeFileSync(path.join(dir, 'notes.txt'), 'x');
  runJob(db, dir, '2027-08-20T12:00:00Z');
  assert.deepEqual(
    listBackups(dir).map((b) => b.day),
    ['2027-08-20'],
  );
  assert.deepEqual(readdirSync(dir).sort(), ['hangover-2027-08-20.db', 'notes.txt']);
  // Day 14 counts: a backup from 13 days earlier stays.
  writeFileSync(path.join(dir, 'hangover-2027-08-08.db'), 'x');
  runJob(db, dir, '2027-08-21T12:00:00Z');
  assert.deepEqual(
    listBackups(dir).map((b) => b.day),
    ['2027-08-21', '2027-08-20', '2027-08-08'],
  );
});

test('N2b the last backup is stale after more than two days, not before, and the API says so', async (t) => {
  const at = new Date('2027-03-03T10:00:00.000Z');
  assert.equal(isBackupStale('2027-03-01T10:00:00.000Z', at), false, 'exactly two days');
  assert.equal(isBackupStale('2027-03-01T09:59:59.999Z', at), true);
  assert.equal(isBackupStale('2027-03-03T03:30:00.000Z', at), false);

  const { app, db, admin, backupDir } = await appWith(t);
  const backup = () => app.inject({ url: '/api/backup', headers: { cookie: admin } });
  const now = new Date();
  const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  writeBackup(db, backupDir, dayOf(now.getTime()));
  const [today] = listBackups(backupDir);
  assert.ok(today);
  assert.equal((await backup()).json().stale, false, 'written just now');
  const old = new Date(now.getTime() - 49 * 3_600_000);
  utimesSync(path.join(backupDir, today.name), old, old);
  assert.equal((await backup()).json().stale, true, 'written 49 hours ago');
  // Copied back with a new mtime, a backup of five days ago is still old.
  rmSync(path.join(backupDir, today.name));
  writeBackup(db, backupDir, dayOf(now.getTime() - 5 * 86_400_000));
  const [copied] = listBackups(backupDir);
  utimesSync(path.join(backupDir, copied!.name), now, now);
  assert.equal((await backup()).json().stale, true, 'old backup with a new mtime');
});
