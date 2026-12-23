import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Actor, DateOption, WeekendSettings } from '@hangover/shared';
import { listHistory } from '../core/history.ts';
import { closeWeekend, getWeekend, setParticipant, updateWeekend } from '../core/weekends.ts';
import { contextFor, rejects, seedPeople, seedWeekend } from '../core/test-support.ts';
import { testDatabase } from '../db/test-db.ts';
import { run } from '../db/database.ts';
import {
  addOption,
  answerOption,
  enterDates,
  fixOption,
  getDates,
  progress as dateProgress,
  unfixDate,
} from './dates/dates.ts';
import {
  getResponses,
  progress as responseProgress,
  restorePoll,
  setResponse,
  takeOverPoll,
} from './responses/responses.ts';

const FIRST = { startsOn: '2027-09-16', endsOn: '2027-09-19' };
const SECOND = { startsOn: '2027-09-23', endsOn: '2027-09-26' };

/**
 * Store of both modules wired like the app (N1): Renzo organizes, Pöl and Sandor take part. Sandor
 * left a note without answer before the date was fixed; a response needs a date, so it is written
 * directly.
 */
function setup(t: TestContext, settings: Partial<WeekendSettings> = {}) {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const as = (actor: Actor, today?: string) =>
    contextFor(db, actor, {
      progress: [dateProgress, responseProgress],
      datesFixed: [takeOverPoll],
      datesUnfixed: [restorePoll],
      ...(today ? { today } : {}),
    });
  const id = seedWeekend(as(people.admin), people, { dated: false, also: [people.outsider] });
  updateWeekend(as(people.admin), id, { settings: { pollConfirms: true, ...settings } });
  addOption(as(people.organizer), id, FIRST);
  const [, option] = addOption(as(people.organizer), id, SECOND).options as [
    DateOption,
    DateOption,
  ];
  answerOption(as(people.organizer), id, option.id, 'yes');
  answerOption(as(people.participant), id, option.id, 'ifneeded');
  answerOption(as(people.outsider), id, option.id, 'no');
  run(
    db,
    `INSERT INTO response (participation_id, answer, note, updated_at)
     SELECT id, NULL, 'Dienstplan offen', '2026-12-01T10:00:00.000Z' FROM participation
     WHERE weekend_id = ? AND person_id = ?`,
    id,
    people.outsider.personId,
  );
  return { db, people, as, id, option };
}

const answers = (s: ReturnType<typeof setup>) =>
  Object.fromEntries(
    getResponses(s.as(s.people.organizer), s.id).responses.map((r) => [
      r.personId,
      [r.answer, r.note],
    ]),
  );

test('F3.5 cancelling the date reopens the poll and resets responses taken from it', (t) => {
  const s = setup(t);
  const { people, as, id, option } = s;
  const before = answers(s);
  fixOption(as(people.organizer), id, option.id);
  assert.deepEqual(answers(s)[people.outsider.personId], ['no', 'Dienstplan offen'], 'taken over');
  const version = getWeekend(as(people.organizer), id).version;

  const weekend = unfixDate(as(people.organizer), id);
  assert.deepEqual([weekend.startsOn, weekend.endsOn, weekend.state], [null, null, 'dates']);
  assert.ok(weekend.version > version);
  assert.deepEqual(answers(s), before, 'responses as before fixing, the note of Sandor stays');
  const dates = getDates(as(people.participant), id);
  assert.equal(dates.chosenId, null);
  assert.equal(dates.options.length, 2, 'proposals stay');
  assert.equal(dates.options[1]!.answers.length, 3, 'poll answers stay');
  // The poll runs again: answers and a new fixing are possible.
  answerOption(as(people.participant), id, option.id, 'yes');
  fixOption(as(people.organizer), id, option.id);
  assert.equal(answers(s)[people.participant.personId]![0], 'yes', 'second fixing takes over');
});

test('F3.5 responses changed by hand after fixing stay', (t) => {
  const s = setup(t);
  const { people, as, id, option } = s;
  fixOption(as(people.organizer), id, option.id);
  setResponse(as(people.participant), id, people.participant.personId, { answer: 'no' });
  setResponse(as(people.organizer), id, people.outsider.personId, { answer: 'yes' });
  unfixDate(as(people.organizer), id);
  const now = answers(s);
  assert.deepEqual(now[people.participant.personId], ['no', null], 'own change stays');
  assert.deepEqual(
    now[people.outsider.personId],
    ['yes', 'Dienstplan offen'],
    'proxy change stays',
  );
  assert.deepEqual(now[people.organizer.personId], [null, null], 'taken over, back to open');
});

test('F3.5 a changed note alone keeps the answer taken over from the poll', (t) => {
  const s = setup(t);
  const { people, as, id, option } = s;
  fixOption(as(people.organizer), id, option.id);
  setResponse(as(people.organizer), id, people.outsider.personId, { note: 'Per Telefon' });
  unfixDate(as(people.organizer), id);
  assert.deepEqual(answers(s)[people.outsider.personId], [null, 'Per Telefon'], 'answer back');
});

test('F3.5 F5.3 responses kept by hand count only for the cancelled date', (t) => {
  for (const pollConfirms of [true, false]) {
    const s = setup(t, { pollConfirms });
    const { people, as, id, option } = s;
    const first = getDates(as(people.organizer), id).options[0]!;
    answerOption(as(people.organizer), id, first.id, 'yes');
    fixOption(as(people.organizer), id, option.id);
    setResponse(as(people.participant), id, people.participant.personId, { answer: 'no' });
    setResponse(as(people.organizer), id, people.outsider.personId, { answer: 'yes' });
    unfixDate(as(people.organizer), id);
    // The same date again: what was given by hand for it stays.
    fixOption(as(people.organizer), id, option.id);
    const same = answers(s);
    assert.deepEqual(same[people.participant.personId], ['no', null], `${pollConfirms} same`);
    assert.deepEqual(same[people.outsider.personId], ['yes', 'Dienstplan offen']);
    assert.deepEqual(same[people.organizer.personId], [pollConfirms ? 'yes' : null, null]);
    unfixDate(as(people.organizer), id);
    // Another date: every answer comes from the poll or is open again, notes stay.
    fixOption(as(people.organizer), id, first.id);
    assert.deepEqual(
      answers(s),
      {
        [people.organizer.personId]: [pollConfirms ? 'yes' : null, null],
        [people.participant.personId]: [null, null],
        [people.outsider.personId]: [null, 'Dienstplan offen'],
      },
      `${pollConfirms} other date`,
    );
    assert.deepEqual(
      responseProgress(s.db, id).confirmed,
      pollConfirms ? [people.organizer.personId] : [],
    );
  }
});

test('F3.5 without takeover of the poll the responses stay as they are', (t) => {
  const s = setup(t, { pollConfirms: false });
  const { people, as, id, option } = s;
  const before = answers(s);
  fixOption(as(people.organizer), id, option.id);
  setResponse(as(people.participant), id, people.participant.personId, { answer: 'yes' });
  unfixDate(as(people.organizer), id);
  assert.deepEqual(answers(s), {
    ...before,
    [people.participant.personId]: ['yes', null],
  });
});

test('F3.5 the history keeps the cancelled date', (t) => {
  const { people, as, id, option } = setup(t);
  fixOption(as(people.organizer), id, option.id);
  unfixDate(as(people.organizer), id);
  const [entry] = listHistory(as(people.participant), id);
  assert.ok(entry);
  assert.deepEqual(
    [entry.action, entry.subjectType, entry.personId, entry.changes[0]?.new],
    ['deleted', 'date', people.organizer.personId, null],
  );
  // Stored without language, the UI formats it (docs/03-arch.md, Languages).
  assert.equal(entry.changes[0]!.old, '2027-09-23/2027-09-26');
});

test('F3.5 only organizers cancel, only a fixed date at the responses step, never in the archive', (t) => {
  const { db, people, as, id, option } = setup(t);
  rejects(() => unfixDate(as(people.organizer), id), 409, 'no date fixed');
  fixOption(as(people.organizer), id, option.id);
  rejects(() => unfixDate(as(people.participant), id), 403, 'participant');
  assert.ok(getWeekend(as(people.organizer), id).startsOn, 'date stays');
  // Destination entered directly: the weekend is past the responses step.
  run(db, 'UPDATE weekend SET destination = ? WHERE id = ?', 'Porto', id);
  rejects(() => unfixDate(as(people.organizer), id), 409, 'organisation');
  run(db, 'UPDATE weekend SET destination = NULL WHERE id = ?', id);
  rejects(() => unfixDate(as(people.organizer, '2027-09-24'), id), 409, 'underway');
  closeWeekend(as(people.organizer, '2027-09-30'), id);
  rejects(() => unfixDate(as(people.admin, '2027-09-30'), id), 409, 'archive');
  assert.equal(getWeekend(contextFor(db, people.admin), id).state, 'archive');
});

test('F3.5 where the date is found outside the app there is nothing to cancel', (t) => {
  const { people, as, id } = setup(t);
  updateWeekend(as(people.admin), id, { settings: { datesMode: 'external' } });
  rejects(() => unfixDate(as(people.organizer), id), 409, 'external');
});

test('F3.5 F5.3 a response from a date cancelled before v0.6.2 counts as given for another date', (t) => {
  const s = setup(t);
  const { people, as, id, option } = s;
  fixOption(as(people.organizer), id, option.id);
  setResponse(as(people.participant), id, people.participant.personId, { answer: 'yes' });
  unfixDate(as(people.organizer), id);
  // Cancelled under v0.6.1: the date the responses were given for was not noted.
  run(s.db, 'DELETE FROM response_cancelled_date');
  fixOption(as(people.organizer), id, option.id);
  const now = answers(s);
  assert.deepEqual(now[people.participant.personId], ['maybe', null], 'from the poll, not by hand');
  assert.deepEqual(now[people.outsider.personId], ['no', 'Dienstplan offen'], 'note stays');
});

test('F3.5 F5.3 a date entered from outside after unfixing leaves all responses unchanged', (t) => {
  const s = setup(t);
  const { people, as, id, option } = s;
  fixOption(as(people.organizer), id, option.id);
  setResponse(as(people.participant), id, people.participant.personId, { answer: 'yes' });
  unfixDate(as(people.organizer), id);
  updateWeekend(as(people.admin), id, { settings: { datesMode: 'external' } });
  const before = answers(s);
  const weekend = enterDates(as(people.organizer), id, FIRST);
  assert.equal(weekend.state, 'responses');
  assert.deepEqual(answers(s), before, 'answers and notes as they were');
  assert.deepEqual(answers(s)[people.outsider.personId], [null, 'Dienstplan offen'], 'note stays');
});

test('F3.5 F5.3 F2.5 unfixing at the destination step with the destination finding outside reopens the poll and gives the responses taken over from fixing back', (t) => {
  const s = setup(t, { destinationMode: 'external' });
  const { db, people, as, id, option } = s;
  const before = answers(s);
  assert.equal(getWeekend(as(people.organizer), id).state, 'dates', 'no date yet');

  fixOption(as(people.organizer), id, option.id);
  // The poll answers became responses, so every participant has one and the destination step starts.
  assert.deepEqual(answers(s)[people.participant.personId], ['maybe', null], 'taken over');
  assert.equal(responseProgress(db, id).everyoneResponded, true);
  const fixed = getWeekend(as(people.organizer), id);
  assert.equal(fixed.state, 'destination');
  assert.deepEqual(fixed.missing, [people.organizer.personId], 'the organizers owe the result');

  const weekend = unfixDate(as(people.organizer), id);
  // No date any more, so the poll step shows again; the responses are those before fixing.
  assert.deepEqual([weekend.startsOn, weekend.endsOn, weekend.state], [null, null, 'dates']);
  assert.deepEqual(answers(s), before, 'responses as before fixing, the note of Sandor stays');
  assert.equal(responseProgress(db, id).everyoneResponded, false);
  assert.deepEqual(responseProgress(db, id).confirmed, []);
  const dates = getDates(as(people.participant), id);
  assert.equal(dates.chosenId, null, 'the poll is open again');
  assert.deepEqual(dates.unfixed, { by: 'Renzo', on: '2027-03-01' }, 'the history records it');
  assert.equal(dates.options.length, 2, 'proposals stay');
  assert.equal(dates.options[1]!.answers.length, 3, 'poll answers stay');

  // Fixing again takes the answers over again and the weekend reaches the destination step again.
  assert.equal(fixOption(as(people.organizer), id, option.id).state, 'destination');
  assert.deepEqual(answers(s)[people.participant.personId], ['maybe', null]);
});

test('F2.5 a participant without a response who joins at the destination step moves the weekend back to the responses step', (t) => {
  const s = setup(t, { destinationMode: 'external' });
  const { people, as, id, option } = s;
  fixOption(as(people.organizer), id, option.id);
  assert.equal(getWeekend(as(people.organizer), id).state, 'destination');

  // The administrator takes part from now on and has not responded.
  const joined = setParticipant(as(people.admin), id, people.admin.personId, 'participant');
  assert.equal(joined.state, 'responses');
  assert.deepEqual(
    joined.missing,
    [people.admin.personId],
    'only the new participant owes a response',
  );
  assert.equal(responseProgress(s.db, id).everyoneResponded, false);

  // The response starts the destination step again.
  setResponse(as(people.admin), id, people.admin.personId, { answer: 'yes' });
  assert.equal(getWeekend(as(people.organizer), id).state, 'destination');
});
