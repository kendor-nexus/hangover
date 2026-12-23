import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  mutationSchema,
  uuidv7,
  type Actor,
  type Mutation,
  type MutationInput,
} from '@hangover/shared';
import { buildApp } from '../app.ts';
import { allRows, getRow } from '../db/database.ts';
import { testDatabase } from '../db/test-db.ts';
import { modules } from '../modules/index.ts';
import { addOption, fixOption } from '../modules/dates/dates.ts';
import {
  getResponses,
  progress as responsesProgress,
  setResponse,
} from '../modules/responses/responses.ts';
import { bootstrapAdmin } from './auth.ts';
import type { MutationContext, MutationHandlers } from './context.ts';
import { recordHistory } from './history.ts';
import { applyMutation, readSnapshot, type StatePart } from './sync.ts';
import { contextFor, days, NOW, rejects, seedPeople, seedWeekend } from './test-support.ts';
import { updatePerson } from './persons.ts';

const handlers: MutationHandlers = Object.assign({}, ...modules.map((m) => m.mutations ?? {}));
const parts = modules.flatMap((m): StatePart[] =>
  m.state ? [[m.name as StatePart[0], m.state]] : [],
);

/** Weekend with date; Renzo organizes, Pöl takes part, Sandor is not in it. */
function setup(t: TestContext, dated = true) {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const as = (actor: Actor, now = NOW) =>
    contextFor(db, actor, { progress: [responsesProgress], now });
  const id = seedWeekend(as(people.admin), people, { dated });
  const version = () =>
    getRow<{ version: number }>(db, 'SELECT version FROM weekend WHERE id = ?', id)!.version;
  const answerOf = (personId: string) =>
    getResponses(as(people.admin), id).responses.find((r) => r.personId === personId)!;
  return { db, people, as, id, version, answerOf };
}

/** Order of the queue as the device sends it, parsed like the route does. */
const order = (input: Omit<MutationInput, 'id'> & { id?: string }): Mutation =>
  mutationSchema.parse({ id: uuidv7(NOW.getTime()), ...input });

test('F10.3 a repeated order is only confirmed and changes nothing', (t) => {
  const { db, people, as, id, version, answerOf } = setup(t);
  const me = people.participant.personId;
  const yes = order({
    type: 'responses.response',
    baseVersion: version(),
    payload: { personId: me, answer: 'yes', note: 'Gerne' },
  });
  const before = version();
  const first = applyMutation(as(people.participant), id, yes, handlers);
  assert.deepEqual(first, { id: yes.id, version: before + 1, duplicate: false });
  const stamp = () =>
    getRow<{ updated_at: string }>(db, 'SELECT updated_at FROM response')!.updated_at;
  const written = stamp();

  const again = applyMutation(as(people.participant, days(1)), id, yes, handlers);
  assert.deepEqual(again, { id: yes.id, version: before + 1, duplicate: true });
  assert.equal(stamp(), written, 'the response was not written again');
  assert.deepEqual([answerOf(me).answer, answerOf(me).note], ['yes', 'Gerne']);
  assert.equal(allRows(db, 'SELECT id FROM mutation').length, 1);
});

test('F10.3 a repeat after a later change does not undo that change', (t) => {
  const { people, as, id, version, answerOf } = setup(t);
  const me = people.participant.personId;
  const yes = order({
    type: 'responses.response',
    baseVersion: version(),
    payload: { personId: me, answer: 'yes' },
  });
  applyMutation(as(people.participant), id, yes, handlers);
  // The acknowledgement got lost; meanwhile the organizer corrects the answer.
  setResponse(as(people.organizer), id, me, { answer: 'no' });
  const after = version();
  assert.equal(applyMutation(as(people.participant), id, yes, handlers).duplicate, true);
  assert.equal(answerOf(me).answer, 'no');
  assert.equal(version(), after);
});

test('F10.3 an order that creates an entry creates it once, however often it comes', (t) => {
  const { db, people, as, id, version } = setup(t);
  // Stand-in for orders that add something, such as an expense: one history entry each time.
  const adding: MutationHandlers = {
    'dates.answer': (ctx, weekendId, payload) =>
      recordHistory(ctx, {
        weekendId,
        action: 'created',
        subjectType: 'test',
        subjectId: payload.optionId,
        subjectLabel: 'Eintrag',
      }),
  };
  const add = order({
    type: 'dates.answer',
    baseVersion: version(),
    payload: { optionId: 'x', answer: 'yes' },
  });
  for (let i = 0; i < 3; i++) applyMutation(as(people.participant), id, add, adding);
  assert.equal(allRows(db, 'SELECT id FROM history_entry').length, 1);
});

test('F10.3 a refused order notes nothing, so it may come again later', (t) => {
  const { db, people, as, id, version, answerOf } = setup(t, false);
  const me = people.participant.personId;
  const yes = order({
    type: 'responses.response',
    baseVersion: version(),
    payload: { personId: me, answer: 'yes' },
  });
  rejects(() => applyMutation(as(people.participant), id, yes, handlers), 409, 'no date yet');
  assert.equal(allRows(db, 'SELECT id FROM mutation').length, 0);
  assert.equal(answerOf(me).answer, null);

  const poll = addOption(as(people.organizer), id, {
    startsOn: '2027-09-23',
    endsOn: '2027-09-26',
  });
  fixOption(as(people.organizer), id, poll.options[0]!.id);
  assert.equal(applyMutation(as(people.participant), id, yes, handlers).duplicate, false);
  assert.equal(answerOf(me).answer, 'yes');
});

test('F10.3 rights: the store of the module decides, a foreign id is refused', (t) => {
  const { db, people, as, id, version } = setup(t);
  const other = order({
    type: 'responses.response',
    baseVersion: version(),
    payload: { personId: people.organizer.personId, answer: 'no' },
  });
  rejects(() => applyMutation(as(people.participant), id, other, handlers), 403, 'for another');
  rejects(() => applyMutation(as(people.outsider), id, other, handlers), 404, 'not in it');
  assert.equal(allRows(db, 'SELECT id FROM mutation').length, 0);

  const mine = order({
    type: 'responses.response',
    baseVersion: version(),
    payload: { personId: people.participant.personId, answer: 'yes' },
  });
  applyMutation(as(people.participant), id, mine, handlers);
  const stolen = { ...mine, payload: { personId: people.organizer.personId, answer: 'no' } };
  rejects(
    () => applyMutation(as(people.organizer), id, stolen as Mutation, handlers),
    409,
    'id of another person',
  );
});

test('F10.5 an order from an older version still applies, the module learns both versions', (t) => {
  const { people, as, id, version, answerOf } = setup(t);
  const me = people.participant.personId;
  const seen: Pick<MutationContext, 'baseVersion' | 'version'>[] = [];
  const spying: MutationHandlers = {
    'responses.response': (ctx, weekendId, { personId, ...input }) => {
      seen.push({ baseVersion: ctx.baseVersion, version: ctx.version });
      setResponse(ctx, weekendId, personId, input);
    },
  };
  // Device A answers offline on version n; device B (the organizer) changes it meanwhile.
  const offline = order({
    type: 'responses.response',
    baseVersion: version(),
    payload: { personId: me, answer: 'maybe' },
  });
  setResponse(as(people.organizer), id, me, { answer: 'no' });
  const result = applyMutation(as(people.participant), id, offline, spying);
  assert.deepEqual(seen, [{ baseVersion: offline.baseVersion, version: offline.baseVersion + 1 }]);
  assert.equal(result.version, offline.baseVersion + 2);
  assert.equal(answerOf(me).answer, 'maybe', 'the change transferred last wins');
});

test('F10.3 the snapshot holds the whole state, or only the version if nothing changed', (t) => {
  const { people, as, id, version } = setup(t);
  const full = readSnapshot(as(people.participant), id, undefined, parts);
  assert.equal(full.version, version());
  assert.equal(full.weekend?.id, id);
  assert.deepEqual(Object.keys(full.modules ?? {}).sort(), [
    'dates',
    'expenses',
    'photos',
    'program',
    'responses',
  ]);
  assert.equal(full.modules?.responses.counts.open, 2);

  assert.deepEqual(readSnapshot(as(people.participant), id, version(), parts), {
    version: version(),
  });
  setResponse(as(people.organizer), id, people.organizer.personId, { answer: 'yes' });
  const changed = readSnapshot(as(people.participant), id, full.version, parts);
  assert.equal(changed.version, full.version + 1);
  assert.equal(changed.modules?.responses.counts.yes, 1);
  rejects(() => readSnapshot(as(people.outsider), id, undefined, parts), 404, 'not in it');
});

test('F10.3 a new name moves the version of her weekends, devices load it', (t) => {
  const { people, as, id, version } = setup(t);
  const before = readSnapshot(as(people.participant), id, undefined, parts);
  updatePerson(as(people.admin), people.organizer.personId, { name: 'Reto' });
  assert.equal(version(), before.version + 1);
  const after = readSnapshot(as(people.participant), id, before.version, parts);
  assert.ok(after.weekend?.participants.some((p) => p.name === 'Reto'));
});

test('F10.3 API: orders and snapshot over HTTP, nothing kept in the browser cache', async (t) => {
  const db = testDatabase(t);
  const app = await buildApp({
    version: '1.0.0',
    db,
    baseUrl: 'https://hangover.test',
    timeZone: 'Europe/Zurich',
  });
  t.after(() => app.close());
  const signIn = await app.inject({
    method: 'POST',
    url: '/api/auth/invite/session',
    payload: { token: bootstrapAdmin(db, new Date())! },
  });
  const cookie = String(signIn.headers['set-cookie']).split(';')[0]!;
  const me = (await app.inject({ url: '/api/me', headers: { cookie } })).json().person.id;
  const created = await app.inject({
    method: 'POST',
    url: '/api/weekends',
    headers: { cookie },
    payload: {
      title: 'Weekend 2027',
      startsOn: '2027-09-23',
      endsOn: '2027-09-26',
      participants: [{ personId: me, role: 'organizer' }],
    },
  });
  const base = `/api/weekends/${created.json().id}`;

  const snapshot = await app.inject({ url: `${base}/snapshot`, headers: { cookie } });
  assert.equal(snapshot.statusCode, 200);
  assert.equal(snapshot.headers['cache-control'], 'no-store');
  const { version } = snapshot.json();
  const send = (body: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: `${base}/mutations`, headers: { cookie }, payload: body });
  const body = {
    id: uuidv7(),
    type: 'responses.response',
    baseVersion: version,
    payload: { personId: me, answer: 'yes' },
  };
  assert.deepEqual((await send(body)).json(), {
    id: body.id,
    version: version + 1,
    duplicate: false,
  });
  assert.equal((await send(body)).json().duplicate, true);
  assert.equal((await send({ ...body, id: uuidv7(), type: 'unknown' })).statusCode, 400);
  assert.equal((await send({ ...body, id: 'not-a-uuid' })).statusCode, 400);
  const since = await app.inject({
    url: `${base}/snapshot?since=${version + 1}`,
    headers: { cookie },
  });
  assert.deepEqual(Object.keys(since.json()).sort(), ['lists', 'version']);
  assert.equal(since.json().version, version + 1);

  const docs = (await app.inject({ url: '/api/docs', headers: { cookie } })).json();
  const path = docs.paths['/api/weekends/{weekendId}/snapshot'].get;
  assert.ok(path.parameters.some((p: { name: string; in: string }) => p.in === 'query'));
  assert.ok(docs.paths['/api/weekends/{weekendId}/mutations'].post.requestBody);
});
