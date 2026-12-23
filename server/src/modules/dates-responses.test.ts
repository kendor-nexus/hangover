import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { addPerson, callerOf, signInAdmin, testApp } from '../test-app.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Whole path through the API: poll, fixing, responses, rights and the description (F11.1). */
async function setup(t: TestContext) {
  const { app, db } = await testApp(t);
  const call = callerOf(app);
  const admin = await signInAdmin(app, db);
  const person = (name: string) => addPerson(app, admin, name);
  return { app, admin, call, person };
}

test('F3, F5.3, F11.1 poll to responses through the API, rights as in the store', async (t) => {
  const { app, admin, call, person } = await setup(t);
  const orga = await person('Renzo');
  const pad = await person('Pöl');
  const outside = await person('Sandor');
  const weekend = (
    await call(admin, 'POST', '/api/weekends', {
      title: 'Weekend 2027',
      participants: [
        { personId: orga.id, role: 'organizer' },
        { personId: pad.id, role: 'participant' },
      ],
      settings: {
        datesMode: 'app',
        responsesMode: 'app',
        destinationMode: 'app',
        pollConfirms: true,
      },
    })
  ).body;
  const base = `/api/weekends/${weekend.id}`;

  const proposal = (
    await call(orga.cookie, 'POST', `${base}/dates/options`, {
      startsOn: '2027-09-16',
      endsOn: '2027-09-19',
    })
  ).body;
  assert.equal(
    (
      await call(orga.cookie, 'POST', `${base}/dates/options`, {
        startsOn: '2027-09-19',
        endsOn: '2027-09-16',
      })
    ).status,
    400,
    'end before start',
  );
  assert.equal(
    (
      await call(pad.cookie, 'POST', `${base}/dates/options`, {
        startsOn: '2027-10-01',
        endsOn: '2027-10-03',
      })
    ).status,
    403,
  );
  assert.equal((await call(outside.cookie, 'GET', `${base}/dates`)).status, 404);
  const second = (
    await call(orga.cookie, 'POST', `${base}/dates/options`, {
      startsOn: '2027-09-23',
      endsOn: '2027-09-26',
    })
  ).body;
  const [first, other] = second.options as Json[];
  assert.equal(proposal.options.length, 1);

  assert.equal(
    (
      await call(pad.cookie, 'PUT', `${base}/dates/options/${first!.id}/answer`, {
        answer: 'ifneeded',
      })
    ).status,
    200,
  );
  assert.equal(
    (await call(pad.cookie, 'PUT', `${base}/dates/options/${other!.id}/answer`, { answer: 'no' }))
      .status,
    200,
  );
  assert.equal(
    (
      await call(pad.cookie, 'PUT', `${base}/dates/options/${first!.id}/answer`, {
        answer: 'maybe',
      })
    ).status,
    400,
    'unknown answer',
  );
  assert.equal((await call(pad.cookie, 'GET', `${base}/responses`)).body.counts.open, 2);
  assert.equal(
    (await call(pad.cookie, 'PATCH', `${base}/responses/${pad.id}`, { answer: 'yes' })).status,
    409,
    'before the date',
  );

  assert.equal(
    (await call(pad.cookie, 'POST', `${base}/dates/fix`, { optionId: first!.id })).status,
    403,
  );
  const fixed = await call(orga.cookie, 'POST', `${base}/dates/fix`, { optionId: first!.id });
  assert.equal(fixed.status, 200);
  assert.deepEqual([fixed.body.startsOn, fixed.body.state], ['2027-09-16', 'responses']);

  const responses = (await call(pad.cookie, 'GET', `${base}/responses`)).body;
  assert.deepEqual(responses.counts, { yes: 0, maybe: 1, no: 0, open: 1 });
  assert.deepEqual(
    (responses.responses as Json[]).map((r) => [r.name, r.answer]),
    [
      ['Pöl', 'maybe'],
      ['Renzo', null],
    ],
  );
  assert.equal(
    (
      await call(pad.cookie, 'PATCH', `${base}/responses/${pad.id}`, {
        answer: 'yes',
        note: 'Gerne',
      })
    ).body.counts.yes,
    1,
  );
  assert.equal(
    (await call(pad.cookie, 'PATCH', `${base}/responses/${orga.id}`, { answer: 'no' })).status,
    403,
  );
  assert.equal(
    (await call(orga.cookie, 'PATCH', `${base}/responses/${pad.id}`, { answer: 'no' })).body.counts
      .no,
    1,
  );

  const docs = (await call(admin, 'GET', '/api/docs')).body;
  const paths = Object.keys(docs.paths as Json);
  for (const path of [
    '/api/weekends/{weekendId}/dates',
    '/api/weekends/{weekendId}/dates/options',
    '/api/weekends/{weekendId}/dates/options/{optionId}',
    '/api/weekends/{weekendId}/dates/options/{optionId}/answer',
    '/api/weekends/{weekendId}/dates/fix',
    '/api/weekends/{weekendId}/responses',
    '/api/weekends/{weekendId}/responses/{personId}',
  ]) {
    assert.ok(paths.includes(path), `${path} in /api/docs`);
  }
  assert.ok(app);
});

test('F11.1: dates and responses need a session, a JSON body and the own origin', async (t) => {
  const { app, admin } = await setup(t);
  const url = '/api/weekends/1/dates/options';
  const payload = { startsOn: '2027-09-16', endsOn: '2027-09-19' };
  assert.equal((await app.inject({ method: 'POST', url, payload })).statusCode, 401);
  assert.equal(
    (await app.inject({ method: 'GET', url: '/api/weekends/1/responses' })).statusCode,
    401,
  );
  const foreign = await app.inject({
    method: 'POST',
    url,
    headers: { cookie: admin, origin: 'https://evil.example' },
    payload,
  });
  assert.equal(foreign.statusCode, 403);
  const text = await app.inject({
    method: 'POST',
    url,
    headers: { cookie: admin, 'content-type': 'text/plain' },
    payload: JSON.stringify(payload),
  });
  assert.equal(text.statusCode, 415);
});
