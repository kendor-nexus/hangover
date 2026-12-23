import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { allRows } from '../db/database.ts';
import { addPerson, injectorOf, signInAdmin, testApp } from '../test-app.ts';
import { recordHistory } from './history.ts';
import { contextOf } from './http.ts';
import { SIGN_IN_FAILURES } from './security.ts';
import { tokenOf } from './test-support.ts';

/** App with a signed-in administrator; requests go with a cookie, a key or both. */
async function setup(t: TestContext) {
  const { app, db } = await testApp(t, {
    // Stand-in for a change that writes the history, such as an expense.
    routes: (server) => {
      server.post<{ Params: { weekendId: string } }>(
        '/api/test/history/:weekendId',
        async (request) => {
          recordHistory(contextOf(request), {
            weekendId: request.params.weekendId,
            action: 'created',
            subjectType: 'expense',
            subjectId: 'x',
            subjectLabel: 'Znacht',
          });
          return {};
        },
      );
    },
  });
  const call = injectorOf(app);
  const admin = await signInAdmin(app, db);
  const person = (name: string) => addPerson(app, admin, name);
  const newKey = async (access: 'read' | 'write', cookie = admin) => {
    const response = await call('POST', '/api/keys', {
      cookie,
      payload: { name: `KI ${access}`, access },
    });
    assert.equal(response.statusCode, 201);
    return response.json() as { key: { id: string; personName: string }; secret: string };
  };
  return { db, app, call, admin, person, newKey };
}

test('F11.3: a key is shown once, kept as checksum and acts as the administrator who made it', async (t) => {
  const { db, call, admin, person, newKey } = await setup(t);
  const created = await newKey('write');
  assert.match(created.secret, /^hgo_[\w-]{43}$/);
  assert.equal(created.key.personName, 'Administrator');

  const rows = allRows<Record<string, unknown>>(db, 'SELECT * FROM api_key');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.token_hash, createHash('sha256').update(created.secret).digest('hex'));
  assert.ok(!JSON.stringify(rows).includes(created.secret), 'no plain secret in the database');

  const me = await call('GET', '/api/me', { key: created.secret });
  assert.equal(me.statusCode, 200);
  assert.equal(me.json().person.name, 'Administrator');
  const list = await call('GET', '/api/keys', { cookie: admin });
  assert.ok(!list.body.includes(created.secret), 'the list never shows the secret');
  const [listed] = list.json().keys;
  assert.equal(listed.access, 'write');
  assert.ok(listed.lastUsedAt, 'the use is noted');

  // Only the administrator manages keys (rights table).
  const renzo = await person('Renzo');
  assert.equal((await call('GET', '/api/keys', { cookie: renzo.cookie })).statusCode, 403);
  const own = await call('POST', '/api/keys', {
    cookie: renzo.cookie,
    payload: { name: 'KI', access: 'read' },
  });
  assert.equal(own.statusCode, 403);
});

test('F11.3: a key has the rights of its person, a read-only key changes nothing', async (t) => {
  const { call, admin, person, newKey } = await setup(t);
  const read = (await newKey('read')).secret;
  const write = (await newKey('write')).secret;
  const renzo = await person('Renzo');
  const weekend = {
    title: 'Weekend 2027',
    startsOn: '2027-09-23',
    endsOn: '2027-09-26',
    participants: [{ personId: (await person('Pöl')).id, role: 'organizer' }],
  };
  assert.equal((await call('GET', '/api/weekends', { key: read })).statusCode, 200);
  assert.equal((await call('GET', '/api/docs', { key: read })).statusCode, 200);
  assert.equal(
    (await call('POST', '/api/weekends', { key: read, payload: weekend })).statusCode,
    403,
  );
  const created = await call('POST', '/api/weekends', { key: write, payload: weekend });
  assert.equal(created.statusCode, 201);
  const id = created.json().id as string;
  for (const [method, url, payload] of [
    ['PATCH', `/api/weekends/${id}`, { title: 'Anders' }],
    ['POST', `/api/weekends/${id}/dates/options`, { startsOn: '2027-10-01', endsOn: '2027-10-03' }],
    ['DELETE', `/api/weekends/${id}/participants/x`, undefined],
    ['POST', `/api/weekends/${id}/close`, undefined],
  ] as const) {
    assert.equal((await call(method, url, { key: read, payload })).statusCode, 403, url);
  }

  // A key never has more than its person: it acts as her (/api/me) and, as keys only belong to
  // administrators, it does not outlive her flag (F11.7) instead of acting without it.
  await call('PATCH', `/api/persons/${renzo.id}`, { cookie: admin, payload: { isAdmin: true } });
  const renzoKey = (await newKey('write', renzo.cookie)).secret;
  assert.equal((await call('GET', '/api/me', { key: renzoKey })).json().person.id, renzo.id);
  await call('PATCH', `/api/persons/${renzo.id}`, { cookie: admin, payload: { isAdmin: false } });
  assert.equal((await call('GET', `/api/weekends/${id}`, { key: renzoKey })).statusCode, 401);
  assert.equal(
    (await call('GET', `/api/weekends/${id}`, { cookie: renzo.cookie })).statusCode,
    404,
  );
});

test('F11.4: no key hands out access, so a deleted key leaves no way in', async (t) => {
  const { call, person, newKey } = await setup(t);
  const { key, secret } = await newKey('write');
  const renzo = await person('Renzo');
  for (const [method, url, payload] of [
    ['POST', '/api/persons', { name: 'Rasko' }],
    ['POST', `/api/persons/${renzo.id}/invite`, undefined],
    ['POST', '/api/auth/code', undefined],
    ['POST', '/api/auth/logout', undefined],
    ['GET', '/api/keys', undefined],
    ['POST', '/api/keys', { name: 'Zweite KI', access: 'write' }],
    ['DELETE', `/api/keys/${key.id}`, undefined],
  ] as const) {
    assert.equal((await call(method, url, { key: secret, payload })).statusCode, 403, url);
  }
  // Renaming is no access: the person of the key may still do it.
  const renamed = await call('PATCH', `/api/persons/${renzo.id}`, {
    key: secret,
    payload: { name: 'Renzo B.' },
  });
  assert.equal(renamed.statusCode, 200);
});

test('F11.3, F11.4: only a signed-in device sets the administrator flag, a key is refused', async (t) => {
  const { call, admin, person, newKey } = await setup(t);
  const { secret } = await newKey('write');
  const renzo = await person('Renzo');
  const patch = (payload: object, o: { key?: string; cookie?: string }) =>
    call('PATCH', `/api/persons/${renzo.id}`, { ...o, payload });
  for (const payload of [
    { isAdmin: true },
    { name: 'Renzo B.', isAdmin: true },
    { isAdmin: false },
  ]) {
    assert.equal((await patch(payload, { key: secret })).statusCode, 403, JSON.stringify(payload));
  }
  const me = await call('GET', '/api/persons', { cookie: admin });
  const listed = (me.json() as { persons: { id: string; name: string; isAdmin: boolean }[] })
    .persons;
  assert.deepEqual(
    listed.filter((p) => p.id === renzo.id).map((p) => [p.name, p.isAdmin]),
    [['Renzo', false]],
    'nothing changed',
  );
  const flagged = await patch({ isAdmin: true }, { cookie: admin });
  assert.equal(flagged.statusCode, 200);
  assert.equal(flagged.json().isAdmin, true);
});

test('F11.4: a deleted key is refused at once by API and MCP', async (t) => {
  const { call, admin, newKey } = await setup(t);
  const { key, secret } = await newKey('read');
  const mcp = {
    key: secret,
    payload: { jsonrpc: '2.0', id: 1, method: 'ping' },
    headers: { accept: 'application/json, text/event-stream' },
  };
  assert.equal((await call('GET', '/api/me', { key: secret })).statusCode, 200);
  assert.equal((await call('POST', '/mcp', mcp)).statusCode, 200);
  assert.equal((await call('DELETE', `/api/keys/${key.id}`, { cookie: admin })).statusCode, 204);
  assert.equal((await call('GET', '/api/me', { key: secret })).statusCode, 401);
  assert.equal((await call('POST', '/mcp', mcp)).statusCode, 401);
  assert.equal((await call('DELETE', `/api/keys/${key.id}`, { cookie: admin })).statusCode, 404);
});

test('F1.4, F11.4: replacing the link of a person deletes her keys at once', async (t) => {
  const { db, call, admin, newKey } = await setup(t);
  const { secret } = await newKey('write');
  const mcp = {
    key: secret,
    payload: { jsonrpc: '2.0', id: 1, method: 'ping' },
    headers: { accept: 'application/json, text/event-stream' },
  };
  const me = (await call('GET', '/api/me', { key: secret })).json() as { person: { id: string } };
  assert.equal((await call('POST', '/mcp', mcp)).statusCode, 200);

  // A leaked link of the administrator is replaced: nothing signed in with it keeps access.
  const replaced = await call('POST', `/api/persons/${me.person.id}/invite`, { cookie: admin });
  assert.equal(replaced.statusCode, 200);
  assert.equal((await call('GET', '/api/me', { cookie: admin })).statusCode, 401, 'session');
  assert.equal((await call('GET', '/api/me', { key: secret })).statusCode, 401, 'key in the API');
  assert.equal((await call('POST', '/mcp', mcp)).statusCode, 401, 'key in MCP');
  assert.deepEqual(allRows(db, 'SELECT id FROM api_key'), []);
});

test('F11.7: taking the administrator flag deletes the keys of the person at once, renaming does not', async (t) => {
  const { db, call, admin, newKey } = await setup(t);
  const created = (
    await call('POST', '/api/persons', { cookie: admin, payload: { name: 'Renzo', isAdmin: true } })
  ).json() as { person: { id: string }; inviteUrl: string };
  const renzo = (
    await call('POST', '/api/auth/invite/session', {
      payload: { token: tokenOf(created.inviteUrl) },
    })
  ).headers['set-cookie'];
  const renzoCookie = String(renzo).split(';')[0]!;
  const his = (await newKey('write', renzoCookie)).secret;
  const own = (await newKey('read')).secret;
  const patch = (payload: object) =>
    call('PATCH', `/api/persons/${created.person.id}`, { cookie: admin, payload });

  assert.equal((await patch({ name: 'Renzo B.' })).statusCode, 200);
  assert.equal(
    (await call('GET', '/api/me', { key: his })).statusCode,
    200,
    'renamed, still admin',
  );
  assert.equal((await patch({ isAdmin: false })).statusCode, 200);
  assert.equal((await call('GET', '/api/me', { key: his })).statusCode, 401, 'his key is gone');
  assert.equal((await call('GET', '/api/me', { key: own })).statusCode, 200, 'other keys stay');
  assert.equal((await call('GET', '/api/me', { cookie: renzoCookie })).statusCode, 200, 'session');
  assert.equal(allRows(db, 'SELECT id FROM api_key').length, 1);
});

test('F11.2: with a key only the key counts; /mcp needs one and takes only POST', async (t) => {
  const { call, admin, newKey } = await setup(t);
  const read = (await newKey('read')).secret;
  const weekend = { title: 'W', startsOn: null, endsOn: null, participants: [] };
  // A cookie sent along neither signs in a wrong key nor adds the rights of its session.
  assert.equal((await call('GET', '/api/me', { cookie: admin, key: 'hgo_wrong' })).statusCode, 401);
  assert.equal(
    (await call('GET', '/api/me', { cookie: admin, headers: { authorization: 'Basic eDp5' } }))
      .statusCode,
    401,
  );
  assert.equal(
    (await call('POST', '/api/weekends', { cookie: admin, key: read, payload: weekend }))
      .statusCode,
    403,
  );
  // The own origin only, also with a key (docs/03-arch.md, API).
  const write = (await newKey('write')).secret;
  const foreign = await call('POST', '/api/weekends', {
    key: write,
    payload: weekend,
    headers: { origin: 'https://other.example.org' },
  });
  assert.equal(foreign.statusCode, 403);

  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  const accept = { accept: 'application/json, text/event-stream' };
  assert.equal((await call('POST', '/mcp', { payload: ping, headers: accept })).statusCode, 401);
  assert.equal(
    (await call('POST', '/mcp', { cookie: admin, payload: ping, headers: accept })).statusCode,
    401,
    'a session is not enough for /mcp',
  );
  const pong = await call('POST', '/mcp', { key: read, payload: ping, headers: accept });
  assert.deepEqual(pong.json(), { jsonrpc: '2.0', id: 1, result: {} });
  assert.equal(pong.headers['cache-control'], 'no-store');
  for (const method of ['GET', 'DELETE']) {
    const response = await call(method, '/mcp', { key: read });
    assert.equal(response.statusCode, 405, method);
    assert.equal(response.headers.allow, 'POST');
  }
});

test('unknown keys count as failed sign-ins of their address', async (t) => {
  const { call, newKey } = await setup(t);
  const valid = (await newKey('read')).secret;
  const from = (address: string) => ({ 'x-forwarded-for': address });
  for (let i = 0; i < SIGN_IN_FAILURES; i++) {
    const response = await call('GET', '/api/me', {
      key: `hgo_guess${i}`,
      headers: from('1.2.3.4'),
    });
    assert.equal(response.statusCode, 401);
  }
  const blocked = await call('GET', '/api/me', { key: valid, headers: from('1.2.3.4') });
  assert.equal(blocked.statusCode, 429);
  assert.ok(Number(blocked.headers['retry-after']) > 0);
  assert.equal(
    (await call('GET', '/api/me', { key: valid, headers: from('5.6.7.8') })).statusCode,
    200,
  );
});

test('F11.6: a change through a key is marked in the history, one with a session is not', async (t) => {
  const { db, call, admin, person, newKey } = await setup(t);
  const write = (await newKey('write')).secret;
  const participants = [{ personId: (await person('Pöl')).id, role: 'organizer' }];
  const weekend = (
    await call('POST', '/api/weekends', {
      cookie: admin,
      payload: { title: 'W', startsOn: null, endsOn: null, participants },
    })
  ).json() as { id: string };
  assert.equal(
    (await call('POST', `/api/test/history/${weekend.id}`, { cookie: admin })).statusCode,
    200,
  );
  assert.equal(
    (await call('POST', `/api/test/history/${weekend.id}`, { key: write })).statusCode,
    200,
  );
  const entries = allRows<{ via_key: number }>(
    db,
    'SELECT via_key FROM history_entry ORDER BY at, id',
  );
  assert.deepEqual(
    entries.map((e) => e.via_key),
    [0, 1],
  );
});

test('F11.1: /api/docs names the key as bearer token and the routes that need a session', async (t) => {
  const { call, admin } = await setup(t);
  const docs = (await call('GET', '/api/docs', { cookie: admin })).json();
  assert.equal(docs.components.securitySchemes.key.scheme, 'bearer');
  assert.deepEqual(docs.security, [{ session: [] }, { key: [] }]);
  for (const [path, method] of [
    ['/api/keys', 'get'],
    ['/api/keys', 'post'],
    ['/api/keys/{keyId}', 'delete'],
    ['/api/persons', 'post'],
    ['/api/persons/{personId}/invite', 'post'],
    ['/api/auth/code', 'post'],
  ] as const) {
    assert.deepEqual(docs.paths[path][method].security, [{ session: [] }], `${method} ${path}`);
  }
});
