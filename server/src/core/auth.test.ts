import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testDatabase } from '../db/test-db.ts';
import type { Database } from '../db/database.ts';
import {
  authenticate,
  bootstrapAdmin,
  createInvite,
  expiredAccessJob,
  issueLoginCode,
  issueLoginCodeForInvite,
  readInvite,
  removeExpiredAccess,
  replaceAdminInvite,
  SESSION_DAYS,
  signInWithCode,
  signInWithInvite,
  signOut,
} from './auth.ts';
import { createKey } from './keys.ts';
import { contextFor, days, NOW, seedPeople } from './test-support.ts';

const count = (db: Database, table: string) =>
  Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);

test('first start: the administrator gets a link for the log only once', (t) => {
  const db = testDatabase(t);
  const first = bootstrapAdmin(db, NOW);
  assert.ok(first);
  assert.deepEqual(readInvite(db, first), { name: 'Administrator' });
  // Later starts write no link, also before he has signed in; the first one keeps working.
  assert.equal(bootstrapAdmin(db, days(1)), null);
  assert.equal(count(db, 'person'), 1);
  assert.ok(signInWithInvite(db, first, days(1)));
  assert.equal(bootstrapAdmin(db, days(2)), null);
});

test('admin-link: a new link for the first administrator locks his old link, devices and keys', (t) => {
  const db = testDatabase(t);
  assert.equal(replaceAdminInvite(db, NOW), null, 'nothing to replace without persons');
  const people = seedPeople(db);
  const old = createInvite(db, people.admin.personId, NOW);
  const device = signInWithInvite(db, old, NOW)!;
  const other = signInWithInvite(db, createInvite(db, people.participant.personId, NOW), NOW)!;
  for (const access of ['read', 'write'] as const) {
    createKey(contextFor(db, people.admin), { name: `KI ${access}`, access });
  }
  // A second administrator keeps his key.
  const second = { personId: people.organizer.personId, isAdmin: true };
  const kept = createKey(contextFor(db, second), { name: 'KI Renzo', access: 'write' });

  const replaced = replaceAdminInvite(db, days(1));
  assert.equal(replaced?.name, 'Administrator');
  assert.equal(replaced?.keys, 2);
  assert.deepEqual(
    db
      .prepare('SELECT id FROM api_key')
      .all()
      .map((row) => row.id),
    [kept.key.id],
  );
  assert.equal(readInvite(db, old), null);
  assert.equal(authenticate(db, device.token, days(1)), null);
  assert.equal(signInWithInvite(db, replaced!.token, days(1))?.person.isAdmin, true);
  assert.ok(authenticate(db, other.token, days(1)), 'other persons stay signed in');
});

test('F1.1: opening the link signs nobody in, "Sign in" does without a password', (t) => {
  const db = testDatabase(t);
  const token = bootstrapAdmin(db, NOW)!;
  assert.deepEqual(readInvite(db, token), { name: 'Administrator' });
  assert.equal(count(db, 'session'), 0, 'a link preview must not sign in');
  const first = signInWithInvite(db, token, NOW);
  const second = signInWithInvite(db, token, NOW);
  assert.ok(first && second, 'the same link signs in several devices');
  assert.equal(authenticate(db, first.token, NOW)?.actor.isAdmin, true);
  assert.equal(authenticate(db, second.token, NOW)?.person.name, 'Administrator');
  assert.equal(signInWithInvite(db, 'x'.repeat(43), NOW), null);
  assert.equal(authenticate(db, 'unknown', NOW), null);
});

test('F1.2: a session lasts 400 days and extends when used, written at most daily', (t) => {
  const db = testDatabase(t);
  const signIn = signInWithInvite(db, bootstrapAdmin(db, NOW)!, NOW)!;
  assert.equal(signIn.expiresAt, days(400).toISOString());

  const sameDay = authenticate(db, signIn.token, new Date(NOW.getTime() + 3_600_000));
  assert.ok(sameDay);
  assert.equal(sameDay.renewedUntil, null);

  const later = authenticate(db, signIn.token, days(399));
  assert.equal(later?.renewedUntil, days(799).toISOString());
  assert.ok(authenticate(db, signIn.token, days(798)), 'still valid 399 days after the last use');
  assert.equal(authenticate(db, signIn.token, days(1200)), null, 'expired after 400 days unused');

  signOut(db, signIn.token);
  assert.equal(authenticate(db, signIn.token, days(800)), null);
});

test('F1.4: a new link locks the old link and every device signed in with it', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const oldLink = createInvite(db, people.participant.personId, NOW);
  const phone = signInWithInvite(db, oldLink, NOW)!;
  const laptop = signInWithInvite(db, oldLink, NOW)!;
  const code = issueLoginCode(db, authenticate(db, phone.token, NOW)!, NOW);
  const homeScreen = signInWithCode(db, code.code, NOW)!;
  const pending = issueLoginCode(db, authenticate(db, laptop.token, NOW)!, NOW);
  const otherLink = createInvite(db, people.outsider.personId, NOW);
  const other = signInWithInvite(db, otherLink, NOW)!;

  const newLink = createInvite(db, people.participant.personId, days(1));

  assert.equal(readInvite(db, oldLink), null);
  assert.equal(signInWithInvite(db, oldLink, days(1)), null);
  for (const session of [phone, laptop, homeScreen]) {
    assert.equal(authenticate(db, session.token, days(1)), null);
  }
  assert.equal(signInWithCode(db, pending.code, days(1)), null);
  assert.ok(signInWithInvite(db, newLink, days(1)), 'the new link works');
  assert.ok(authenticate(db, other.token, days(1)), 'other persons stay signed in');
});

test('F1.5: a login code from a device or the invitation page signs in once', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const link = createInvite(db, people.participant.personId, NOW);
  const device = signInWithInvite(db, link, NOW)!;

  const fromDevice = issueLoginCode(db, authenticate(db, device.token, NOW)!, NOW);
  assert.match(fromDevice.code, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.equal(fromDevice.expiresAt, new Date(NOW.getTime() + 600_000).toISOString());
  const app = signInWithCode(db, fromDevice.code.toLowerCase(), NOW);
  assert.equal(app?.person.id, people.participant.personId);
  assert.equal(signInWithCode(db, fromDevice.code, NOW), null, 'a code works only once');

  const fromPage = issueLoginCodeForInvite(db, link, NOW);
  assert.ok(fromPage);
  assert.equal(signInWithCode(db, fromPage.code, NOW)?.person.id, people.participant.personId);
  assert.equal(issueLoginCodeForInvite(db, 'y'.repeat(43), NOW), null);
  assert.equal(signInWithCode(db, 'not a code', NOW), null);
});

test('F1.5: a login code expires after ten minutes', (t) => {
  const db = testDatabase(t);
  const link = bootstrapAdmin(db, NOW)!;
  const code = issueLoginCodeForInvite(db, link, NOW)!;
  assert.equal(signInWithCode(db, code.code, new Date(NOW.getTime() + 601_000)), null);
});

test('F1.5: a login code still signs in shortly before the ten minutes run out', (t) => {
  const db = testDatabase(t);
  const link = bootstrapAdmin(db, NOW)!;
  const code = issueLoginCodeForInvite(db, link, NOW)!;
  const late = new Date(NOW.getTime() + 599_000);
  assert.equal(signInWithCode(db, code.code, late)?.person.name, 'Administrator');
});

test('F1.7: expired sessions and login codes are deleted, valid ones stay', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const link = createInvite(db, people.participant.personId, NOW);
  const old = signInWithInvite(db, link, NOW)!;
  const later = days(10);
  const recent = signInWithInvite(db, link, later)!;
  // Issuing deletes the codes already expired, so the younger code comes first.
  issueLoginCodeForInvite(db, link, days(SESSION_DAYS));
  issueLoginCodeForInvite(db, createInvite(db, people.organizer.personId, NOW), NOW);
  const expiry = new Date(NOW.getTime() + SESSION_DAYS * 86_400_000);
  const sessionsBefore = count(db, 'session');

  assert.deepEqual(removeExpiredAccess(db, new Date(expiry.getTime() - 1)), {
    sessions: 0,
    codes: 1,
  });
  assert.deepEqual(removeExpiredAccess(db, expiry), { sessions: 2, codes: 0 });
  assert.equal(count(db, 'session'), sessionsBefore - 2, 'the administrator and the old one');
  assert.equal(authenticate(db, old.token, expiry), null);
  assert.ok(authenticate(db, recent.token, expiry), 'the younger session stays');
  assert.equal(count(db, 'login_code'), 1, 'the code of the day stays');
  assert.deepEqual(removeExpiredAccess(db, expiry), { sessions: 0, codes: 0 }, 'a repeat');
});

test('F1.7: the job runs every minute but deletes once a day', (t) => {
  const db = testDatabase(t);
  const link = bootstrapAdmin(db, NOW)!;
  const logged: object[] = [];
  const log = { info: (details: object) => void logged.push(details), error: () => {} };
  const env = contextFor(db, { personId: 'job', isAdmin: false });
  const job = expiredAccessJob();
  const at = (iso: string) => job({ ...env, log, now: new Date(iso) });
  // 23:58 in Zurich: the first run after the start deletes the expired code.
  issueLoginCodeForInvite(db, link, new Date('2027-03-01T22:00:00.000Z'));
  at('2027-03-01T22:58:00.000Z');
  assert.equal(count(db, 'login_code'), 0);
  // A code that expires during the day stays until the first minute of the next day.
  issueLoginCodeForInvite(db, link, new Date('2027-03-01T22:30:00.000Z'));
  at('2027-03-01T22:59:00.000Z');
  assert.equal(count(db, 'login_code'), 1, 'the same day: no second run');
  at('2027-03-01T23:00:00.000Z');
  assert.equal(count(db, 'login_code'), 0, 'midnight in Zurich: the next day');
  assert.deepEqual(logged, [
    { sessions: 0, codes: 1 },
    { sessions: 0, codes: 1 },
  ]);
});

test('F1.5: a new login code deletes the older ones of the person', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const link = createInvite(db, people.participant.personId, NOW);
  const older = issueLoginCodeForInvite(db, link, NOW)!;
  const newer = issueLoginCodeForInvite(db, link, NOW)!;
  const other = issueLoginCodeForInvite(db, createInvite(db, people.organizer.personId, NOW), NOW)!;
  assert.equal(signInWithCode(db, older.code, NOW), null, 'the older code is gone');
  assert.ok(signInWithCode(db, newer.code, NOW), 'the newer code works');
  assert.ok(signInWithCode(db, other.code, NOW), 'codes of other persons stay');
});
