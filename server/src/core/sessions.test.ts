import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { UNKNOWN_DEVICE } from '@hangover/shared';
import { allRows, openDatabase, run } from '../db/database.ts';
import { migrate, readMigrations } from '../db/migrate.ts';
import {
  cookieOf,
  injectorOf,
  invitePerson,
  signInAdmin,
  signInWith,
  testApp,
} from '../test-app.ts';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

type Session = {
  id: string;
  deviceName: string;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
};

/** App with a signed-in administrator; persons sign in with a user agent of their choice. */
async function setup(t: TestContext) {
  const { app, db } = await testApp(t);
  const call = injectorOf(app);
  const signIn = (token: string, agent?: string) => signInWith(app, token, agent);
  const admin = await signInAdmin(app, db, WINDOWS);
  const person = (name: string) => invitePerson(app, admin, name);
  const sessions = async (cookie: string) => {
    const response = await call('GET', '/api/auth/sessions', { cookie });
    assert.equal(response.statusCode, 200);
    return (response.json() as { sessions: Session[] }).sessions;
  };
  return { db, call, admin, signIn, person, sessions };
}

test('F1.6: after signing in on two devices each lists both and marks its own', async (t) => {
  const { call, signIn, person, sessions } = await setup(t);
  const pol = await person('Pöl');
  const phone = await signIn(pol.token, IPHONE);
  // The second device signs in with a login code from the first (F1.5).
  const code = (await call('POST', '/api/auth/code', { cookie: phone })).json() as {
    code: string;
  };
  const laptop = cookieOf(
    (
      await call('POST', '/api/auth/code/session', {
        payload: { code: code.code },
        agent: WINDOWS,
      })
    ).headers['set-cookie'],
  );

  const onPhone = await sessions(phone);
  const onLaptop = await sessions(laptop);
  assert.deepEqual(
    onPhone.map((s) => [s.deviceName, s.current]),
    [
      ['iPhone · Safari', true],
      ['Windows · Chrome', false],
    ],
  );
  assert.deepEqual(
    onLaptop.map((s) => [s.deviceName, s.current]),
    [
      ['Windows · Chrome', true],
      ['iPhone · Safari', false],
    ],
  );
  for (const session of onPhone) {
    assert.deepEqual(Object.keys(session).sort(), [
      'createdAt',
      'current',
      'deviceName',
      'id',
      'lastUsedAt',
    ]);
  }
  // Neither secret nor checksum leaves the server.
  const text = JSON.stringify(onPhone);
  for (const cookie of [phone, laptop]) {
    const secret = cookie.slice(cookie.indexOf('=') + 1);
    assert.ok(!text.includes(secret));
  }
  assert.ok(!/[0-9a-f]{64}/.test(text), 'no checksum');
});

test('F1.6: signing out the other device answers its next request with 401, this one stays', async (t) => {
  const { call, signIn, person, sessions } = await setup(t);
  const pol = await person('Pöl');
  const phone = await signIn(pol.token, IPHONE);
  const laptop = await signIn(pol.token, WINDOWS);
  const other = (await sessions(phone)).find((s) => !s.current)!;

  const removed = await call('DELETE', `/api/auth/sessions/${other.id}`, { cookie: phone });
  assert.equal(removed.statusCode, 204);
  assert.equal(removed.headers['set-cookie'], undefined, 'the own cookie stays');
  assert.equal((await call('GET', '/api/me', { cookie: laptop })).statusCode, 401);
  assert.equal((await call('GET', '/api/me', { cookie: phone })).statusCode, 200);
  assert.deepEqual(
    (await sessions(phone)).map((s) => s.deviceName),
    ['iPhone · Safari'],
  );
  // The link still works: the laptop signs in again.
  assert.equal((await call('GET', '/api/me', { cookie: await signIn(pol.token) })).statusCode, 200);
  assert.equal(
    (await call('DELETE', `/api/auth/sessions/${other.id}`, { cookie: phone })).statusCode,
    404,
  );
});

test('F1.6: deleting the own session signs this device out like "Abmelden"', async (t) => {
  const { call, signIn, person, sessions } = await setup(t);
  const pol = await person('Pöl');
  const phone = await signIn(pol.token, IPHONE);
  const laptop = await signIn(pol.token, WINDOWS);
  const own = (await sessions(phone)).find((s) => s.current)!;

  const removed = await call('DELETE', `/api/auth/sessions/${own.id}`, { cookie: phone });
  assert.equal(removed.statusCode, 204);
  assert.match(String(removed.headers['set-cookie']), /Max-Age=0/);
  assert.equal((await call('GET', '/api/me', { cookie: phone })).statusCode, 401);
  assert.equal((await call('GET', '/api/me', { cookie: laptop })).statusCode, 200);
});

test('F1.6: sessions of other persons are neither listed nor deletable, not even for organizers and the administrator', async (t) => {
  const { call, admin, signIn, person, sessions } = await setup(t);
  const pol = await person('Pöl');
  const renzo = await person('Renzo');
  const polPhone = await signIn(pol.token, IPHONE);
  const renzoPhone = await signIn(renzo.token, WINDOWS);
  const weekend = await call('POST', '/api/weekends', {
    cookie: admin,
    payload: {
      title: 'Weekend 2027',
      participants: [
        { personId: pol.id, role: 'participant' },
        { personId: renzo.id, role: 'organizer' },
      ],
    },
  });
  assert.equal(weekend.statusCode, 201);
  const polSession = (await sessions(polPhone))[0]!;

  for (const [who, cookie] of [
    ['organizer', renzoPhone],
    ['administrator', admin],
  ] as const) {
    const listed = await sessions(cookie);
    assert.equal(listed.length, 1, who);
    assert.ok(!listed.some((s) => s.id === polSession.id), who);
    const removed = await call('DELETE', `/api/auth/sessions/${polSession.id}`, { cookie });
    assert.equal(removed.statusCode, 404, who);
  }
  assert.equal((await call('GET', '/api/me', { cookie: polPhone })).statusCode, 200);
  assert.equal(
    (await call('DELETE', '/api/auth/sessions/unknown', { cookie: polPhone })).statusCode,
    404,
  );
});

test('F1.6, F11.4: keys may neither list nor delete sessions', async (t) => {
  const { call, admin, sessions } = await setup(t);
  const created = (
    await call('POST', '/api/keys', { cookie: admin, payload: { name: 'KI', access: 'write' } })
  ).json() as { secret: string };
  const own = (await sessions(admin))[0]!;
  assert.equal((await call('GET', '/api/auth/sessions', { key: created.secret })).statusCode, 403);
  assert.equal(
    (await call('DELETE', `/api/auth/sessions/${own.id}`, { key: created.secret })).statusCode,
    403,
  );
  assert.equal((await call('GET', '/api/auth/sessions')).statusCode, 401);
  assert.equal((await call('GET', '/api/me', { cookie: admin })).statusCode, 200);
});

test('F1.4, F1.6: replacing the link still signs out every device of the person', async (t) => {
  const { db, call, admin, signIn, person } = await setup(t);
  const pol = await person('Pöl');
  const phone = await signIn(pol.token, IPHONE);
  const laptop = await signIn(pol.token, WINDOWS);
  assert.equal(
    (await call('POST', `/api/persons/${pol.id}/invite`, { cookie: admin })).statusCode,
    200,
  );
  for (const cookie of [phone, laptop]) {
    assert.equal((await call('GET', '/api/auth/sessions', { cookie })).statusCode, 401);
  }
  assert.deepEqual(allRows(db, 'SELECT id FROM session WHERE person_id = ?', pol.id), []);
});

test('F1.6: a sign-in without user agent is an unknown device, the name has a fixed length', async (t) => {
  const { db, signIn, person, sessions } = await setup(t);
  const pol = await person('Pöl');
  const cookie = await signIn(pol.token);
  assert.deepEqual(
    (await sessions(cookie)).map((s) => s.deviceName),
    [UNKNOWN_DEVICE],
  );
  const lengths = allRows<{ n: number }>(db, 'SELECT max(length(device_name)) AS n FROM session');
  assert.ok(lengths[0]!.n <= 60);
});

test('F1.6: sessions from before the device name and with the German name of v0.11 get the empty name', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hangover-store-'));
  const db = openDatabase(path.join(dir, 'test.db'));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const migrations = readMigrations();
  migrate(
    db,
    migrations.filter((m) => m.name < '0073'),
  );
  const at = '2027-03-01T10:00:00.000Z';
  run(db, "INSERT INTO person (id, name, is_admin, created_at) VALUES ('p', 'Pöl', 0, ?)", at);
  run(
    db,
    "INSERT INTO invite (id, person_id, token_hash, created_at) VALUES ('i', 'p', 'h1', ?)",
    at,
  );
  run(
    db,
    `INSERT INTO session (id, person_id, invite_id, token_hash, created_at, last_used_at, expires_at)
     VALUES ('s', 'p', 'i', 'h2', ?, ?, ?)`,
    at,
    at,
    at,
  );
  const names = () =>
    allRows<{ device_name: string }>(db, 'SELECT device_name FROM session ORDER BY id').map(
      (row) => row.device_name,
    );
  migrate(
    db,
    migrations.filter((m) => m.name < '0081'),
  );
  assert.deepEqual(names(), ['Unbekanntes Gerät'], 'the name of v0.11');
  run(
    db,
    `INSERT INTO session (id, person_id, invite_id, token_hash, created_at, last_used_at, expires_at, device_name)
     VALUES ('t', 'p', 'i', 'h3', ?, ?, ?, 'iPhone · Safari')`,
    at,
    at,
    at,
  );
  migrate(db, migrations);
  assert.deepEqual(names(), [UNKNOWN_DEVICE, 'iPhone · Safari']);
});

test('F1.6: signing out lets open login codes expire, so a code fetched before brings no one back', async (t) => {
  const { call, signIn, person, sessions } = await setup(t);
  const pol = await person('Pöl');
  const phone = await signIn(pol.token, IPHONE);
  const laptop = await signIn(pol.token, WINDOWS);
  const fetch = async (cookie: string) =>
    ((await call('POST', '/api/auth/code', { cookie })).json() as { code: string }).code;
  const withCode = (code: string) =>
    call('POST', '/api/auth/code/session', { payload: { code }, agent: WINDOWS });

  // Signed out from another device.
  const kept = await fetch(laptop);
  const other = (await sessions(phone)).find((s) => !s.current)!;
  assert.equal(
    (await call('DELETE', `/api/auth/sessions/${other.id}`, { cookie: phone })).statusCode,
    204,
  );
  assert.equal((await call('GET', '/api/me', { cookie: laptop })).statusCode, 401);
  assert.equal((await withCode(kept)).statusCode, 404);

  // Signed out on this device.
  const again = await signIn(pol.token, WINDOWS);
  const keptHere = await fetch(again);
  assert.equal((await call('POST', '/api/auth/logout', { cookie: again })).statusCode, 204);
  assert.equal((await withCode(keptHere)).statusCode, 404);
  assert.equal((await call('GET', '/api/me', { cookie: phone })).statusCode, 200);
});

test('F1.6: an expired session is not listed', async (t) => {
  const { db, signIn, person, sessions } = await setup(t);
  const pol = await person('Pöl');
  const phone = await signIn(pol.token, IPHONE);
  await signIn(pol.token, WINDOWS);
  run(
    db,
    "UPDATE session SET expires_at = '2000-01-01T00:00:00.000Z' WHERE device_name = ?",
    'Windows · Chrome',
  );
  assert.deepEqual(
    (await sessions(phone)).map((s) => s.deviceName),
    ['iPhone · Safari'],
  );
});

test('F1.6: deleting the own session sends exactly one empty cookie, also when it renews', async (t) => {
  const { db, call, signIn, person, sessions } = await setup(t);
  const pol = await person('Pöl');
  const phone = await signIn(pol.token, IPHONE);
  const own = (await sessions(phone))[0]!;
  // Last use two days ago: this request renews the session before deleting it.
  run(
    db,
    'UPDATE session SET last_used_at = ? WHERE id = ?',
    new Date(Date.now() - 2 * 86_400_000).toISOString(),
    own.id,
  );
  const removed = await call('DELETE', `/api/auth/sessions/${own.id}`, { cookie: phone });
  assert.equal(removed.statusCode, 204);
  const cookies = [removed.headers['set-cookie']].flat();
  assert.equal(cookies.length, 1);
  assert.match(String(cookies[0]), /^[^=]+=; Path=\/; Max-Age=0;/);
});

test('F1.6: the device count in the administration equals the listed devices, a foreign origin may not sign one out', async (t) => {
  const { db, call, admin, signIn, person, sessions } = await setup(t);
  const pol = await person('Pöl');
  const phone = await signIn(pol.token, IPHONE);
  await signIn(pol.token, WINDOWS);
  await signIn(pol.token);
  // An expired session and one signed out count in neither view.
  const before = await sessions(phone);
  const laptop = before.find((s) => s.deviceName === 'Windows · Chrome')!;
  const unknown = before.find((s) => !s.current && s !== laptop)!;
  run(db, "UPDATE session SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", laptop.id);
  assert.equal(
    (await call('DELETE', `/api/auth/sessions/${unknown.id}`, { cookie: phone })).statusCode,
    204,
  );
  const count = async () => {
    const response = await call('GET', '/api/persons', { cookie: admin });
    assert.equal(response.statusCode, 200);
    const persons = (response.json() as { persons: { id: string; devices?: number }[] }).persons;
    return persons.find((p) => p.id === pol.id)?.devices;
  };
  const listed = await sessions(phone);
  assert.equal(listed.length, 1);
  assert.equal(await count(), listed.length);

  // A second device, then a request of another site that would sign it out: refused, both stay.
  await signIn(pol.token, WINDOWS);
  const other = (await sessions(phone)).find((s) => !s.current)!;
  const foreign = await call('DELETE', `/api/auth/sessions/${other.id}`, {
    cookie: phone,
    headers: { origin: 'https://other.example.org' },
  });
  assert.equal(foreign.statusCode, 403);
  assert.equal((await sessions(phone)).length, 2);
  assert.equal(await count(), 2);
});
