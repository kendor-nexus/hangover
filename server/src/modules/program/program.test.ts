import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { addPerson, callerOf, signInAdmin, testApp } from '../../test-app.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const PDF = (text: string) => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

/** Whole path through the API: program, sign-ups, documents and their rights (F6, F11.1). */
async function setup(t: TestContext) {
  const { app, db } = await testApp(t, { files: true });
  const call = callerOf(app);
  const upload = async (cookie: string | null, url: string, body: Buffer, type: string) => {
    const response = await app.inject({
      method: 'POST',
      url,
      headers: { ...(cookie ? { cookie } : {}), 'content-type': type },
      payload: body,
    });
    return { status: response.statusCode, body: response.json() as Json };
  };
  const admin = await signInAdmin(app, db);
  const person = (name: string) => addPerson(app, admin, name);
  const orga = await person('Renzo');
  const anna = await person('Anna');
  const ben = await person('Ben');
  const outside = await person('Sandor');
  const weekend = (
    await call(admin, 'POST', '/api/weekends', {
      title: 'Weekend 2027',
      startsOn: '2027-09-16',
      endsOn: '2027-09-19',
      destination: 'Porto',
      participants: [
        { personId: orga.id, role: 'organizer' },
        { personId: anna.id, role: 'participant' },
        { personId: ben.id, role: 'participant' },
      ],
    })
  ).body;
  const base = `/api/weekends/${weekend.id}`;
  return {
    app,
    admin,
    call,
    upload,
    orga,
    anna,
    ben,
    outside,
    base,
    weekendId: String(weekend.id),
  };
}

const flight = {
  kind: 'flight',
  title: 'Flug nach Porto',
  startsAt: '2027-09-16T08:20:00.000Z',
  endsAt: '2027-09-16T10:05:00.000Z',
  flightNo: 'XX 1234',
  bookingNo: 'K7M2QP',
};
const dinner = {
  kind: 'excursion',
  title: 'Nachtessen am Ufer',
  startsAt: '2027-09-16T18:00:00.000Z',
  timeZone: 'Europe/Lisbon',
  cost: 'rund 35 EUR',
};

test('F6.1 organizers keep flights, hotels and excursions, others only read', async (t) => {
  const { call, orga, anna, outside, base } = await setup(t);
  const created = await call(orga.cookie, 'POST', `${base}/program/items`, flight);
  assert.equal(created.status, 201);
  const item = created.body.items[0];
  assert.equal(item.title, 'Flug nach Porto');
  assert.equal(item.timeZone, 'Europe/Zurich', 'time zone of the place defaults to Zurich');
  assert.equal(item.startsAt, '2027-09-16T08:20:00.000Z', 'stored as UTC');

  const changed = await call(orga.cookie, 'PUT', `${base}/program/items/${item.id}`, {
    ...flight,
    title: 'Flug nach Porto, früh',
    timeZone: 'Europe/Lisbon',
  });
  assert.equal(changed.body.items[0].title, 'Flug nach Porto, früh');
  assert.equal(changed.body.items[0].timeZone, 'Europe/Lisbon');

  assert.equal((await call(anna.cookie, 'POST', `${base}/program/items`, flight)).status, 403);
  assert.equal(
    (await call(anna.cookie, 'PUT', `${base}/program/items/${item.id}`, flight)).status,
    403,
  );
  assert.equal((await call(anna.cookie, 'DELETE', `${base}/program/items/${item.id}`)).status, 403);
  assert.equal((await call(anna.cookie, 'GET', `${base}/program`)).body.items.length, 1);
  assert.equal((await call(outside.cookie, 'GET', `${base}/program`)).status, 404);
  assert.equal((await call(null, 'GET', `${base}/program`)).status, 401);

  const bad = await call(orga.cookie, 'POST', `${base}/program/items`, {
    ...flight,
    endsAt: '2027-09-16T07:00:00.000Z',
  });
  assert.equal(bad.status, 400, 'end before start');
  assert.equal(
    (await call(orga.cookie, 'POST', `${base}/program/items`, { ...flight, kind: 'train' })).status,
    400,
  );
  assert.equal(
    (await call(orga.cookie, 'DELETE', `${base}/program/items/${item.id}`)).body.items.length,
    0,
  );
});

test('F6.4 every participant signs up for an excursion for herself and sees who is there', async (t) => {
  const { call, orga, anna, ben, outside, base } = await setup(t);
  const item = (await call(orga.cookie, 'POST', `${base}/program/items`, dinner)).body.items[0];
  const url = `${base}/program/items/${item.id}/attendance`;
  const answered = await call(anna.cookie, 'PUT', url, { attending: true });
  assert.deepEqual(answered.body.items[0].attendees, [anna.id]);
  await call(ben.cookie, 'PUT', url, { attending: true });
  await call(ben.cookie, 'PUT', url, { attending: false });
  const seen = (await call(orga.cookie, 'GET', `${base}/program`)).body.items[0];
  assert.deepEqual(
    seen.attendees,
    [anna.id],
    'ben signed off again, repeating a sign-up changes nothing',
  );
  await call(anna.cookie, 'PUT', url, { attending: true });
  assert.deepEqual((await call(anna.cookie, 'GET', `${base}/program`)).body.items[0].attendees, [
    anna.id,
  ]);
  assert.equal((await call(outside.cookie, 'PUT', url, { attending: true })).status, 404);
  assert.equal((await call(null, 'PUT', url, { attending: true })).status, 401);

  const hotel = (
    await call(orga.cookie, 'POST', `${base}/program/items`, {
      ...dinner,
      kind: 'hotel',
      title: 'Hotel',
    })
  ).body.items.find((i: Json) => i.title === 'Hotel');
  assert.equal(
    (
      await call(anna.cookie, 'PUT', `${base}/program/items/${hotel.id}/attendance`, {
        attending: true,
      })
    ).status,
    409,
    'only excursions take sign-ups',
  );
});

test('F6.3, F6.6, F6.7 shared and personal documents, one per person and item, replaceable', async (t) => {
  const { call, upload, orga, anna, ben, outside, base } = await setup(t);
  const item = (await call(orga.cookie, 'POST', `${base}/program/items`, flight)).body.items[0];
  const docs = `${base}/program/items/${item.id}/documents`;

  const shared = await upload(
    orga.cookie,
    `${docs}?title=Buchung`,
    PDF('booking'),
    'application/pdf',
  );
  assert.equal(shared.status, 201);
  const first = await upload(
    orga.cookie,
    `${docs}?title=Bordkarte&personId=${anna.id}`,
    PDF('pass 1'),
    'application/pdf',
  );
  assert.equal(first.body.documents.length, 2);
  const mine = first.body.documents.find((d: Json) => d.personId === anna.id);
  const again = await upload(
    anna.cookie,
    `${docs}?title=Bordkarte%20neu&personId=${anna.id}`,
    PNG,
    'image/png',
  );
  assert.equal(again.status, 201);
  assert.equal(again.body.documents.length, 2, 'replaced in place, not added');
  const replaced = again.body.documents.find((d: Json) => d.personId === anna.id);
  assert.equal(replaced.id, mine.id);
  assert.equal(replaced.title, 'Bordkarte neu');
  assert.equal(replaced.type, 'image/png');
  assert.notEqual(replaced.sha256, mine.sha256);

  // Rights: participants load only their own, others and the shared ones are for organizers.
  assert.equal(
    (await upload(ben.cookie, `${docs}?title=X&personId=${anna.id}`, PDF('x'), 'application/pdf'))
      .status,
    403,
    'not for somebody else',
  );
  assert.equal(
    (await upload(ben.cookie, `${docs}?title=X`, PDF('x'), 'application/pdf')).status,
    403,
    'shared is for organizers',
  );
  assert.equal(
    (
      await upload(
        ben.cookie,
        `${docs}?title=Mein&personId=${ben.id}`,
        PDF('ben'),
        'application/pdf',
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await upload(
        outside.cookie,
        `${docs}?title=X&personId=${outside.id}`,
        PDF('x'),
        'application/pdf',
      )
    ).status,
    404,
  );
  assert.equal((await upload(null, `${docs}?title=X`, PDF('x'), 'application/pdf')).status, 401);

  // What each person sees.
  const titles = async (cookie: string) =>
    (await call(cookie, 'GET', `${base}/program`)).body.documents.map((d: Json) => d.title).sort();
  assert.deepEqual(await titles(anna.cookie), ['Bordkarte neu', 'Buchung']);
  assert.deepEqual(await titles(ben.cookie), ['Buchung', 'Mein']);
  assert.deepEqual(await titles(orga.cookie), ['Bordkarte neu', 'Buchung', 'Mein']);
  assert.equal((await call(outside.cookie, 'GET', `${base}/program`)).status, 404);

  // Delete: own and shared by who may.
  const ownDoc = (await call(ben.cookie, 'GET', `${base}/program`)).body.documents.find(
    (d: Json) => d.title === 'Mein',
  );
  assert.equal(
    (await call(anna.cookie, 'DELETE', `${base}/program/documents/${ownDoc.id}`)).status,
    403,
  );
  assert.equal(
    (await call(ben.cookie, 'DELETE', `${base}/program/documents/${ownDoc.id}`)).status,
    200,
  );
  assert.equal(
    (await call(ben.cookie, 'DELETE', `${base}/program/documents/${shared.body.documents[0].id}`))
      .status,
    403,
  );
});

test('N10, F6.3: a document streams with its checksum, type and length, without disposition', async (t) => {
  const { app, call, upload, orga, anna, base } = await setup(t);
  const item = (await call(orga.cookie, 'POST', `${base}/program/items`, flight)).body.items[0];
  const pdf = PDF(`ticket ${'x'.repeat(200_000)}`);
  const uploaded = await upload(
    orga.cookie,
    `${base}/program/items/${item.id}/documents?title=Ticket`,
    pdf,
    'application/pdf',
  );
  assert.equal(uploaded.status, 201);
  const document = (await call(anna.cookie, 'GET', `${base}/program`)).body.documents[0] as Json;
  const response = await app.inject({
    method: 'GET',
    url: `${base}/program/documents/${document.id}/file`,
    headers: { cookie: anna.cookie },
  });
  assert.equal(response.statusCode, 200);
  const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  assert.equal(sha(response.rawPayload), sha(pdf));
  assert.equal(response.headers['content-type'], 'application/pdf');
  assert.equal(response.headers['content-length'], String(pdf.length));
  assert.equal(response.headers['content-disposition'], undefined);
  assert.equal(response.headers['cache-control'], 'private, no-store');
});

test('F6.7 the file has no public address: only who may read it gets it, guessed addresses fail', async (t) => {
  const { app, call, upload, orga, anna, ben, outside, base, admin } = await setup(t);
  const item = (await call(orga.cookie, 'POST', `${base}/program/items`, flight)).body.items[0];
  const docs = `${base}/program/items/${item.id}/documents`;
  await upload(orga.cookie, `${docs}?title=Buchung`, PDF('shared'), 'application/pdf');
  await upload(
    orga.cookie,
    `${docs}?title=Bordkarte&personId=${anna.id}`,
    PDF('anna'),
    'application/pdf',
  );
  const documents = (await call(orga.cookie, 'GET', `${base}/program`)).body.documents as Json[];
  const personal = documents.find((d) => d.personId === anna.id)!;
  const common = documents.find((d) => d.personId === null)!;
  const file = (id: string) => `${base}/program/documents/${id}/file`;
  const get = (cookie: string | null, url: string) =>
    app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });

  const ok = await get(anna.cookie, file(personal.id));
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.headers['content-type'], 'application/pdf');
  assert.equal(ok.headers['cache-control'], 'private, no-store');
  assert.equal(ok.rawPayload.toString(), PDF('anna').toString());
  assert.equal((await get(orga.cookie, file(personal.id))).statusCode, 200, 'organizers');
  assert.equal((await get(admin, file(personal.id))).statusCode, 200, 'administrator');
  assert.equal((await get(ben.cookie, file(personal.id))).statusCode, 403, 'other participant');
  assert.equal((await get(ben.cookie, file(common.id))).statusCode, 200, 'shared for all');
  assert.equal((await get(outside.cookie, file(common.id))).statusCode, 404, 'not in the weekend');
  assert.equal((await get(outside.cookie, file(personal.id))).statusCode, 404);
  assert.equal((await get(null, file(personal.id))).statusCode, 401, 'no sign-in');
  assert.equal((await get(null, file(common.id))).statusCode, 401);
  assert.equal((await get(anna.cookie, file('unknown'))).statusCode, 404);
  // The same document under another weekend is not found.
  const other = (
    await call(admin, 'POST', '/api/weekends', {
      title: 'Anderes',
      participants: [{ personId: anna.id, role: 'participant' }],
    })
  ).body;
  assert.equal(
    (await get(anna.cookie, `/api/weekends/${other.id}/program/documents/${personal.id}/file`))
      .statusCode,
    404,
  );
  // The checksum is no address either.
  assert.equal((await get(anna.cookie, `/files/${personal.sha256}`)).statusCode, 404);
  assert.equal((await get(null, `/files/${personal.sha256}`)).statusCode, 404);
});

test('F6.3 files other than PDF, JPEG, PNG or WebP are refused, whatever the client claims', async (t) => {
  const { call, upload, orga, base } = await setup(t);
  const item = (await call(orga.cookie, 'POST', `${base}/program/items`, flight)).body.items[0];
  const docs = `${base}/program/items/${item.id}/documents?title=X`;
  const html = Buffer.from('<html><script>alert(1)</script></html>');
  assert.equal((await upload(orga.cookie, docs, html, 'application/pdf')).status, 400);
  assert.equal((await upload(orga.cookie, docs, Buffer.alloc(0), 'application/pdf')).status, 400);
  assert.equal((await upload(orga.cookie, docs, html, 'text/html')).status, 415);
  assert.equal((await upload(orga.cookie, docs, Buffer.from('x'), 'video/mp4')).status, 415);
  // Without content or as JSON the route names the reason instead of failing (400, not 500).
  const wrong = { error: 'validation', reason: 'wrong_content_type', field: 'body' };
  const empty = await call(orga.cookie, 'POST', docs);
  assert.deepEqual([empty.status, empty.body], [400, wrong]);
  const json = await call(orga.cookie, 'POST', docs, { a: 1 });
  assert.deepEqual([json.status, json.body], [400, wrong]);
  assert.equal((await upload(orga.cookie, `${docs}0`, PDF('ok'), 'application/pdf')).status, 201);
  assert.equal(
    (
      await upload(
        orga.cookie,
        `${base}/program/items/unknown/documents?title=X`,
        PDF('ok'),
        'application/pdf',
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await upload(
        orga.cookie,
        `${base}/program/items/${item.id}/documents`,
        PDF('ok'),
        'application/pdf',
      )
    ).status,
    400,
    'title missing',
  );
});

test('F6.11 organizers see who still lacks a personal document, others never', async (t) => {
  const { call, upload, orga, anna, ben, base } = await setup(t);
  for (const who of [anna, ben, orga]) {
    await call(who.cookie, 'PATCH', `${base}/responses/${who.id}`, { answer: 'yes' });
  }
  const flightItem = (await call(orga.cookie, 'POST', `${base}/program/items`, flight)).body
    .items[0];
  const dinnerItem = (
    await call(orga.cookie, 'POST', `${base}/program/items`, dinner)
  ).body.items.find((i: Json) => i.kind === 'excursion');
  await call(anna.cookie, 'PUT', `${base}/program/items/${dinnerItem.id}/attendance`, {
    attending: true,
  });
  await call(ben.cookie, 'PUT', `${base}/program/items/${dinnerItem.id}/attendance`, {
    attending: true,
  });
  await upload(
    orga.cookie,
    `${base}/program/items/${flightItem.id}/documents?title=Bordkarte&personId=${anna.id}`,
    PDF('anna'),
    'application/pdf',
  );
  const missing = (await call(orga.cookie, 'GET', `${base}/program`)).body.missing as Json[];
  const byItem = (id: string) => missing.find((m) => m.itemId === id)?.personIds.sort();
  assert.deepEqual(byItem(flightItem.id), [ben.id, orga.id].sort(), 'confirmed without a document');
  assert.deepEqual(byItem(dinnerItem.id), [anna.id, ben.id].sort(), 'signed up without a document');
  assert.deepEqual((await call(anna.cookie, 'GET', `${base}/program`)).body.missing, []);
});

test('F11.1 the endpoints are described, F10.1 the snapshot carries the program', async (t) => {
  const { app, call, orga, anna, base, admin } = await setup(t);
  const item = (await call(orga.cookie, 'POST', `${base}/program/items`, flight)).body.items[0];
  const docs = (
    await app.inject({ method: 'GET', url: '/api/docs', headers: { cookie: admin } })
  ).json();
  for (const path of [
    '/api/weekends/{weekendId}/program',
    '/api/weekends/{weekendId}/program/items',
    '/api/weekends/{weekendId}/program/items/{itemId}',
    '/api/weekends/{weekendId}/program/items/{itemId}/attendance',
    '/api/weekends/{weekendId}/program/items/{itemId}/documents',
    '/api/weekends/{weekendId}/program/documents/{documentId}',
    '/api/weekends/{weekendId}/program/documents/{documentId}/file',
  ]) {
    assert.ok(docs.paths[path], path);
  }
  const snapshot = (await call(anna.cookie, 'GET', `${base}/snapshot`)).body;
  assert.equal(snapshot.modules.program.items[0].id, item.id);
  assert.deepEqual(snapshot.modules.program.missing, []);
});

test('F6.1 changes raise the version of the weekend, a foreign origin and plain text are refused', async (t) => {
  const { app, call, orga, base } = await setup(t);
  const before = (await call(orga.cookie, 'GET', `${base}/snapshot`)).body.version;
  await call(orga.cookie, 'POST', `${base}/program/items`, flight);
  assert.equal((await call(orga.cookie, 'GET', `${base}/snapshot`)).body.version, before + 1);
  const foreign = await app.inject({
    method: 'POST',
    url: `${base}/program/items`,
    headers: { cookie: orga.cookie, origin: 'https://evil.example' },
    payload: flight,
  });
  assert.equal(foreign.statusCode, 403);
  const text = await app.inject({
    method: 'POST',
    url: `${base}/program/items`,
    headers: { cookie: orga.cookie, 'content-type': 'text/plain' },
    payload: JSON.stringify(flight),
  });
  assert.equal(text.statusCode, 415);
});

test('F6.12 an archived weekend takes no entries, sign-ups or documents, but still shows them', async (t) => {
  const { call, upload, admin, orga, anna, outside } = await setup(t);
  void outside;
  const past = (
    await call(admin, 'POST', '/api/weekends', {
      title: 'Weekend 2020',
      startsOn: '2020-09-16',
      endsOn: '2020-09-19',
      destination: 'Wien',
      participants: [
        { personId: orga.id, role: 'organizer' },
        { personId: anna.id, role: 'participant' },
      ],
    })
  ).body;
  const base = `/api/weekends/${past.id}`;
  const item = (await call(orga.cookie, 'POST', `${base}/program/items`, dinner)).body.items[0];
  const doc = `${base}/program/items/${item.id}/documents?title=Buchung`;
  const stored = await upload(orga.cookie, doc, PDF('a'), 'application/pdf');
  assert.equal(stored.status, 201);
  const documentId = String(stored.body.documents[0].id);
  assert.equal((await call(admin, 'POST', `${base}/close`)).status, 200);

  const closed = 409;
  assert.equal((await call(orga.cookie, 'POST', `${base}/program/items`, flight)).status, closed);
  assert.equal(
    (await call(orga.cookie, 'PUT', `${base}/program/items/${item.id}`, dinner)).status,
    closed,
  );
  assert.equal(
    (await call(orga.cookie, 'DELETE', `${base}/program/items/${item.id}`)).status,
    closed,
  );
  assert.equal(
    (
      await call(anna.cookie, 'PUT', `${base}/program/items/${item.id}/attendance`, {
        attending: true,
      })
    ).status,
    closed,
  );
  assert.equal((await upload(orga.cookie, doc, PDF('b'), 'application/pdf')).status, closed);
  assert.equal(
    (await call(orga.cookie, 'DELETE', `${base}/program/documents/${documentId}`)).status,
    closed,
  );
  const seen = await call(anna.cookie, 'GET', `${base}/program`);
  assert.equal(seen.status, 200);
  assert.equal(seen.body.items.length, 1);
  assert.equal(seen.body.documents.length, 1);
});

test('F6.6 a personal document for an excursion only for a signed-up person, other items as before', async (t) => {
  const { call, upload, orga, anna, ben, base } = await setup(t);
  const trip = (await call(orga.cookie, 'POST', `${base}/program/items`, dinner)).body.items[0];
  const hotel = (
    await call(orga.cookie, 'POST', `${base}/program/items`, {
      ...flight,
      kind: 'hotel',
      title: 'Hotel Ribeira',
    })
  ).body.items.find((i: Json) => i.title === 'Hotel Ribeira');
  const own = `${base}/program/items/${trip.id}/documents?title=Ticket&personId=${anna.id}`;
  const refused = await upload(anna.cookie, own, PDF('ticket'), 'application/pdf');
  assert.equal(refused.status, 409, 'not signed up');
  assert.equal(
    (await upload(orga.cookie, own, PDF('ticket'), 'application/pdf')).status,
    409,
    'an organizer uploads for her only once she is signed up either',
  );
  assert.equal((await call(anna.cookie, 'GET', `${base}/program`)).body.documents.length, 0);

  await call(anna.cookie, 'PUT', `${base}/program/items/${trip.id}/attendance`, {
    attending: true,
  });
  assert.equal((await upload(anna.cookie, own, PDF('ticket'), 'application/pdf')).status, 201);
  const benOwn = `${base}/program/items/${trip.id}/documents?title=Ticket&personId=${ben.id}`;
  assert.equal((await upload(ben.cookie, benOwn, PDF('x'), 'application/pdf')).status, 409);

  // A hotel takes a personal document without any sign-up (F6.6).
  const room = `${base}/program/items/${hotel.id}/documents?title=Buchung&personId=${ben.id}`;
  assert.equal((await upload(ben.cookie, room, PDF('room'), 'application/pdf')).status, 201);
});

test('F6.3 a document over 20 MB is refused with its reason, up to 20 MB it goes up', async (t) => {
  const { call, upload, orga, base } = await setup(t);
  const item = (await call(orga.cookie, 'POST', `${base}/program/items`, flight)).body.items[0];
  const docs = `${base}/program/items/${item.id}/documents?title=Gross`;
  const sized = (size: number) =>
    Buffer.concat([PDF('big'), Buffer.alloc(size - PDF('big').length)]);
  const limit = 20 * 1024 * 1024;
  const reason = { error: 'validation', reason: 'too_large', field: 'file' };
  for (const size of [limit + 1, limit + 4096, 3 * limit]) {
    const over = await upload(orga.cookie, docs, sized(size), 'application/pdf');
    assert.deepEqual([over.status, over.body], [400, reason], `${size} bytes`);
  }
  assert.equal((await call(orga.cookie, 'GET', `${base}/program`)).body.documents.length, 0);
  assert.equal((await upload(orga.cookie, docs, sized(limit), 'application/pdf')).status, 201);
});
