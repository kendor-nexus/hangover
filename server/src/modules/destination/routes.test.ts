import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { DestinationFinding } from '@hangover/shared';
import { solidPng } from '../../external/fake-images.ts';
import { getRow } from '../../db/database.ts';
import { addPerson, signInAdmin, testApp } from '../../test-app.ts';

const fixture = readFileSync(
  new URL('../../../../shared/fixtures/shortlist-2027.json', import.meta.url),
  'utf8',
);

type Api = (
  method: string,
  url: string,
  payload?: unknown,
  cookie?: string,
) => Promise<{
  status: number;
  json: () => unknown;
  headers: Record<string, unknown>;
  raw: Buffer;
}>;

/**
 * App with a captured log, an administrator and the weekend of Orga, Anna and Ben, all three with
 * their confirmation entered through the responses module (D1).
 */
async function setup(t: TestContext) {
  const { app, db, lines } = await testApp(t, { files: true, log: true });
  const call: Api = async (method, url, payload, cookie) => {
    const response = await app.inject({
      method: method as 'GET',
      url,
      payload: payload as string,
      headers: cookie ? { cookie } : {},
    });
    return {
      status: response.statusCode,
      json: () => response.json(),
      headers: response.headers,
      raw: response.rawPayload,
    };
  };
  const admin = await signInAdmin(app, db);
  const person = (name: string) => addPerson(app, admin, name);
  const [orga, anna, ben] = [await person('Orga'), await person('Anna'), await person('Ben')];
  const weekend = (
    await call(
      'POST',
      '/api/weekends',
      {
        title: 'Weekend 2027',
        startsOn: '2027-09-23',
        endsOn: '2027-09-26',
        participants: [
          { personId: orga.id, role: 'organizer' },
          { personId: anna.id, role: 'participant' },
          { personId: ben.id, role: 'participant' },
        ],
        settings: {
          datesMode: 'app',
          responsesMode: 'app',
          destinationMode: 'app',
          pollConfirms: false,
        },
      },
      admin,
    )
  ).json() as { id: string };
  const base = `/api/weekends/${weekend.id}`;
  for (const who of [orga, anna, ben]) {
    const confirmed = await call(
      'PATCH',
      `${base}/responses/${who.id}`,
      { answer: 'yes' },
      who.cookie,
    );
    assert.equal(confirmed.status, 200);
  }
  return { app, db, call, admin, orga, anna, ben, base, lines };
}

test('F4.8, F11.1: no answer, log or history holds another person’s vote, not even for the administrator', async (t) => {
  const { db, call, admin, orga, anna, ben, base, lines } = await setup(t);
  const preview = await call('PUT', `${base}/shortlist/preview`, JSON.parse(fixture), orga.cookie);
  assert.equal(preview.status, 200);
  const taken = (
    await call('POST', `${base}/shortlist/take`, { start: true }, orga.cookie)
  ).json() as DestinationFinding;
  const round = taken.rounds[0]!;
  const [first] = taken.shortlist;
  // Anna says yes to Budapest and no to all others: distinct markers of her vote.
  const annas = {
    answers: Object.fromEntries(taken.shortlist.map((d) => [d.id, d.id === first!.id])),
  };
  const saved = await call('PUT', `${base}/rounds/${round.id}/ballot`, annas, anna.cookie);
  assert.equal(saved.status, 200);
  assert.deepEqual((saved.json() as DestinationFinding).myBallot, annas);

  for (const [who, cookie] of [
    ['Ben', ben.cookie],
    ['Orga', orga.cookie],
    ['administrator', admin],
  ] as const) {
    const view = (
      await call('GET', `${base}/destination-finding`, undefined, cookie)
    ).json() as DestinationFinding;
    assert.equal(view.myBallot, null, who);
    assert.ok(
      view.rounds[0]!.entries.every((e) => e.yes === null),
      `${who}: no interim result`,
    );
    assert.ok(!JSON.stringify(view).includes('"answers"'), `${who}: no ballot at all`);
  }
  // The administrator neither votes without a confirmation nor reads ballots of others.
  assert.equal((await call('PUT', `${base}/rounds/${round.id}/ballot`, annas, admin)).status, 403);
  const log = lines.join('');
  assert.ok(log.includes(`/rounds/${round.id}/ballot`), 'the request is logged');
  assert.ok(!log.includes('"answers"') && !log.includes(first!.id), 'but not the vote');
  assert.equal(getRow<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM history_entry')!.n, 0);

  // One ballot gives no result (F4.22); with Ben's it ends, and only the results stay (D2).
  const end = () => call('POST', `${base}/rounds/${round.id}/end`, undefined, orga.cookie);
  assert.equal((await end()).status, 409);
  const bens = { answers: Object.fromEntries(taken.shortlist.map((d) => [d.id, false])) };
  assert.equal(
    (await call('PUT', `${base}/rounds/${round.id}/ballot`, bens, ben.cookie)).status,
    200,
  );
  assert.equal((await end()).status, 200);
  const after = (
    await call('GET', `${base}/destination-finding`, undefined, anna.cookie)
  ).json() as DestinationFinding;
  assert.equal(after.rounds[0]!.entries[0]!.yes, 1);
  assert.equal(after.myBallot, null);
  assert.equal(getRow<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM vote')!.n, 0);
});

test('D1: a withdrawn confirmation or a removed participant loses the ballot of the running round', async (t) => {
  const { db, call, admin, orga, anna, ben, base } = await setup(t);
  const shortlist = {
    destinations: (JSON.parse(fixture) as { destinations: unknown[] }).destinations.slice(0, 3),
  };
  assert.equal(
    (await call('PUT', `${base}/shortlist/preview`, shortlist, orga.cookie)).status,
    200,
  );
  const taken = (
    await call('POST', `${base}/shortlist/take`, { start: true }, orga.cookie)
  ).json() as DestinationFinding;
  const round = taken.rounds[0]!;
  const all = { answers: Object.fromEntries(taken.shortlist.map((d) => [d.id, true])) };
  const ballot = async (cookie: string) =>
    (await call('PUT', `${base}/rounds/${round.id}/ballot`, all, cookie)).status;
  const respond = async (answer: string) =>
    (await call('PATCH', `${base}/responses/${ben.id}`, { answer }, ben.cookie)).status;
  const votesOf = (id: string) =>
    getRow<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM vote WHERE person_id = ?', id)!.n;
  const view = async () =>
    (
      (
        await call('GET', `${base}/destination-finding`, undefined, orga.cookie)
      ).json() as DestinationFinding
    ).rounds[0]!;

  assert.equal(await ballot(ben.cookie), 200);
  assert.equal(votesOf(ben.id), 3);
  // Ben withdraws: his ballot goes and he votes no more, until he confirms again.
  assert.equal(await respond('no'), 200);
  assert.equal(votesOf(ben.id), 0);
  assert.ok(!(await view()).voters.includes(ben.id));
  assert.equal(await ballot(ben.cookie), 403);
  assert.equal(await respond('yes'), 200);
  assert.ok((await view()).missing.includes(ben.id));
  assert.equal(await ballot(ben.cookie), 200);
  assert.equal(await ballot(anna.cookie), 200);
  // Removed from the weekend, Ben loses his ballot; Orga's then ends the round without it.
  const removed = await call('DELETE', `${base}/participants/${ben.id}`, undefined, admin);
  assert.equal(removed.status, 200);
  assert.equal(votesOf(ben.id), 0);
  assert.deepEqual((await view()).missing, [orga.id]);
  assert.equal(await ballot(orga.cookie), 200);
  const ended = await view();
  assert.equal(ended.endedBy, 'complete');
  assert.deepEqual(
    ended.entries.map((e) => e.yes),
    [2, 2, 2],
  );
});

test('F4.11, F11.5: the API takes the shortlist into the preview or names destination and field', async (t) => {
  const { call, orga, anna, base } = await setup(t);
  const data = JSON.parse(fixture) as { destinations: Record<string, unknown>[] };
  delete data.destinations[2]!.nightlife;
  const refused = await call('PUT', `${base}/shortlist/preview`, data, orga.cookie);
  assert.equal(refused.status, 400);
  const body = refused.json() as { error: string; message: string };
  assert.equal(body.error, 'validation');
  assert.match(body.message, /destinations/);
  assert.match(body.message, /nightlife/);
  assert.equal(
    (
      (
        await call('GET', `${base}/destination-finding`, undefined, orga.cookie)
      ).json() as DestinationFinding
    ).preview,
    null,
  );
  assert.equal(
    (await call('PUT', `${base}/shortlist/preview`, JSON.parse(fixture), anna.cookie)).status,
    403,
  );
  const preview = (
    await call('PUT', `${base}/shortlist/preview`, JSON.parse(fixture), orga.cookie)
  ).json() as DestinationFinding;
  assert.equal(preview.preview?.length, 35);
  assert.equal(preview.stage, 'empty');
  const template = (
    await call('GET', `${base}/shortlist/template?count=12&lang=de`, undefined, anna.cookie)
  ).json() as {
    text: string;
  };
  assert.match(template.text, /^Ermittle 12 Reiseziele/);
});

test('F4.1: a refused take names its cause, and everything stays in the preview', async (t) => {
  const { call, orga, anna, ben, base } = await setup(t);
  const destinations = (JSON.parse(fixture) as { destinations: unknown[] }).destinations;
  const take = async () => {
    const response = await call('POST', `${base}/shortlist/take`, { start: true }, orga.cookie);
    return [response.status, (response.json() as { message?: string }).message];
  };
  const preview = async (n: number) =>
    (
      await call(
        'PUT',
        `${base}/shortlist/preview`,
        { destinations: destinations.slice(0, n) },
        orga.cookie,
      )
    ).status;
  const finding = async () =>
    (
      await call('GET', `${base}/destination-finding`, undefined, orga.cookie)
    ).json() as DestinationFinding;

  assert.deepEqual(await take(), [409, 'There is no shortlist in the preview']);
  assert.equal(await preview(1), 200);
  assert.deepEqual(await take(), [409, 'Fewer than two destinations can be booked']);
  assert.equal(await preview(3), 200);
  for (const who of [anna, ben]) {
    await call('PATCH', `${base}/responses/${who.id}`, { answer: 'no' }, who.cookie);
  }
  assert.deepEqual(await take(), [409, 'A round starts only with at least two voters']);
  const kept = await finding();
  assert.deepEqual([kept.stage, kept.preview?.length, kept.shortlist.length], ['empty', 3, 0]);
  await call('PATCH', `${base}/responses/${anna.id}`, { answer: 'yes' }, anna.cookie);
  assert.equal((await take())[0], 200);
  assert.equal(await preview(3), 409);
  assert.deepEqual(await take(), [409, 'There is no shortlist in the preview']);
});

test('F4.12: pictures come from the API with their type, the own one as raw upload', async (t) => {
  const { app, call, orga, anna, base } = await setup(t);
  const view = (
    await call('PUT', `${base}/shortlist/preview`, JSON.parse(fixture), orga.cookie)
  ).json() as DestinationFinding;
  const budapest = view.preview![0]!;
  const upload = await app.inject({
    method: 'POST',
    url: `${base}/destinations/${budapest.id}/images`,
    headers: { cookie: orga.cookie, 'content-type': 'image/png' },
    payload: Buffer.from(solidPng(6, 4, [10, 20, 30])),
  });
  assert.equal(upload.statusCode, 200);
  const own = (upload.json() as DestinationFinding).preview![0]!.images.find((i) => i.chosen)!;
  // Stored without language: the UI names an own picture in its own words.
  assert.deepEqual([own.source, own.title], ['own', '']);
  const url = `${base}/destinations/${budapest.id}/images/${own.id}`;
  assert.equal((await call('GET', url, undefined, anna.cookie)).status, 404, 'preview hidden');
  const picture = await call('GET', url, undefined, orga.cookie);
  assert.equal(picture.status, 200);
  assert.equal(picture.headers['content-type'], 'image/png');
  assert.match(String(picture.headers['cache-control']), /immutable/);
  assert.deepEqual(picture.raw, Buffer.from(solidPng(6, 4, [10, 20, 30])));
  const svg = await app.inject({
    method: 'POST',
    url: `${base}/destinations/${budapest.id}/images`,
    headers: { cookie: orga.cookie, 'content-type': 'image/svg+xml' },
    payload: '<svg/>',
  });
  assert.equal(svg.statusCode, 415);
  for (const payload of [undefined, { a: 1 }]) {
    const wrong = await app.inject({
      method: 'POST',
      url: `${base}/destinations/${budapest.id}/images`,
      headers: { cookie: orga.cookie },
      ...(payload ? { payload } : {}),
    });
    assert.deepEqual([wrong.statusCode, wrong.json().reason], [400, 'wrong_content_type']);
  }
});

test('F4.23: a picture of Commons by the page of its file is loaded with credit and chosen', async (t) => {
  const { call, orga, anna, base } = await setup(t);
  const view = (
    await call('PUT', `${base}/shortlist/preview`, JSON.parse(fixture), orga.cookie)
  ).json() as DestinationFinding;
  const budapest = view.preview![0]!;
  const commons = `${base}/destinations/${budapest.id}/images/commons`;
  const page = 'https://commons.wikimedia.org/wiki/File:Budapest_Parliament_(4).jpg';

  const added = await call('POST', commons, { url: page }, orga.cookie);
  assert.equal(added.status, 200);
  const images = (added.json() as DestinationFinding).preview![0]!.images;
  const chosen = images.filter((i) => i.chosen);
  assert.equal(chosen.length, 1);
  assert.equal(chosen[0]!.title, 'Budapest Parliament (4)');
  assert.equal(chosen[0]!.author, 'Fake-Fotograf');
  assert.equal(chosen[0]!.license, 'CC BY 4.0');
  assert.equal(
    chosen[0]!.sourceUrl,
    'https://commons.wikimedia.org/wiki/File:Budapest_Parliament_(4).jpg',
  );
  const picture = await call(
    'GET',
    `${base}/destinations/${budapest.id}/images/${chosen[0]!.id}`,
    undefined,
    orga.cookie,
  );
  assert.equal(picture.status, 200);

  // No picture chosen, then the same page again chooses the existing one without a copy.
  await call('PUT', `${base}/destinations/${budapest.id}/image`, { imageId: null }, orga.cookie);
  const again = (
    await call('POST', commons, { url: page }, orga.cookie)
  ).json() as DestinationFinding;
  const after = again.preview![0]!.images;
  assert.equal(after.filter((i) => i.sourceUrl === chosen[0]!.sourceUrl).length, 1);
  assert.equal(after.find((i) => i.chosen)!.id, chosen[0]!.id);

  for (const url of [
    'https://example.org/wiki/File:Budapest.jpg',
    'https://commons.wikimedia.org/wiki/Category:Budapest',
    'kein Link',
  ]) {
    const refused = await call('POST', commons, { url }, orga.cookie);
    assert.deepEqual(
      [refused.status, (refused.json() as { reason: string; field: string }).reason],
      [400, 'invalid'],
      url,
    );
  }
  const missing = await call(
    'POST',
    commons,
    { url: 'https://commons.wikimedia.org/wiki/File:Fehlt.jpg' },
    orga.cookie,
  );
  assert.deepEqual(
    [missing.status, (missing.json() as { reason: string; field: string }).field],
    [400, 'url'],
  );
  assert.equal((missing.json() as { reason: string }).reason, 'not_an_image');
  assert.equal((await call('POST', commons, { url: page }, anna.cookie)).status, 403);
});

test('F2.4: with the step outside the app organizers enter the destination, no rounds run', async (t) => {
  const { call, orga, anna, base } = await setup(t);
  await call('PATCH', base, { settings: { destinationMode: 'external' } }, orga.cookie);
  assert.equal(
    (await call('PUT', `${base}/shortlist/preview`, JSON.parse(fixture), orga.cookie)).status,
    409,
  );
  assert.equal(
    (await call('PUT', `${base}/destination-finding/destination`, { text: 'Porto' }, anna.cookie))
      .status,
    403,
  );
  const entered = await call(
    'PUT',
    `${base}/destination-finding/destination`,
    { text: 'Porto' },
    orga.cookie,
  );
  assert.equal(entered.status, 200);
  const weekend = (await call('GET', base, undefined, anna.cookie)).json() as {
    destination: string;
    state: string;
  };
  assert.equal(weekend.destination, 'Porto');
  assert.equal(weekend.state, 'organisation');
});

test('F11.1: /api/docs lists every endpoint of the destination finding', async (t) => {
  const { call, orga } = await setup(t);
  const docs = (await call('GET', '/api/docs', undefined, orga.cookie)).json() as {
    paths: Record<string, Record<string, unknown>>;
  };
  const expected = {
    '/api/weekends/{weekendId}/destination-finding': ['get'],
    '/api/weekends/{weekendId}/destination-finding/destination': ['put'],
    '/api/weekends/{weekendId}/destination-finding/switch': ['post'],
    '/api/weekends/{weekendId}/shortlist/template': ['get'],
    '/api/weekends/{weekendId}/shortlist/preview': ['put', 'delete'],
    '/api/weekends/{weekendId}/shortlist/take': ['post'],
    '/api/weekends/{weekendId}/destinations/{destinationId}': ['put', 'delete'],
    '/api/weekends/{weekendId}/destinations/{destinationId}/image': ['put'],
    '/api/weekends/{weekendId}/destinations/{destinationId}/images': ['post'],
    '/api/weekends/{weekendId}/destinations/{destinationId}/images/{imageId}': ['get'],
    '/api/weekends/{weekendId}/rounds': ['post'],
    '/api/weekends/{weekendId}/rounds/{roundId}': ['patch'],
    '/api/weekends/{weekendId}/rounds/{roundId}/ballot': ['put'],
    '/api/weekends/{weekendId}/rounds/{roundId}/end': ['post'],
  };
  for (const [url, methods] of Object.entries(expected)) {
    assert.deepEqual(Object.keys(docs.paths[url] ?? {}).sort(), methods.sort(), url);
  }
  const image = docs.paths[
    '/api/weekends/{weekendId}/destinations/{destinationId}/images/{imageId}'
  ]!.get as { responses: Record<string, { content?: Record<string, unknown> }> };
  assert.ok(image.responses[200]?.content?.['image/*']);
});
