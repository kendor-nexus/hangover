import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Actor, WeekendSettings } from '@hangover/shared';
import { contextFor, rejects, seedPeople, seedWeekend } from '../../core/test-support.ts';
import { closeWeekend, getWeekend, updateWeekend } from '../../core/weekends.ts';
import { testDatabase } from '../../db/test-db.ts';
import { getResponses, progress, setResponse, takeOverPoll } from './responses.ts';

const DATE = { startsOn: '2027-09-16', endsOn: '2027-09-19' };

/** Weekend with date; Renzo organizes, Pöl and Sandor take part, the administrator is outside. */
function setup(t: TestContext, settings?: Partial<WeekendSettings>, dated = true) {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const as = (actor: Actor) => contextFor(db, actor, { progress: [progress] });
  const id = seedWeekend(as(people.admin), people, { dated, also: [people.outsider] });
  if (settings) updateWeekend(as(people.admin), id, { settings });
  return { db, people, as, id };
}

test('F5.1 a person answers with an optional note, fields left out stay', (t) => {
  const { people, as, id } = setup(t);
  const me = people.participant.personId;
  const entry = () =>
    getResponses(as(people.participant), id).responses.find((r) => r.personId === me)!;
  assert.deepEqual([entry().answer, entry().note], [null, null]);
  setResponse(as(people.participant), id, me, { answer: 'maybe' });
  assert.deepEqual([entry().answer, entry().note], ['maybe', null]);
  setResponse(as(people.participant), id, me, { note: 'Ab Freitag früh' });
  assert.deepEqual([entry().answer, entry().note], ['maybe', 'Ab Freitag früh']);
  setResponse(as(people.participant), id, me, { answer: 'yes' });
  assert.deepEqual([entry().answer, entry().note], ['yes', 'Ab Freitag früh'], 'note stays');
  setResponse(as(people.participant), id, me, { answer: null, note: null });
  assert.deepEqual([entry().answer, entry().note], [null, null], 'cleared');
  setResponse(as(people.participant), id, me, { note: 'Noch offen' });
  assert.deepEqual([entry().answer, entry().note], [null, 'Noch offen'], 'a note without answer');
});

test('F5.1 only for oneself, organizers and the administrator for others', (t) => {
  const { people, as, id } = setup(t);
  const other = people.outsider.personId;
  rejects(() => setResponse(as(people.participant), id, other, { answer: 'no' }), 403, 'other');
  setResponse(as(people.organizer), id, other, { answer: 'no', note: 'Per Telefon' });
  setResponse(as(people.admin), id, people.participant.personId, { answer: 'yes' });
  const seen = getResponses(as(people.participant), id).responses;
  assert.deepEqual(
    seen.map((r) => [r.name, r.answer, r.note]),
    [
      ['Pöl', 'yes', null],
      ['Renzo', null, null],
      ['Sandor', 'no', 'Per Telefon'],
    ],
  );
  rejects(
    () => setResponse(as(people.admin), id, people.admin.personId, { answer: 'yes' }),
    404,
    'no participation',
  );
  rejects(() => getResponses(as({ personId: 'x', isAdmin: false }), id), 404, 'outsider');
});

test('F5.1 answers need the date and an open weekend', (t) => {
  const { people, as, id } = setup(t, undefined, false);
  rejects(
    () => setResponse(as(people.participant), id, people.participant.personId, { answer: 'yes' }),
    409,
    'no date yet',
  );
});

test('F2.4 where the step runs outside, organizers enter the answers', (t) => {
  const { people, as, id } = setup(t, { responsesMode: 'external' });
  const me = people.participant.personId;
  rejects(() => setResponse(as(people.participant), id, me, { answer: 'yes' }), 403, 'participant');
  setResponse(as(people.organizer), id, me, { answer: 'yes' });
  setResponse(as(people.organizer), id, people.organizer.personId, { answer: 'maybe' });
  assert.equal(getResponses(as(people.participant), id).counts.yes, 1, 'everybody reads them');
});

test('F5.2 counts per answer and open persons', (t) => {
  const { people, as, id } = setup(t);
  setResponse(as(people.organizer), id, people.organizer.personId, { answer: 'yes' });
  setResponse(as(people.organizer), id, people.participant.personId, { answer: 'maybe' });
  assert.deepEqual(getResponses(as(people.participant), id).counts, {
    yes: 1,
    maybe: 1,
    no: 0,
    open: 1,
  });
});

test('F2.5 missing: persons without answer', (t) => {
  const { db, people, as, id } = setup(t);
  setResponse(as(people.organizer), id, people.organizer.personId, { answer: 'no' });
  assert.deepEqual(
    progress(db, id).missing!.responses!.sort(),
    [people.participant.personId, people.outsider.personId].sort(),
  );
  assert.equal(getWeekend(as(people.organizer), id).missing?.length, 2, 'reported by the core');
});

test('F5.3 the poll becomes responses only if set so: yes, if needed to maybe, no, open', (t) => {
  for (const pollConfirms of [true, false]) {
    const { people, as, id } = setup(t, { pollConfirms });
    setResponse(as(people.outsider), id, people.outsider.personId, { note: 'Kann spät' });
    takeOverPoll(as(people.organizer), {
      weekendId: id,
      ...DATE,
      answers: [
        { personId: people.organizer.personId, answer: 'yes' },
        { personId: people.participant.personId, answer: 'ifneeded' },
        { personId: people.outsider.personId, answer: 'no' },
      ],
    });
    const seen = getResponses(as(people.organizer), id).responses.map((r) => [
      r.name,
      r.answer,
      r.note,
    ]);
    assert.deepEqual(
      seen,
      pollConfirms
        ? [
            ['Pöl', 'maybe', null],
            ['Renzo', 'yes', null],
            ['Sandor', 'no', 'Kann spät'],
          ]
        : [
            ['Pöl', null, null],
            ['Renzo', null, null],
            ['Sandor', null, 'Kann spät'],
          ],
      `pollConfirms ${pollConfirms}`,
    );
  }
});

test('F5.3 a person without answer to the fixed proposal stays open', (t) => {
  const { people, as, id } = setup(t, { pollConfirms: true });
  takeOverPoll(as(people.organizer), {
    weekendId: id,
    ...DATE,
    answers: [{ personId: people.organizer.personId, answer: 'yes' }],
  });
  const counts = getResponses(as(people.organizer), id).counts;
  assert.deepEqual(counts, { yes: 1, maybe: 0, no: 0, open: 2 });
});

test('F5.1 in the archive a response can no longer be changed', (t) => {
  const { db, people, as, id } = setup(t);
  const me = people.participant.personId;
  setResponse(as(people.participant), id, me, { answer: 'yes', note: 'Dabei' });
  const archive = (actor: Actor) =>
    contextFor(db, actor, { progress: [progress], today: '2027-09-30' });
  closeWeekend(archive(people.organizer), id);
  rejects(() => setResponse(archive(people.participant), id, me, { answer: 'no' }), 409, 'own');
  rejects(() => setResponse(archive(people.organizer), id, me, { note: 'Neu' }), 409, 'organizer');
  const entry = getResponses(archive(people.participant), id).responses.find(
    (r) => r.personId === me,
  )!;
  assert.deepEqual([entry.answer, entry.note], ['yes', 'Dabei'], 'still shown, unchanged');
});
