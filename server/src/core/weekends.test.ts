import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Actor } from '@hangover/shared';
import { testDatabase } from '../db/test-db.ts';
import { run, type Database } from '../db/database.ts';
import { progress as responsesProgress, setResponse } from '../modules/responses/responses.ts';
import { injectorOf, signInAdmin, testApp } from '../test-app.ts';
import {
  authorize,
  closeWeekend,
  createWeekend,
  getWeekend,
  listWeekends,
  proposeWeekend,
  removeParticipant,
  setParticipant,
  updateWeekend,
} from './weekends.ts';
import { contextFor, rejects, seedPeople, seedWeekend, type People } from './test-support.ts';

/** Weekend with Renzo as organizer and Pöl as participant; Sandor is outside. */
function setup(t: TestContext): { db: Database; people: People; weekendId: string } {
  const db = testDatabase(t);
  const people = seedPeople(db);
  return { db, people, weekendId: seedWeekend(contextFor(db, people.admin), people) };
}

test('rights per role: reading a weekend (F2.12)', (t) => {
  const { db, people, weekendId } = setup(t);
  for (const who of ['admin', 'organizer', 'participant'] as const) {
    assert.equal(getWeekend(contextFor(db, people[who]), weekendId).id, weekendId, who);
  }
  rejects(() => getWeekend(contextFor(db, people.outsider), weekendId), 404, 'outsider');
  const ids = (actor: Actor) => listWeekends(contextFor(db, actor)).map((w) => w.id);
  assert.deepEqual(ids(people.participant), [weekendId]);
  assert.deepEqual(ids(people.outsider), []);
  assert.deepEqual(ids(people.admin), [weekendId], 'the administrator sees all weekends');
  assert.equal(listWeekends(contextFor(db, people.organizer))[0]?.role, 'organizer');
});

test('rights per role: only the administrator creates weekends', (t) => {
  const { db, people } = setup(t);
  for (const who of ['organizer', 'participant', 'outsider'] as const) {
    rejects(
      () =>
        createWeekend(contextFor(db, people[who]), {
          title: 'X',
          startsOn: null,
          endsOn: null,
          destination: null,
        }),
      403,
      who,
    );
    rejects(() => proposeWeekend(contextFor(db, people[who])), 403, who);
  }
});

test('rights per role: title and flow by organizers and the administrator', (t) => {
  const { db, people, weekendId } = setup(t);
  const update = (who: keyof People, title: string) =>
    updateWeekend(contextFor(db, people[who]), weekendId, {
      title,
      settings: { datesMode: 'external' },
    });
  assert.equal(update('organizer', 'Porto 2027').title, 'Porto 2027');
  assert.equal(update('admin', 'Weekend 2027').settings.datesMode, 'external');
  rejects(() => update('participant', 'X'), 403, 'participant');
  rejects(() => update('outsider', 'X'), 404, 'outsider');
});

test('rights per role: organizers change participants, only the administrator organizers', (t) => {
  const { db, people, weekendId } = setup(t);
  const as = (who: keyof People) => contextFor(db, people[who]);
  const roleOf = (personId: string) =>
    getWeekend(as('admin'), weekendId).participants.find((p) => p.personId === personId)?.role;

  setParticipant(as('organizer'), weekendId, people.outsider.personId, 'participant');
  assert.equal(roleOf(people.outsider.personId), 'participant');
  removeParticipant(as('organizer'), weekendId, people.outsider.personId);
  assert.equal(roleOf(people.outsider.personId), undefined);

  rejects(
    () => setParticipant(as('organizer'), weekendId, people.participant.personId, 'organizer'),
    403,
    'organizer names an organizer',
  );
  rejects(
    () => removeParticipant(as('organizer'), weekendId, people.organizer.personId),
    403,
    'organizer removes an organizer',
  );
  rejects(
    () => setParticipant(as('participant'), weekendId, people.outsider.personId, 'participant'),
    403,
    'participant',
  );
  rejects(
    () => setParticipant(as('outsider'), weekendId, people.outsider.personId, 'participant'),
    404,
    'outsider',
  );

  setParticipant(as('admin'), weekendId, people.participant.personId, 'organizer');
  assert.equal(roleOf(people.participant.personId), 'organizer');
  setParticipant(as('admin'), weekendId, people.organizer.personId, 'participant');
  assert.equal(roleOf(people.organizer.personId), 'participant');
  rejects(
    () => setParticipant(as('admin'), weekendId, 'no-such-person', 'participant'),
    404,
    'unknown person',
  );
});

test('F2.1: two weekends keep their own participants and organizers', (t) => {
  const { db, people, weekendId } = setup(t);
  const other = createWeekend(contextFor(db, people.admin), {
    title: 'Weekend 2028',
    startsOn: null,
    endsOn: null,
    destination: null,
    participants: [
      { personId: people.outsider.personId, role: 'organizer' },
      { personId: people.participant.personId, role: 'participant' },
    ],
  });
  const members = (id: string) =>
    getWeekend(contextFor(db, people.admin), id)
      .participants.map((p) => `${p.name}:${p.role}`)
      .sort();
  assert.deepEqual(members(weekendId), ['Pöl:participant', 'Renzo:organizer']);
  assert.deepEqual(members(other.id), ['Pöl:participant', 'Sandor:organizer']);
  assert.equal(listWeekends(contextFor(db, people.outsider)).length, 1);
  assert.equal(listWeekends(contextFor(db, people.participant)).length, 2);
});

test('F2.6: closing moves a weekend in settlement to the archive, by organizers only', (t) => {
  const { db, people, weekendId } = setup(t);
  const before = contextFor(db, people.organizer);
  rejects(() => closeWeekend(before, weekendId), 409, 'not yet in settlement');
  const after = (who: keyof People) => contextFor(db, people[who], { today: '2027-09-27' });
  assert.equal(getWeekend(after('organizer'), weekendId).state, 'settlement');
  rejects(() => closeWeekend(after('participant'), weekendId), 403, 'participant');
  const closed = closeWeekend(after('organizer'), weekendId);
  assert.equal(closed.state, 'archive');
  assert.ok(closed.closedAt);
  assert.equal(listWeekends(after('participant'))[0]?.state, 'archive');
  rejects(() => closeWeekend(after('admin'), weekendId), 409, 'already archived');
});

test('F2.7: a weekend in settlement and the next one in planning at the same time', (t) => {
  const { db, people, weekendId } = setup(t);
  const next = createWeekend(contextFor(db, people.admin), {
    title: 'Weekend 2028',
    startsOn: null,
    endsOn: null,
    destination: null,
  });
  const states = Object.fromEntries(
    listWeekends(contextFor(db, people.admin, { today: '2027-10-01' })).map((w) => [w.id, w.state]),
  );
  assert.deepEqual(states, { [weekendId]: 'settlement', [next.id]: 'dates' });
});

test('F2.11: a new weekend proposes participants, organizers and settings of the last one', (t) => {
  const { db, people, weekendId } = setup(t);
  const admin = contextFor(db, people.admin);
  updateWeekend(admin, weekendId, {
    settings: { responsesMode: 'external', pollConfirms: true },
  });
  const proposal = proposeWeekend(admin);
  assert.deepEqual(
    [...proposal.participants].sort((a, b) => a.personId.localeCompare(b.personId)),
    [
      { personId: people.organizer.personId, role: 'organizer' },
      { personId: people.participant.personId, role: 'participant' },
    ].sort((a, b) => a.personId.localeCompare(b.personId)),
  );
  assert.deepEqual(proposal.settings, {
    datesMode: 'app',
    responsesMode: 'external',
    destinationMode: 'app',
    pollConfirms: true,
  });
  // Without participants and settings the proposal applies.
  const next = createWeekend(admin, {
    title: 'Weekend 2028',
    startsOn: null,
    endsOn: null,
    destination: null,
  });
  const detail = getWeekend(admin, next.id);
  assert.deepEqual(detail.settings, proposal.settings);
  assert.deepEqual(detail.participants.map((p) => `${p.name}:${p.role}`).sort(), [
    'Pöl:participant',
    'Renzo:organizer',
  ]);
});

test('F2.11: the first weekend proposes everybody, the administrator as organizer', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const proposal = proposeWeekend(contextFor(db, people.admin));
  assert.equal(proposal.participants.length, 4);
  assert.deepEqual(
    proposal.participants.filter((p) => p.role === 'organizer').map((p) => p.personId),
    [people.admin.personId],
  );
});

test('F2.5: organizers are missing while a step runs outside the app', (t) => {
  const { db, people, weekendId } = setup(t);
  const admin = contextFor(db, people.admin);
  assert.equal(getWeekend(admin, weekendId).state, 'responses');
  assert.equal(getWeekend(admin, weekendId).missing, null, 'without module nobody is known');
  updateWeekend(admin, weekendId, { settings: { responsesMode: 'external' } });
  assert.deepEqual(getWeekend(admin, weekendId).missing, [people.organizer.personId]);
  // A module reports the missing persons of its step.
  const withModule = contextFor(db, people.admin, {
    progress: [() => ({ missing: { responses: [people.participant.personId] } })],
  });
  updateWeekend(admin, weekendId, { settings: { responsesMode: 'app' } });
  assert.deepEqual(getWeekend(withModule, weekendId).missing, [people.participant.personId]);
});

test('F2.5, F9.1: with the destination finding outside, every response starts the destination step, which waits for the organizers', (t) => {
  const { db, people, weekendId } = setup(t);
  const admin = contextFor(db, people.admin, { progress: [responsesProgress] });
  const { organizer, participant } = people;
  updateWeekend(admin, weekendId, { settings: { destinationMode: 'external' } });
  const weekend = () => getWeekend(admin, weekendId);
  assert.equal(weekend().state, 'responses');
  assert.deepEqual(weekend().missing?.sort(), [organizer.personId, participant.personId].sort());

  setResponse(admin, weekendId, organizer.personId, { answer: 'yes' });
  assert.equal(weekend().state, 'responses', 'a response is missing');
  setResponse(admin, weekendId, participant.personId, { answer: 'maybe' });
  assert.equal(weekend().state, 'destination');
  assert.equal(listWeekends(admin)[0]?.state, 'destination', 'the list says the same');
  assert.deepEqual(weekend().missing, [organizer.personId]);
  assert.equal(
    weekend().shareText,
    'Weekend 2027: The destination is being found outside the app.\nhttps://hangover.test',
  );
  assert.equal(
    getWeekend({ ...admin, lang: 'de' }, weekendId).shareText,
    'Weekend 2027: Das Ziel wird ausserhalb der App gefunden.\nhttps://hangover.test',
  );

  run(db, "UPDATE weekend SET destination = 'Porto' WHERE id = ?", weekendId);
  assert.equal(weekend().state, 'organisation', 'the entered destination ends the step');
  assert.equal(weekend().missing, null);
});

test('F2.5: with the responses outside, the organizers are missing until every participant has a response', (t) => {
  const { db, people, weekendId } = setup(t);
  const admin = contextFor(db, people.admin, { progress: [responsesProgress] });
  const { organizer, participant } = people;
  updateWeekend(admin, weekendId, { settings: { responsesMode: 'external' } });
  assert.deepEqual(getWeekend(admin, weekendId).missing, [organizer.personId]);
  setResponse(admin, weekendId, organizer.personId, { answer: 'yes' });
  assert.deepEqual(getWeekend(admin, weekendId).missing, [organizer.personId]);
  setResponse(admin, weekendId, participant.personId, { answer: 'no' });
  assert.deepEqual(getWeekend(admin, weekendId).missing, []);
  assert.equal(getWeekend(admin, weekendId).state, 'responses', 'the destination runs in the app');
});

test('F12.4, F9.1: the share text of the API follows the language of the request', async (t) => {
  const { app, db } = await testApp(t);
  const call = injectorOf(app);
  const cookie = await signInAdmin(app, db);
  const de = { 'accept-language': 'de-CH,de;q=0.9,en;q=0.8' };
  const created = await call('POST', '/api/weekends', {
    cookie,
    headers: de,
    payload: { title: 'Weekend 2027', startsOn: '2027-09-23', endsOn: '2027-09-26' },
  });
  assert.equal(created.statusCode, 201);
  const german =
    /^Weekend 2027 findet vom 23\.09\. bis 26\.09\.2027 statt\. Wer ist dabei\?\nhttp\S+$/;
  const english =
    /^Weekend 2027 takes place from Sep 23 to Sep 26, 2027\. Who is going\?\nhttp\S+$/;
  const { id } = created.json() as { id: string };
  assert.match(created.json().shareText, german, 'answer of a change');
  const shareText = async (query: string, headers: Record<string, string> = {}) =>
    (await call('GET', `/api/weekends/${id}${query}`, { cookie, headers })).json().shareText;
  assert.match(await shareText('', de), german, 'browser language');
  assert.match(await shareText('', { 'accept-language': 'en-GB' }), english);
  assert.match(await shareText(''), english, 'without a language');
  assert.match(await shareText('?lang=en', de), english, 'the request language comes first');
  assert.match(await shareText('?lang=de'), german);
});

test('every change raises the version of the weekend', (t) => {
  const { db, people, weekendId } = setup(t);
  const admin = contextFor(db, people.admin);
  const version = () => getWeekend(admin, weekendId).version;
  const start = version();
  updateWeekend(admin, weekendId, { title: 'Porto 2027' });
  setParticipant(admin, weekendId, people.outsider.personId, 'participant');
  removeParticipant(admin, weekendId, people.outsider.personId);
  assert.equal(version(), start + 3);
});

test('F2.1: a weekend keeps at least one participation', (t) => {
  const { db, people, weekendId } = setup(t);
  const admin = contextFor(db, people.admin);
  removeParticipant(admin, weekendId, people.participant.personId);
  rejects(
    () => removeParticipant(admin, weekendId, people.organizer.personId),
    409,
    'the last participation',
  );
  assert.equal(getWeekend(admin, weekendId).participants.length, 1);
  rejects(
    () =>
      createWeekend(admin, {
        title: 'Weekend 2028',
        startsOn: null,
        endsOn: null,
        destination: null,
        participants: [],
      }),
    409,
    'a weekend without participations',
  );
});

test('F11.3, F11.4 authorize hands the key of the request on: an action that hands out access is refused with it, any other works with the rights of the person', (t) => {
  const { db, people, weekendId } = setup(t);
  const key = (actor: Actor) => contextFor(db, actor, { viaKey: true });
  rejects(() => authorize(key(people.admin), weekendId, 'person.grant'), 403, 'key of the admin');
  assert.equal(authorize(contextFor(db, people.admin), weekendId, 'person.grant'), null);
  assert.equal(authorize(key(people.organizer), weekendId, 'weekend.update'), 'organizer');
  rejects(() => authorize(key(people.participant), weekendId, 'weekend.update'), 403, 'rights');
});
