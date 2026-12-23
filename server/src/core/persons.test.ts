import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testDatabase } from '../db/test-db.ts';
import {
  authenticate,
  issueLoginCode,
  readInvite,
  signInWithCode,
  signInWithInvite,
} from './auth.ts';
import { createPerson, listPersons, replaceInvite, updatePerson } from './persons.ts';
import { createWeekend } from './weekends.ts';
import { BASE_URL, contextFor, NOW, rejects, seedPeople, tokenOf } from './test-support.ts';

test('rights per role: only the administrator adds and renames persons and replaces links', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  for (const who of ['organizer', 'participant', 'outsider'] as const) {
    const ctx = contextFor(db, people[who]);
    rejects(() => createPerson(ctx, { name: 'Rasko', isAdmin: false }), 403, who);
    rejects(() => updatePerson(ctx, people.outsider.personId, { name: 'X' }), 403, who);
    rejects(() => replaceInvite(ctx, people.outsider.personId), 403, who);
  }
});

test('F2.12, F1.6: participants see the persons of their weekends, organizers and the administrator all with the number of devices', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  createWeekend(contextFor(db, people.admin), {
    title: 'Porto',
    startsOn: null,
    endsOn: null,
    destination: null,
    participants: [
      { personId: people.organizer.personId, role: 'organizer' },
      { personId: people.participant.personId, role: 'participant' },
    ],
  });
  const names = (who: keyof typeof people) =>
    listPersons(contextFor(db, people[who])).map((p) => p.name);
  assert.deepEqual(names('participant'), ['Pöl', 'Renzo']);
  assert.deepEqual(names('outsider'), ['Sandor'], 'without a weekend only himself');
  assert.deepEqual(names('organizer'), ['Administrator', 'Pöl', 'Renzo', 'Sandor']);
  const forParticipant = listPersons(contextFor(db, people.participant));
  assert.equal(forParticipant[0]?.devices, undefined);
  assert.equal(listPersons(contextFor(db, people.organizer))[0]?.devices, undefined);
  const forAdmin = listPersons(contextFor(db, people.admin));
  assert.deepEqual(
    forAdmin.map((p) => [p.name, p.devices, p.invited]),
    [
      ['Administrator', 1, true],
      ['Pöl', 0, true],
      ['Renzo', 0, true],
      ['Sandor', 0, true],
    ],
  );
  // Of the devices the administrator sees only their number (F1.6).
  assert.deepEqual(Object.keys(forAdmin[0]!).sort(), [
    'devices',
    'id',
    'invited',
    'isAdmin',
    'name',
  ]);
});

test('persons: a new person gets a link, names stay unique without regard to case', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const admin = contextFor(db, people.admin);
  const created = createPerson(admin, { name: ' Rasko ', isAdmin: false });
  assert.equal(created.person.name, 'Rasko');
  assert.ok(created.inviteUrl.startsWith(`${BASE_URL}/e#`));
  assert.deepEqual(readInvite(db, tokenOf(created.inviteUrl)), { name: 'Rasko' });
  rejects(() => createPerson(admin, { name: 'rasko', isAdmin: false }), 409, 'duplicate');
  rejects(() => updatePerson(admin, created.person.id, { name: 'PÖL' }), 409, 'rename to taken');
  assert.equal(updatePerson(admin, created.person.id, { name: 'Ravi' }).name, 'Ravi');
});

test('F1.4: replacing the link through the administrator locks the devices', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const admin = contextFor(db, people.admin);
  const first = replaceInvite(admin, people.participant.personId);
  const device = signInWithInvite(db, tokenOf(first), NOW)!;
  const laptop = signInWithInvite(db, tokenOf(first), NOW)!;
  const code = issueLoginCode(db, authenticate(db, device.token, NOW)!, NOW);
  const homeScreen = signInWithCode(db, code.code, NOW)!;
  const pending = issueLoginCode(db, authenticate(db, laptop.token, NOW)!, NOW);
  const second = replaceInvite(admin, people.participant.personId);
  assert.notEqual(second, first);
  // The person notices: every device is signed out, no open code signs in (F4.8).
  for (const session of [device, laptop, homeScreen]) {
    assert.equal(authenticate(db, session.token, NOW), null);
  }
  assert.equal(signInWithCode(db, pending.code, NOW), null);
  assert.equal(readInvite(db, tokenOf(first)), null);
  assert.deepEqual(readInvite(db, tokenOf(second)), { name: 'Pöl' });
});

test('persons: the last administrator keeps his flag', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const admin = contextFor(db, people.admin);
  rejects(() => updatePerson(admin, people.admin.personId, { isAdmin: false }), 409, 'last admin');
  updatePerson(admin, people.organizer.personId, { isAdmin: true });
  assert.equal(updatePerson(admin, people.admin.personId, { isAdmin: false }).isAdmin, false);
  rejects(() => updatePerson(admin, 'missing', { name: 'X' }), 404, 'unknown person');
});

test('F11.3, F11.4: the administrator flag is set with a session, never with a key, while renaming works with both', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const session = contextFor(db, people.admin);
  const key = contextFor(db, people.admin, { viaKey: true });
  const sandor = people.outsider.personId;
  for (const input of [
    { isAdmin: true },
    { isAdmin: false },
    { name: 'Sandor B.', isAdmin: true },
  ]) {
    rejects(() => updatePerson(key, sandor, input), 403, JSON.stringify(input));
  }
  assert.equal(
    listPersons(session).find((p) => p.id === sandor)?.isAdmin,
    false,
    'nothing changed',
  );
  assert.equal(updatePerson(key, sandor, { name: 'Sandor B.' }).name, 'Sandor B.');
  assert.equal(updatePerson(session, sandor, { isAdmin: true }).isAdmin, true);
});

test('F11.3, F11.4: a key cannot create an administrator, a session can', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const key = contextFor(db, people.admin, { viaKey: true });
  const names = () => listPersons(contextFor(db, people.admin)).map((p) => p.name);
  const before = names();
  rejects(() => createPerson(key, { name: 'Rasko', isAdmin: true }), 403, 'key');
  assert.deepEqual(names(), before, 'nobody was created');
  const created = createPerson(contextFor(db, people.admin), { name: 'Rasko', isAdmin: true });
  assert.equal(created.person.isAdmin, true);
});
