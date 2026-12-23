import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Actor, DateOption, WeekendSettings } from '@hangover/shared';
import type { DatesFixed, ModuleProgress, ProgressProvider } from '../../core/context.ts';
import { contextFor, rejects, seedPeople, seedWeekend } from '../../core/test-support.ts';
import { getWeekend, setParticipant, updateWeekend } from '../../core/weekends.ts';
import { testDatabase } from '../../db/test-db.ts';
import { allRows, run, type Database } from '../../db/database.ts';
import {
  addOption,
  answerOption,
  enterDates,
  fixOption,
  getDates,
  progress,
  removeOption,
  unfixDate,
} from './dates.ts';

const FIRST = { startsOn: '2027-09-16', endsOn: '2027-09-19' };
const SECOND = { startsOn: '2027-09-23', endsOn: '2027-09-26' };

/** Weekend without date; Renzo organizes, Pöl takes part, Sandor is outside. */
function setup(t: TestContext, settings?: Partial<WeekendSettings>) {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const events: DatesFixed[] = [];
  const as = (actor: Actor) =>
    contextFor(db, actor, {
      progress: [progress],
      datesFixed: [(_ctx, event) => void events.push(event)],
    });
  const id = seedWeekend(as(people.admin), people, { dated: false });
  if (settings) updateWeekend(as(people.admin), id, { settings });
  return { db, people, events, as, id };
}

const optionIds = (db: Database, who: Actor, id: string) =>
  getDates(contextFor(db, who), id).options.map((o) => o.id);

test('F3.1 organizers propose and delete dates, participants only read', (t) => {
  const { people, as, id } = setup(t);
  const view = addOption(as(people.organizer), id, SECOND);
  addOption(as(people.admin), id, FIRST);
  assert.deepEqual(
    getDates(as(people.participant), id).options.map((o) => o.startsOn),
    ['2027-09-16', '2027-09-23'],
    'sorted by start',
  );
  rejects(() => addOption(as(people.participant), id, FIRST), 403, 'participant adds');
  rejects(() => addOption(as(people.organizer), id, FIRST), 409, 'same proposal twice');
  rejects(() => getDates(as(people.outsider), id), 404, 'outsider reads');
  rejects(() => removeOption(as(people.participant), id, view.options[0]!.id), 403, 'delete');
  const after = removeOption(as(people.organizer), id, view.options[0]!.id);
  assert.equal(after.options.length, 1);
  rejects(() => removeOption(as(people.organizer), id, view.options[0]!.id), 404, 'twice');
});

test('F3.2 each person answers for herself, the last answer counts', (t) => {
  const { people, as, id } = setup(t);
  addOption(as(people.organizer), id, FIRST);
  const [first, second] = addOption(as(people.organizer), id, SECOND).options;
  answerOption(as(people.participant), id, first!.id, 'yes');
  answerOption(as(people.participant), id, second!.id, 'ifneeded');
  const view = answerOption(as(people.participant), id, second!.id, 'no');
  const answers = (optionId: string) => view.options.find((o) => o.id === optionId)!.answers;
  assert.deepEqual(answers(first!.id), [{ personId: people.participant.personId, answer: 'yes' }]);
  assert.deepEqual(answers(second!.id), [{ personId: people.participant.personId, answer: 'no' }]);
  rejects(() => answerOption(as(people.outsider), id, first!.id, 'yes'), 404, 'outsider');
  rejects(
    () => answerOption(as(people.admin), id, first!.id, 'yes'),
    403,
    'administrator outside the weekend has no answer to give',
  );
});

test('F3.4 every participant sees who answered what', (t) => {
  const { people, as, id } = setup(t);
  const option = addOption(as(people.organizer), id, FIRST).options[0]!;
  answerOption(as(people.organizer), id, option.id, 'ifneeded');
  answerOption(as(people.participant), id, option.id, 'no');
  const seen = getDates(as(people.participant), id).options[0]!.answers;
  assert.deepEqual(
    seen.map((a) => [a.personId, a.answer]).sort(),
    [
      [people.organizer.personId, 'ifneeded'],
      [people.participant.personId, 'no'],
    ].sort(),
  );
});

test('F3.3 fixing sets the date, ends the poll and reports the answers', (t) => {
  const { db, people, events, as, id } = setup(t);
  addOption(as(people.organizer), id, FIRST);
  const [a, b] = addOption(as(people.organizer), id, SECOND).options as [DateOption, DateOption];
  answerOption(as(people.participant), id, b.id, 'ifneeded');
  answerOption(as(people.organizer), id, b.id, 'yes');
  answerOption(as(people.participant), id, a.id, 'no');
  rejects(() => fixOption(as(people.participant), id, b.id), 403, 'participant fixes');
  rejects(() => fixOption(as(people.organizer), id, 'nope'), 404, 'unknown proposal');
  const before = getWeekend(as(people.organizer), id).version;

  const weekend = fixOption(as(people.organizer), id, b.id);
  assert.equal(weekend.startsOn, SECOND.startsOn);
  assert.equal(weekend.endsOn, SECOND.endsOn);
  assert.equal(weekend.state, 'responses');
  assert.ok(weekend.version > before);
  assert.equal(getDates(as(people.participant), id).chosenId, b.id);
  assert.equal(events.length, 1);
  assert.deepEqual(
    events[0]!.answers.map((x) => [x.personId, x.answer]).sort(),
    [
      [people.organizer.personId, 'yes'],
      [people.participant.personId, 'ifneeded'],
    ].sort(),
    'only the answers of the fixed proposal',
  );
  // The poll has ended.
  rejects(() => fixOption(as(people.organizer), id, a.id), 409, 'fix twice');
  rejects(() => answerOption(as(people.participant), id, a.id, 'yes'), 409, 'answer');
  rejects(() => addOption(as(people.organizer), id, FIRST), 409, 'propose');
  assert.equal(optionIds(db, people.participant, id).length, 2, 'proposals stay for reading');
});

test('F2.4 where the date is found outside, organizers enter it and the poll is closed', (t) => {
  const { people, as, id } = setup(t, { datesMode: 'external' });
  rejects(() => addOption(as(people.organizer), id, FIRST), 409, 'proposal');
  rejects(() => enterDates(as(people.participant), id, FIRST), 403, 'participant enters');
  const weekend = enterDates(as(people.organizer), id, FIRST);
  assert.deepEqual(
    [weekend.startsOn, weekend.endsOn, weekend.state],
    [FIRST.startsOn, FIRST.endsOn, 'responses'],
  );
  assert.equal(enterDates(as(people.admin), id, SECOND).startsOn, SECOND.startsOn, 'correction');
});

test('F2.4 entering a date is refused in the app flow and once the weekend has started', (t) => {
  const { db, people, as, id } = setup(t);
  rejects(() => enterDates(as(people.organizer), id, FIRST), 409, 'flow in the app');
  updateWeekend(as(people.admin), id, { settings: { datesMode: 'external' } });
  enterDates(as(people.organizer), id, FIRST);
  const running = contextFor(db, people.organizer, { today: '2027-09-17' });
  rejects(() => enterDates(running, id, SECOND), 409, 'running');
});

test('F2.5 missing: organizers until proposals exist, then who has not answered all', (t) => {
  const { db, people, as, id } = setup(t);
  const missing = () => progress(db, id).missing!.dates!.sort();
  assert.deepEqual(missing(), [people.organizer.personId]);
  addOption(as(people.organizer), id, FIRST);
  const [a, b] = addOption(as(people.organizer), id, SECOND).options as [DateOption, DateOption];
  assert.deepEqual(missing(), [people.organizer.personId, people.participant.personId].sort());
  answerOption(as(people.organizer), id, a.id, 'yes');
  answerOption(as(people.organizer), id, b.id, 'no');
  answerOption(as(people.participant), id, a.id, 'yes');
  assert.deepEqual(missing(), [people.participant.personId]);
  answerOption(as(people.participant), id, b.id, 'yes');
  assert.deepEqual(missing(), []);
  assert.deepEqual(getWeekend(as(people.participant), id).missing, [], 'reported by the core');
});

test('F3.5, F3.6 after unfixing, the poll names who unfixed the date and on which day, until a date is fixed again', (t) => {
  const { db, people, as, id } = setup(t);
  const [a] = addOption(as(people.organizer), id, FIRST).options as [DateOption];
  assert.equal(getDates(as(people.participant), id).unfixed, null, 'never unfixed');
  fixOption(as(people.organizer), id, a.id);
  assert.equal(getDates(as(people.participant), id).unfixed, null, 'fixed');
  // Late in the evening in UTC it is already the next day in Zurich: the day counts in TZ.
  const late = contextFor(db, people.organizer, { now: new Date('2026-12-20T23:30:00.000Z') });
  unfixDate(late, id);
  assert.deepEqual(getDates(as(people.participant), id).unfixed, {
    by: 'Renzo',
    on: '2026-12-21',
  });
  fixOption(as(people.organizer), id, a.id);
  assert.equal(getDates(as(people.participant), id).unfixed, null, 'fixed again');
});

test('F2.4 an answer to the date poll is refused while the date is found outside the app', (t) => {
  const { people, as, id } = setup(t);
  const [option] = addOption(as(people.organizer), id, FIRST).options as [DateOption];
  answerOption(as(people.participant), id, option.id, 'yes');
  updateWeekend(as(people.admin), id, { settings: { datesMode: 'external' } });
  rejects(() => answerOption(as(people.participant), id, option.id, 'no'), 409, 'participant');
  rejects(() => answerOption(as(people.organizer), id, option.id, 'no'), 409, 'organizer');
  assert.deepEqual(
    getDates(as(people.participant), id).options[0]!.answers.map((a) => a.answer),
    ['yes'],
    'the earlier answer stays untouched',
  );
});

test('F3.1 a date proposal cannot be deleted once a date is fixed', (t) => {
  const { people, as, id } = setup(t);
  addOption(as(people.organizer), id, FIRST);
  const [a, b] = addOption(as(people.organizer), id, SECOND).options as [DateOption, DateOption];
  fixOption(as(people.organizer), id, b.id);
  rejects(() => removeOption(as(people.organizer), id, a.id), 409, 'other proposal');
  rejects(() => removeOption(as(people.organizer), id, b.id), 409, 'fixed proposal');
  assert.equal(getDates(as(people.participant), id).options.length, 2, 'both stay for reading');
});

test('F3.5 the date is unfixed at the destination step only while the destination finding is outside and no destination is entered', (t) => {
  const { db, people, as, id } = setup(t);
  const [option] = addOption(as(people.organizer), id, FIRST).options as [DateOption];
  answerOption(as(people.participant), id, option.id, 'yes');
  fixOption(as(people.organizer), id, option.id);
  // Stands in for the responses module: every participant has a response.
  const responded = (actor: Actor, extra: ModuleProgress = {}) =>
    contextFor(db, actor, { progress: [progress, () => ({ everyoneResponded: true, ...extra })] });

  // In the app the shortlist starts the destination step, and rounds depend on the date.
  const shortlist = responded(people.organizer, { shortlistTaken: true });
  assert.equal(getWeekend(shortlist, id).state, 'destination');
  rejects(() => unfixDate(shortlist, id), 409, 'destination finding in the app');

  updateWeekend(as(people.admin), id, { settings: { destinationMode: 'external' } });
  assert.equal(getWeekend(responded(people.organizer), id).state, 'destination');
  rejects(() => unfixDate(responded(people.participant), id), 403, 'participant');
  run(db, "UPDATE weekend SET destination = 'Porto' WHERE id = ?", id);
  assert.equal(getWeekend(responded(people.organizer), id).state, 'organisation');
  rejects(() => unfixDate(responded(people.organizer), id), 409, 'destination entered');
  run(db, 'UPDATE weekend SET destination = NULL WHERE id = ?', id);

  const weekend = unfixDate(responded(people.organizer), id);
  assert.deepEqual([weekend.startsOn, weekend.endsOn, weekend.state], [null, null, 'dates']);
  const view = getDates(as(people.participant), id);
  assert.deepEqual(
    view.options.map((o) => [o.id, o.answers.map((a) => a.answer)]),
    [[option.id, ['yes']]],
    'the poll is open again with its options and answers',
  );
  assert.deepEqual(view.unfixed, { by: 'Renzo', on: '2027-03-01' }, 'the history records it');
  assert.equal(addOption(as(people.organizer), id, SECOND).options.length, 2, 'poll is open');
  rejects(() => unfixDate(responded(people.organizer), id), 409, 'no date is fixed');

  fixOption(as(people.organizer), id, option.id);
  run(db, "UPDATE weekend SET closed_at = '2027-10-01T00:00:00.000Z' WHERE id = ?", id);
  rejects(() => unfixDate(responded(people.organizer), id), 409, 'archive');
});

test('F2.5 with the destination finding outside, a participant who joins without a response moves the weekend back to the responses step', (t) => {
  const { db, people, as, id } = setup(t, { destinationMode: 'external' });
  const [option] = addOption(as(people.organizer), id, FIRST).options as [DateOption];
  fixOption(as(people.organizer), id, option.id);
  // Stands in for the responses module: who is in this set has a response.
  const responded = new Set([people.organizer.personId, people.participant.personId]);
  const everyone: ProgressProvider = (database, weekendId) => ({
    everyoneResponded: allRows<{ person_id: string }>(
      database,
      'SELECT person_id FROM participation WHERE weekend_id = ?',
      weekendId,
    ).every((row) => responded.has(row.person_id)),
  });
  const admin = contextFor(db, people.admin, { progress: [progress, everyone] });
  assert.equal(getWeekend(admin, id).state, 'destination');
  assert.deepEqual(getWeekend(admin, id).missing, [people.organizer.personId]);

  const joined = setParticipant(admin, id, people.outsider.personId, 'participant');
  assert.equal(joined.state, 'responses', 'Sandor has no response yet');
  responded.add(people.outsider.personId);
  assert.equal(getWeekend(admin, id).state, 'destination', 'and forward again with his response');
});
