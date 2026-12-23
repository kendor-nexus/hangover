import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Ballot } from '@hangover/shared';
import { rejects } from '../../core/test-support.ts';
import { listHistory } from '../../core/history.ts';
import {
  getWeekend,
  removeParticipant,
  setParticipant,
  updateWeekend,
} from '../../core/weekends.ts';
import { createPerson } from '../../core/persons.ts';
import { getRow, run } from '../../db/database.ts';
import {
  castBallot,
  endExpiredRounds,
  endRoundEarly,
  enterDestination,
  extendRound,
  startRound,
  switchDestination,
} from './rounds.ts';
import { setPreview, takeShortlist } from './shortlist.ts';
import { firstDestinations, referenceShortlist, setup, type Setup } from './testing.ts';
import { readSnapshot } from '../../core/sync.ts';
import { modules } from '../index.ts';
import { findingOf, progress, type DestinationContext } from './view.ts';

type Started = Setup & {
  organizer: DestinationContext;
  /** Renzo, Pöl and Rasko as voters A, B and C. */
  a: DestinationContext;
  b: DestinationContext;
  c: DestinationContext;
  /** Destinations in the order of the shortlist: d[0] is Budapest. */
  d: string[];
  current: () => ReturnType<typeof findingOf>['rounds'][number];
  vote: (who: DestinationContext, ballot: Ballot) => ReturnType<typeof findingOf>;
  /** Preliminary answers: yes for the given destinations, no for all others of the round. */
  answer: (who: DestinationContext, yes: number[]) => ReturnType<typeof findingOf>;
};

/** Shortlist of the first `n` reference destinations, taken with the preliminary round started. */
function started(t: TestContext, n: number, options?: { confirmed?: boolean }): Started {
  const s = setup(t, options);
  const organizer = s.as(s.people.organizer);
  setPreview(organizer, s.weekendId, firstDestinations(n));
  const d = takeShortlist(organizer, s.weekendId, true).shortlist.map((x) => x.id);
  const current = () => findingOf(organizer, s.weekendId).rounds.at(-1)!;
  const vote = (who: DestinationContext, ballot: Ballot) =>
    castBallot(who, s.weekendId, current().id, ballot);
  return {
    ...s,
    organizer,
    a: organizer,
    b: s.as(s.people.participant),
    c: s.as(s.people.third),
    d,
    current,
    vote,
    answer: (who, yes) =>
      vote(who, {
        answers: Object.fromEntries(
          current().entries.map((e) => [
            e.destinationId,
            yes.some((i) => d[i] === e.destinationId),
          ]),
        ),
      }),
  };
}

const ranking = (s: Started, order: number[], veto?: number): Ballot => ({
  ranking: order.map((i) => s.d[i]!),
  veto: veto === undefined ? null : s.d[veto]!,
});

test('F4.7 the preliminary round runs to 20:00 on the third day, a follow-up starts at its end', (t) => {
  const s = started(t, 7);
  const round = s.current();
  assert.equal(round.kind, 'preliminary');
  // Monday 1 March 2027, 11:00 in Zurich: Thursday 20:00, which is 19:00 UTC.
  assert.equal(round.startedAt, '2027-03-01T10:00:00.000Z');
  assert.equal(round.deadline, '2027-03-04T19:00:00.000Z');
  s.answer(s.a, [0, 1, 2, 3]);
  s.answer(s.b, [0, 1, 4]);
  const later = new Date('2027-03-02T21:30:00Z');
  s.answer(s.as(s.people.third, { now: later }), [0, 2]);
  const [preliminary, final] = findingOf(s.organizer, s.weekendId).rounds;
  assert.equal(preliminary!.endedAt, later.toISOString());
  assert.equal(final!.startedAt, later.toISOString());
  // 22:30 in Zurich on Tuesday: Friday 20:00.
  assert.equal(final!.deadline, '2027-03-05T19:00:00.000Z');
});

test('F4.7 organizers extend the deadline to 20:00 of a later day', (t) => {
  const s = started(t, 3);
  const id = s.current().id;
  rejects(() => extendRound(s.b, s.weekendId, id, '2027-03-10'), 403, 'participant');
  rejects(() => extendRound(s.organizer, s.weekendId, id, '2027-03-03'), 400, 'earlier');
  const extended = extendRound(s.organizer, s.weekendId, id, '2027-03-10');
  assert.equal(extended.rounds[0]!.deadline, '2027-03-10T19:00:00.000Z');
});

test('F4.4, F4.14, F4.16: the last ballot ends the preliminary round, the final follows B1', (t) => {
  const s = started(t, 7);
  assert.equal(getWeekend(s.organizer, s.weekendId).state, 'destination');
  const voters = [s.people.organizer, s.people.participant, s.people.third].map((p) => p.personId);
  assert.deepEqual(new Set(s.current().missing), new Set(voters));

  s.answer(s.a, [0, 1, 2, 3]);
  // Half of the destinations is not yet a vote (F4.16).
  s.vote(s.b, { answers: { [s.d[0]!]: true, [s.d[1]!]: true } });
  assert.deepEqual(new Set(s.current().missing), new Set(voters.slice(1)));
  s.answer(s.b, [0, 1, 4]);
  assert.deepEqual(s.current().missing, [voters[2]]);
  assert.deepEqual(progress(s.db, s.weekendId).missing?.destination, [voters[2]]);
  // While the round runs there is no interim result.
  assert.ok(s.current().entries.every((e) => e.yes === null));

  const after = s.answer(s.c, [0, 2]);
  const [preliminary, final] = after.rounds;
  assert.equal(preliminary!.endedBy, 'complete');
  assert.deepEqual(
    preliminary!.entries.map((e) => e.yes),
    [3, 2, 2, 1, 1, 0, 0],
  );
  assert.equal(final!.kind, 'final');
  assert.deepEqual(
    final!.entries.map((e) => e.destinationId),
    s.d.slice(0, 5),
  );
  assert.equal(after.myBallot, null);
  assert.equal(getRow<{ n: number }>(s.db, 'SELECT COUNT(*) AS n FROM vote')!.n, 0);
});

/** Yes votes 3, 3, 3, 1, 1, 1, 1, 1, 1, 0: three are set, six tied would make nine finalists. */
function toTiebreak(s: Started) {
  s.answer(s.a, [0, 1, 2, 3, 4]);
  s.answer(s.b, [0, 1, 2, 5, 6]);
  return s.answer(s.c, [0, 1, 2, 7, 8]).rounds[1]!;
}

test('F4.17, B5: more than eight finalists start a tiebreak, a lot is noted in the result', (t) => {
  const s = started(t, 10);
  const tiebreak = toTiebreak(s);
  assert.equal(tiebreak.kind, 'tiebreak');
  assert.equal(tiebreak.picks, 2);
  assert.deepEqual(tiebreak.seeded, s.d.slice(0, 3));
  assert.deepEqual(
    tiebreak.entries.map((e) => e.destinationId),
    s.d.slice(3, 9),
  );
  // Rasko's confirmation counts, Sandor's does not: he is no participant.
  assert.equal(tiebreak.voters.length, 3);
  assert.equal(tiebreak.deadline, '2027-03-02T19:00:00.000Z');

  rejects(() => s.vote(s.a, { picks: [s.d[3]!] }), 400, 'too few picks');
  rejects(() => s.vote(s.a, { picks: [s.d[0]!, s.d[3]!] }), 400, 'seeded is no candidate');
  // Six tied with one vote each would make nine finalists: the lot fills up to five.
  s.vote(s.a, { picks: [s.d[3]!, s.d[4]!] });
  s.vote(s.b, { picks: [s.d[5]!, s.d[6]!] });
  const after = s.vote(s.c, { picks: [s.d[7]!, s.d[8]!] });
  const ended = after.rounds[1]!;
  assert.deepEqual(
    ended.entries.map((e) => [e.votes, e.lot, e.drawn]),
    [
      [1, true, true],
      [1, true, true],
      [1, true, false],
      [1, true, false],
      [1, true, false],
      [1, true, false],
    ],
  );
  assert.deepEqual(
    after.rounds[2]!.entries.map((e) => e.destinationId),
    s.d.slice(0, 5),
  );
});

test('F4.17, B5, B2: a renewed tie with at most eight in total takes all tied to the final', (t) => {
  const s = started(t, 10);
  toTiebreak(s);
  s.vote(s.a, { picks: [s.d[3]!, s.d[4]!] });
  s.vote(s.b, { picks: [s.d[3]!, s.d[5]!] });
  const after = s.vote(s.c, { picks: [s.d[4]!, s.d[5]!] });
  assert.deepEqual(
    after.rounds[1]!.entries.map((e) => [e.votes, e.lot, e.drawn]),
    [
      [2, false, false],
      [2, false, false],
      [2, false, false],
      [0, false, false],
      [0, false, false],
      [0, false, false],
    ],
  );
  const final = after.rounds[2]!;
  assert.equal(final.kind, 'final');
  assert.deepEqual(
    final.entries.map((e) => e.destinationId),
    s.d.slice(0, 6),
  );
  // Six finalists: place 1 gives 5 points, place 6 none.
  s.vote(s.a, ranking(s, [0, 1, 2, 3, 4, 5]));
  s.vote(s.b, ranking(s, [0, 1, 2, 3, 4, 5]));
  const done = endRoundEarly(s.organizer, s.weekendId, final.id);
  assert.deepEqual(
    done.rounds[2]!.entries.map((e) => e.points),
    [10, 8, 6, 4, 2, 0],
  );
  assert.equal(done.decision?.destinationId, s.d[0]);
});

/** Runs the preliminary round so that the first five destinations reach the final. */
function toFinal(s: Started) {
  s.answer(s.a, [0, 1, 2, 3, 4]);
  s.answer(s.b, [0, 1, 2, 3]);
  s.answer(s.c, [0, 1, 2]);
  assert.equal(s.current().kind, 'final');
}

test('F4.5, F4.6, D2: the final takes a ranking and one veto, the winner becomes the destination', (t) => {
  const s = started(t, 6);
  toFinal(s);
  rejects(() => s.vote(s.a, ranking(s, [0, 1, 2, 3])), 400, 'every finalist ranked');
  rejects(() => s.vote(s.a, ranking(s, [0, 1, 2, 3, 5])), 400, 'no finalist');
  s.vote(s.a, ranking(s, [0, 1, 2, 3, 4], 4));
  // Changeable until the end of the round (F4.8).
  const mine = s.vote(s.a, ranking(s, [1, 0, 2, 3, 4], 4)).myBallot;
  assert.deepEqual(mine, ranking(s, [1, 0, 2, 3, 4], 4));
  s.vote(s.a, ranking(s, [0, 1, 2, 3, 4], 4));
  s.vote(s.b, ranking(s, [1, 0, 2, 4, 3], 4));
  const after = s.vote(s.c, ranking(s, [0, 2, 1, 3, 4]));
  const final = after.rounds[1]!;
  assert.deepEqual(
    final.entries.map((e) => [e.points, e.vetoes, e.vetoedOut]),
    [
      [11, 0, false],
      [9, 0, false],
      [7, 0, false],
      [2, 0, false],
      [1, 2, true],
    ],
  );
  assert.equal(after.stage, 'decided');
  assert.deepEqual(after.decision && [after.decision.destinationId, after.decision.how], [
    s.d[0],
    'round',
  ]);
  const weekend = getWeekend(s.organizer, s.weekendId);
  assert.equal(weekend.destination, 'Budapest');
  assert.equal(weekend.state, 'organisation');
  assert.equal(getRow<{ n: number }>(s.db, 'SELECT COUNT(*) AS n FROM vote')!.n, 0);
});

test('F4.18, B6: a tie at the top starts a runoff, a renewed tie goes to the lot', (t) => {
  const s = started(t, 6);
  toFinal(s);
  s.vote(s.a, ranking(s, [0, 1, 2, 3, 4]));
  s.vote(s.b, ranking(s, [1, 0, 2, 3, 4]));
  const runoff = s.vote(s.c, ranking(s, [2, 3, 4, 0, 1])).rounds[2]!;
  assert.equal(runoff.kind, 'runoff');
  assert.deepEqual(
    runoff.entries.map((e) => e.destinationId),
    [s.d[0], s.d[2]],
  );
  assert.equal(runoff.picks, 1);
  rejects(() => s.vote(s.a, { picks: [s.d[1]!] }), 400, 'not tied');
  s.vote(s.a, { picks: [s.d[2]!] });
  s.vote(s.b, { picks: [s.d[0]!] });
  const after = endRoundEarly(s.organizer, s.weekendId, runoff.id);
  assert.deepEqual(
    after.rounds[2]!.entries.map((e) => [e.votes, e.lot, e.drawn]),
    [
      [1, true, true],
      [1, true, false],
    ],
  );
  assert.equal(after.decision?.destinationId, s.d[0]);
  assert.equal(getWeekend(s.organizer, s.weekendId).destination, 'Budapest');
});

test('F4.18: equal points, fewer vetoes win without a runoff', (t) => {
  const s = started(t, 6);
  toFinal(s);
  s.vote(s.a, ranking(s, [0, 1, 2, 3, 4], 2));
  s.vote(s.b, ranking(s, [1, 0, 2, 3, 4]));
  const after = s.vote(s.c, ranking(s, [2, 3, 4, 0, 1]));
  // Budapest and Belgrad both have 8 points; Belgrad has one veto, which does not drop it (B3).
  assert.deepEqual(
    after.rounds[1]!.entries.map((e) => [e.points, e.vetoes, e.vetoedOut]),
    [
      [8, 0, false],
      [7, 0, false],
      [8, 1, false],
      [5, 0, false],
      [2, 0, false],
    ],
  );
  assert.equal(after.rounds.length, 2);
  assert.deepEqual(after.decision && [after.decision.destinationId, after.decision.how], [
    s.d[0],
    'round',
  ]);
});

test('F4.20 organizers end a round at once, missing votes abstain', (t) => {
  const s = started(t, 3);
  rejects(() => endRoundEarly(s.b, s.weekendId, s.current().id), 403, 'participant');
  s.answer(s.a, [1]);
  rejects(() => endRoundEarly(s.organizer, s.weekendId, s.current().id), 409, 'one ballot');
  s.vote(s.c, { answers: { [s.d[1]!]: true } });
  rejects(
    () => endRoundEarly(s.organizer, s.weekendId, s.current().id),
    409,
    'a partial ballot is not yet a vote (F4.16)',
  );
  s.answer(s.b, []);
  const after = endRoundEarly(s.organizer, s.weekendId, s.current().id);
  assert.equal(after.rounds[0]!.endedBy, 'organizer');
  // The partial ballot counts where it answered, elsewhere it abstains.
  assert.deepEqual(
    after.rounds[0]!.entries.map((e) => e.yes),
    [0, 2, 0],
  );
  // F4.21: the only destination with a yes becomes the destination without a final.
  assert.equal(after.rounds.length, 1);
  assert.deepEqual(after.decision && [after.decision.destinationId, after.decision.how], [
    s.d[1],
    'single',
  ]);
  assert.equal(getWeekend(s.organizer, s.weekendId).destination, 'Prag');
  rejects(() => endRoundEarly(s.organizer, s.weekendId, after.rounds[0]!.id), 409, 'ended');
});

test('F4.21 without any yes the organizers start a new preliminary round or enter a destination', (t) => {
  const s = started(t, 3);
  s.answer(s.a, []);
  s.answer(s.b, []);
  const none = endRoundEarly(s.organizer, s.weekendId, s.current().id);
  assert.equal(none.stage, 'noYes');
  assert.equal(getWeekend(s.organizer, s.weekendId).state, 'destination');
  assert.deepEqual(progress(s.db, s.weekendId).missing?.destination, [s.people.organizer.personId]);

  const again = startRound(s.organizer, s.weekendId);
  assert.equal(again.stage, 'round');
  assert.equal(again.rounds.length, 2);
  s.answer(s.a, []);
  s.answer(s.c, []);
  endRoundEarly(s.organizer, s.weekendId, s.current().id);
  rejects(
    () => enterDestination(s.b, s.weekendId, { text: 'Lissabon' }),
    403,
    'participant enters',
  );
  rejects(
    () => enterDestination(s.organizer, s.weekendId, { destinationId: 'unknown' }),
    404,
    'unknown destination',
  );
  const entered = enterDestination(s.organizer, s.weekendId, { text: 'Lissabon' });
  assert.deepEqual(entered.decision && [entered.decision.destinationId, entered.decision.how], [
    null,
    'organizer',
  ]);
  assert.equal(getWeekend(s.organizer, s.weekendId).destination, 'Lissabon');
  rejects(() => startRound(s.organizer, s.weekendId), 409, 'decided');
});

test('F4.19 the next placed moves up with the reason for all, a tie starts a runoff', (t) => {
  const s = started(t, 6);
  toFinal(s);
  s.vote(s.a, ranking(s, [0, 1, 2, 3, 4], 4));
  s.vote(s.b, ranking(s, [0, 2, 1, 3, 4], 4));
  const decided = endRoundEarly(s.organizer, s.weekendId, s.current().id);
  // Budapest 8, Prag 5, Belgrad 5, Sofia 2, all without veto; Bukarest vetoed out.
  assert.deepEqual(decided.nextUp, [s.d[1], s.d[2]]);
  rejects(() => switchDestination(s.b, s.weekendId, 'Ausgebucht'), 403, 'participant');
  s.withdraw(s.people.participant, s.people.third);
  rejects(
    () => switchDestination(s.organizer, s.weekendId, 'Ausgebucht'),
    409,
    'a runoff with one voter (F4.22)',
  );
  assert.equal(findingOf(s.b, s.weekendId).shortlist[0]!.unavailableReason, null);
  s.confirm(s.people.participant, s.people.third);

  const runoff = switchDestination(s.organizer, s.weekendId, 'Flüge ausgebucht');
  assert.equal(runoff.stage, 'round');
  assert.equal(runoff.decision, null);
  assert.equal(runoff.shortlist[0]!.unavailableReason, 'Flüge ausgebucht');
  assert.equal(getWeekend(s.b, s.weekendId).destination, null);
  assert.equal(getWeekend(s.b, s.weekendId).state, 'destination');
  assert.deepEqual(
    s.current().entries.map((e) => e.destinationId),
    [s.d[1], s.d[2]],
  );
  s.vote(s.a, { picks: [s.d[2]!] });
  s.vote(s.b, { picks: [s.d[2]!] });
  const moved = s.vote(s.c, { picks: [s.d[1]!] });
  assert.deepEqual(moved.decision && [moved.decision.destinationId, moved.decision.how], [
    s.d[2],
    'switch',
  ]);
  assert.equal(getWeekend(s.b, s.weekendId).destination, 'Belgrad');
  // Belgrad cannot be booked either: Prag is the only one left.
  assert.deepEqual(moved.nextUp, [s.d[1]]);
  const last = switchDestination(s.organizer, s.weekendId, 'Hotel voll');
  assert.equal(last.decision?.destinationId, s.d[1]);
  assert.equal(getWeekend(s.b, s.weekendId).destination, 'Prag');
  assert.deepEqual(
    findingOf(s.b, s.weekendId).shortlist.map((x) => x.unavailableReason),
    ['Flüge ausgebucht', null, 'Hotel voll', null, null, null],
  );
  assert.deepEqual(last.nextUp, [s.d[3]]);
});

test('F4.19, B4: on equal points the one with fewer vetoes moves up alone', (t) => {
  const s = started(t, 6);
  toFinal(s);
  s.vote(s.a, ranking(s, [0, 1, 2, 3, 4], 2));
  s.vote(s.b, ranking(s, [0, 2, 1, 3, 4]));
  const decided = endRoundEarly(s.organizer, s.weekendId, s.current().id);
  // Budapest 8, Prag 5 without veto, Belgrad 5 with one, Sofia 2, Bukarest 0.
  assert.deepEqual(decided.nextUp, [s.d[1]]);
  const moved = switchDestination(s.organizer, s.weekendId, 'Ausgebucht');
  assert.equal(moved.rounds.length, 2);
  assert.deepEqual(moved.decision && [moved.decision.destinationId, moved.decision.how], [
    s.d[1],
    'switch',
  ]);
  assert.deepEqual(moved.nextUp, [s.d[2]]);
});

test('F4.19, B3: if the vetoes do not count, equal points move up together', (t) => {
  const s = started(t, 3);
  // Eight voters: Renzo, Pöl and Rasko plus five more, so that every finalist gets two vetoes or more.
  const admin = s.as(s.people.admin);
  const more = ['Ada', 'Bela', 'Cora', 'Dario', 'Elena'].map((name) => {
    const person = createPerson(admin, { name, isAdmin: false }).person;
    setParticipant(s.organizer, s.weekendId, person.id, 'participant');
    return { personId: person.id, isAdmin: false };
  });
  s.confirm(...more);
  const voters = [s.a, s.b, s.c, ...more.map((actor) => s.as(actor))];
  voters.forEach((who) => s.answer(who, [0, 1, 2]));
  assert.equal(s.current().kind, 'final');
  // Budapest 16 points, Prag and Belgrad 4 each; vetoes: Budapest 2, Prag 2, Belgrad 4.
  const vetoed = [0, 0, 1, 1, 2, 2, 2, 2];
  voters.forEach((who, i) => s.vote(who, ranking(s, i < 4 ? [0, 1, 2] : [0, 2, 1], vetoed[i])));
  const decided = findingOf(s.organizer, s.weekendId);
  assert.equal(decided.decision?.destinationId, s.d[0]);
  // Prag has fewer vetoes than Belgrad, but all three have two or more: only the points count.
  assert.deepEqual(decided.nextUp, [s.d[1], s.d[2]]);
  const runoff = switchDestination(s.organizer, s.weekendId, 'Flüge ausgebucht');
  assert.equal(runoff.stage, 'round');
  assert.equal(runoff.decision, null);
  assert.deepEqual(
    s.current().entries.map((e) => e.destinationId),
    [s.d[1], s.d[2]],
  );
});

test('F4.15, F4.14: the job extends a round without votes and ends one with votes, once', (t) => {
  const s = started(t, 3);
  const env = (now: string) => ({ ...s.organizer, now: new Date(now) });
  endExpiredRounds(env('2027-03-04T18:59:00Z'));
  assert.equal(s.current().deadline, '2027-03-04T19:00:00.000Z');
  endExpiredRounds(env('2027-03-04T19:00:30Z'));
  assert.equal(s.current().deadline, '2027-03-07T19:00:00.000Z');
  assert.equal(s.current().endedAt, null);
  endExpiredRounds(env('2027-03-04T19:00:30Z'));
  assert.equal(s.current().deadline, '2027-03-07T19:00:00.000Z');
  // After a week without the server the deadline moves on until it lies ahead.
  endExpiredRounds(env('2027-03-15T12:00:00Z'));
  assert.equal(s.current().deadline, '2027-03-16T19:00:00.000Z');

  s.answer(s.a, [0, 1]);
  s.answer(s.b, [1]);
  const at = '2027-03-16T19:01:00Z';
  endExpiredRounds(env(at));
  const [preliminary, final] = findingOf(s.organizer, s.weekendId).rounds;
  assert.equal(preliminary!.endedBy, 'deadline');
  assert.equal(preliminary!.endedAt, new Date(at).toISOString());
  assert.equal(final!.startedAt, new Date(at).toISOString());
  endExpiredRounds(env('2027-03-16T19:02:00Z'));
  assert.equal(findingOf(s.organizer, s.weekendId).rounds.length, 2);
});

test('D1 voters follow participation and confirmation, who drops out loses the ballot', (t) => {
  const s = setup(t);
  s.withdraw(s.people.third);
  const organizer = s.as(s.people.organizer);
  const participant = s.as(s.people.participant);
  const third = s.as(s.people.third);
  const renzo = s.people.organizer.personId;
  const pol = s.people.participant.personId;
  const rasko = s.people.third.personId;
  setPreview(organizer, s.weekendId, firstDestinations(3));
  const round = takeShortlist(organizer, s.weekendId, true).rounds[0]!;
  assert.deepEqual(new Set(round.voters), new Set([renzo, pol]));
  assert.equal(findingOf(third, s.weekendId).canVote, false);
  rejects(() => castBallot(third, s.weekendId, round.id, { answers: {} }), 403, 'not confirmed');
  rejects(
    () => castBallot(s.as(s.people.admin), s.weekendId, round.id, { answers: {} }),
    403,
    'administrator without confirmation',
  );
  const all = (yes: boolean[]) => ({
    answers: Object.fromEntries(round.entries.map((e, i) => [e.destinationId, yes[i]!])),
  });
  const votesOf = (person: string) =>
    getRow<{ n: number }>(s.db, 'SELECT COUNT(*) AS n FROM vote WHERE person_id = ?', person)!.n;
  const now = () => findingOf(organizer, s.weekendId).rounds[0]!;

  // A confirmation during the round gives the vote at once.
  s.confirm(s.people.third);
  assert.equal(findingOf(third, s.weekendId).canVote, true);
  castBallot(third, s.weekendId, round.id, all([true, false, false]));
  castBallot(organizer, s.weekendId, round.id, all([true, true, false]));
  // A withdrawn confirmation deletes the ballot of the running round.
  s.withdraw(s.people.third);
  assert.equal(votesOf(rasko), 0);
  assert.deepEqual(new Set(now().voters), new Set([renzo, pol]));
  assert.deepEqual(now().missing, [pol]);
  // Confirmed again, Rasko votes anew and is missing until then.
  s.confirm(s.people.third);
  assert.deepEqual(new Set(now().missing), new Set([pol, rasko]));
  castBallot(third, s.weekendId, round.id, all([false, false, true]));
  const next = castBallot(participant, s.weekendId, round.id, all([true, true, false]));
  assert.equal(next.rounds[0]!.endedBy, 'complete');
  assert.deepEqual(
    next.rounds[0]!.entries.map((e) => e.yes),
    [2, 2, 1],
  );
});

test('F4.8 everybody sees and changes only the own ballot, nobody else’s, nor the administrator', (t) => {
  const s = started(t, 3);
  const renzo = { answers: { [s.d[0]!]: true, [s.d[1]!]: false } };
  s.vote(s.a, renzo);
  s.vote(s.a, { answers: { [s.d[1]!]: true } });
  const own = findingOf(s.a, s.weekendId);
  assert.deepEqual(own.myBallot, { answers: { [s.d[0]!]: true, [s.d[1]!]: true } });
  for (const other of [s.b, s.c, s.as(s.people.admin)]) {
    const view = findingOf(other, s.weekendId);
    assert.equal(view.myBallot, null);
    assert.ok(view.rounds[0]!.entries.every((e) => e.yes === null));
  }
  s.vote(s.b, { answers: { [s.d[2]!]: false } });
  assert.deepEqual(findingOf(s.b, s.weekendId).myBallot, { answers: { [s.d[2]!]: false } });
  // Votes go into no history entry.
  assert.deepEqual(listHistory(s.organizer, s.weekendId), []);
});

test('D2 after the end of a round the database file holds no single vote', (t) => {
  const s = started(t, 3);
  const file = s.db.location();
  assert.ok(file);
  const marker = Buffer.from(s.people.participant.personId + s.d[1]!);
  s.vote(s.b, { answers: { [s.d[0]!]: false, [s.d[1]!]: true, [s.d[2]!]: false } });
  assert.ok(statSync(`${file}-wal`).size > 0, 'the vote is in the log of SQLite');
  // The job of every minute empties the log, also without a round to end.
  assert.equal(endExpiredRounds(s.organizer), true);
  assert.equal(statSync(`${file}-wal`).size, 0);
  assert.ok(readFileSync(file).includes(marker), 'the vote is in the file while the round runs');
  s.answer(s.c, []);
  endRoundEarly(s.organizer, s.weekendId, s.current().id);
  assert.ok(!readFileSync(file).includes(marker), 'no vote in the file after the end');
  assert.equal(getRow<{ n: number }>(s.db, 'SELECT COUNT(*) AS n FROM vote')!.n, 0);
});

test('F4.4 F4.6: all 35 destinations of the reference go through the preliminary round and the final', (t) => {
  const s = setup(t);
  const organizer = s.as(s.people.organizer);
  setPreview(organizer, s.weekendId, referenceShortlist());
  const view = takeShortlist(organizer, s.weekendId, true);
  const ids = view.shortlist.map((x) => x.id);
  assert.equal(ids.length, 35);
  const yes = (indexes: number[]) => ({
    answers: Object.fromEntries(ids.map((id, i) => [id, indexes.includes(i)])),
  });
  const roundId = () => findingOf(organizer, s.weekendId).rounds.at(-1)!.id;
  castBallot(organizer, s.weekendId, roundId(), yes([0, 7, 10, 19, 29]));
  castBallot(s.as(s.people.participant), s.weekendId, roundId(), yes([0, 7, 10, 19]));
  const final = castBallot(s.as(s.people.third), s.weekendId, roundId(), yes([0, 7, 10]));
  const finalRound = final.rounds[1]!;
  assert.equal(finalRound.kind, 'final');
  const cities = (list: string[]) =>
    list.map((id) => final.shortlist.find((x) => x.id === id)!.city);
  assert.deepEqual(cities(finalRound.entries.map((e) => e.destinationId)), [
    'Budapest',
    'Porto',
    'Neapel',
    'Köln',
    'Kopenhagen',
  ]);
  const order = (...names: string[]) => ({
    ranking: names.map((n) => final.shortlist.find((x) => x.city === n)!.id),
    veto: null,
  });
  castBallot(
    organizer,
    s.weekendId,
    roundId(),
    order('Porto', 'Neapel', 'Budapest', 'Köln', 'Kopenhagen'),
  );
  castBallot(
    s.as(s.people.participant),
    s.weekendId,
    roundId(),
    order('Porto', 'Budapest', 'Neapel', 'Kopenhagen', 'Köln'),
  );
  const done = castBallot(
    s.as(s.people.third),
    s.weekendId,
    roundId(),
    order('Neapel', 'Porto', 'Köln', 'Budapest', 'Kopenhagen'),
  );
  assert.equal(done.stage, 'decided');
  assert.equal(getWeekend(organizer, s.weekendId).destination, 'Porto');
  assert.deepEqual(
    done.rounds[1]!.entries.map((e) => e.points),
    [6, 11, 9, 3, 1],
  );
});

test('F4.22 two voters to start, two ballots to end, one ballot at the deadline adds a day', (t) => {
  const s = setup(t);
  s.withdraw(s.people.participant, s.people.third);
  const organizer = s.as(s.people.organizer);
  setPreview(organizer, s.weekendId, firstDestinations(3));
  rejects(() => takeShortlist(organizer, s.weekendId, true), 409, 'one voter');
  assert.equal(findingOf(organizer, s.weekendId).stage, 'empty');
  s.confirm(s.people.participant);
  const round = takeShortlist(organizer, s.weekendId, true).rounds[0]!;
  const env = (now: string) => ({ ...organizer, now: new Date(now) });
  const now = () => findingOf(organizer, s.weekendId).rounds[0]!;
  const all = (who: DestinationContext) =>
    castBallot(who, s.weekendId, round.id, {
      answers: Object.fromEntries(round.entries.map((e) => [e.destinationId, true])),
    });

  // A partial ballot is no vote yet (F4.16): the deadline moves on by the default length (F4.15).
  castBallot(organizer, s.weekendId, round.id, {
    answers: { [round.entries[0]!.destinationId]: true },
  });
  endExpiredRounds(env('2027-03-04T19:00:30Z'));
  assert.equal(now().deadline, '2027-03-07T19:00:00.000Z');
  // One ballot alone gives no result, neither early nor at the deadline, which moves by a day.
  all(organizer);
  rejects(() => endRoundEarly(organizer, s.weekendId, round.id), 409, 'one ballot');
  endExpiredRounds(env('2027-03-07T19:00:30Z'));
  assert.equal(now().endedAt, null);
  assert.equal(now().deadline, '2027-03-08T19:00:00.000Z');
  endExpiredRounds(env('2027-03-10T12:00:00Z'));
  assert.equal(now().deadline, '2027-03-10T19:00:00.000Z');
  // The second ballot ends it (F4.14).
  assert.equal(all(s.as(s.people.participant)).rounds[0]!.endedBy, 'complete');
});

test('D1, F4.14: a participant removed from the weekend loses the ballot, the others end the round', (t) => {
  const s = started(t, 3);
  const rasko = s.people.third.personId;
  const votesOf = (person: string) =>
    getRow<{ n: number }>(s.db, 'SELECT COUNT(*) AS n FROM vote WHERE person_id = ?', person)!.n;
  s.answer(s.c, [0, 1, 2]);
  s.answer(s.b, [1]);
  assert.equal(votesOf(rasko), 3);
  removeParticipant(s.organizer, s.weekendId, rasko);
  assert.equal(votesOf(rasko), 0);
  assert.deepEqual(s.current().missing, [s.people.organizer.personId]);
  assert.ok(!s.current().voters.includes(rasko));
  const after = s.answer(s.a, [1]);
  assert.equal(after.rounds[0]!.endedBy, 'complete');
  // The removed ballot does not count: Prag has the only yes and wins without a final (F4.21).
  assert.deepEqual(
    after.rounds[0]!.entries.map((e) => e.yes),
    [0, 2, 0],
  );
  assert.equal(after.decision?.destinationId, s.d[1]);
});

test('D1, F4.14: whoever drops out of the last missing voters ends the round', (t) => {
  const s = started(t, 3);
  s.answer(s.a, [0]);
  s.answer(s.b, [0, 1]);
  s.withdraw(s.people.third);
  const [preliminary, final] = findingOf(s.organizer, s.weekendId).rounds;
  assert.equal(preliminary!.endedBy, 'complete');
  assert.equal(final!.kind, 'final');
  assert.deepEqual(
    new Set(final!.voters),
    new Set([s.people.organizer.personId, s.people.participant.personId]),
  );
});

test('F2.4 a destination found outside is entered only when no round runs', (t) => {
  const s = started(t, 3);
  updateWeekend(s.organizer, s.weekendId, { settings: { destinationMode: 'external' } });
  rejects(() => enterDestination(s.organizer, s.weekendId, { text: 'Rom' }), 409, 'a round runs');
  assert.equal(getWeekend(s.organizer, s.weekendId).destination, null);
  s.answer(s.a, [1]);
  s.answer(s.b, [1]);
  assert.equal(endRoundEarly(s.organizer, s.weekendId, s.current().id).decision?.text, 'Prag');
  enterDestination(s.organizer, s.weekendId, { text: 'Rom' });
  assert.equal(getWeekend(s.organizer, s.weekendId).destination, 'Rom');
});

test('F4.14 a ballot or an extension after the deadline first settles the round like the job', (t) => {
  const s = started(t, 3);
  const id = s.current().id;
  const yes = (i: number) => ({
    answers: Object.fromEntries(s.d.map((d, j) => [d, j === i])),
  });
  const at = (now: string) => ({ now: new Date(now) });
  // Nobody had voted: the round moves on by its default length and takes the ballot (F4.15).
  castBallot(s.as(s.people.organizer, at('2027-03-04T19:00:30Z')), s.weekendId, id, yes(0));
  assert.equal(s.current().deadline, '2027-03-07T19:00:00.000Z');
  castBallot(s.b, s.weekendId, id, yes(1));
  // Two ballots when the deadline has passed: the round ends and takes no more.
  const late = at('2027-03-07T19:00:30Z');
  rejects(
    () => castBallot(s.as(s.people.third, late), s.weekendId, id, yes(2)),
    409,
    'ballot after the deadline',
  );
  const [preliminary, final] = findingOf(s.organizer, s.weekendId).rounds;
  assert.equal(preliminary!.endedBy, 'deadline');
  assert.equal(preliminary!.endedAt, late.now.toISOString());
  s.vote(s.a, { ranking: [s.d[0]!, s.d[1]!], veto: null });
  s.vote(s.b, { ranking: [s.d[1]!, s.d[0]!], veto: null });
  const past = at(new Date(Date.parse(final!.deadline) + 30_000).toISOString());
  rejects(
    () => extendRound(s.as(s.people.organizer, past), s.weekendId, final!.id, '2027-03-20'),
    409,
    'extension after the deadline',
  );
  assert.equal(findingOf(s.organizer, s.weekendId).rounds[1]!.endedBy, 'deadline');
});

test('F4.19 without a next placed the decision is lifted and the stand is as without a yes', (t) => {
  const s = started(t, 3);
  s.answer(s.a, [1]);
  s.answer(s.b, [1]);
  const single = endRoundEarly(s.organizer, s.weekendId, s.current().id);
  assert.equal(single.decision?.how, 'single');
  assert.deepEqual(single.nextUp, []);
  rejects(() => switchDestination(s.b, s.weekendId, 'Ausgebucht'), 403, 'participant');

  const lifted = switchDestination(s.organizer, s.weekendId, 'Ausgebucht');
  assert.equal(lifted.stage, 'noYes');
  assert.equal(lifted.decision, null);
  assert.equal(lifted.shortlist[1]!.unavailableReason, 'Ausgebucht');
  assert.equal(getWeekend(s.b, s.weekendId).destination, null);
  assert.equal(getWeekend(s.b, s.weekendId).state, 'destination');
  rejects(() => switchDestination(s.organizer, s.weekendId, 'Nochmals'), 409, 'nothing chosen');
  rejects(
    () => enterDestination(s.organizer, s.weekendId, { destinationId: s.d[1]! }),
    404,
    'a destination that cannot be booked',
  );

  // A new preliminary round leaves the one that cannot be booked out.
  const again = startRound(s.organizer, s.weekendId);
  assert.equal(again.stage, 'round');
  assert.deepEqual(
    s.current().entries.map((e) => e.destinationId),
    [s.d[0], s.d[2]],
  );
});

test('F4.19 a destination entered by the organizers cannot be given up', (t) => {
  const s = started(t, 3);
  s.answer(s.a, []);
  s.answer(s.b, []);
  endRoundEarly(s.organizer, s.weekendId, s.current().id);
  enterDestination(s.organizer, s.weekendId, { destinationId: s.d[0]! });
  rejects(() => switchDestination(s.organizer, s.weekendId, 'Ausgebucht'), 409, 'organizer entry');
});

test('F4.8, F10.1 the state on the device carries no ballot of a running round', (t) => {
  const s = started(t, 3);
  const parts = modules.flatMap((m) => (m.state ? [[m.name, m.state] as never] : []));
  const before = readSnapshot(s.b, s.weekendId, undefined, parts);
  s.answer(s.a, [0, 2]);
  const after = readSnapshot(s.b, s.weekendId, undefined, parts);
  assert.deepEqual(after.modules, before.modules);
  assert.doesNotMatch(JSON.stringify(after), /answers|ballot|myBallot/);
});

test('F4.19: after a canceled decision the runoff of a new final is a round, not a moving up', (t) => {
  const s = started(t, 3);
  s.answer(s.a, [1]);
  s.answer(s.b, [1]);
  endRoundEarly(s.organizer, s.weekendId, s.current().id);
  assert.equal(switchDestination(s.organizer, s.weekendId, 'Ausgebucht').stage, 'noYes');

  // A new preliminary round without Prag, a final with a tie at the top, its runoff.
  startRound(s.organizer, s.weekendId);
  s.answer(s.a, [0, 2]);
  s.answer(s.b, [0, 2]);
  endRoundEarly(s.organizer, s.weekendId, s.current().id);
  assert.equal(s.current().kind, 'final');
  s.vote(s.a, ranking(s, [0, 2]));
  s.vote(s.b, ranking(s, [2, 0]));
  endRoundEarly(s.organizer, s.weekendId, s.current().id);
  assert.equal(s.current().kind, 'runoff');
  s.vote(s.a, { picks: [s.d[2]!] });
  s.vote(s.b, { picks: [s.d[2]!] });
  const decided = endRoundEarly(s.organizer, s.weekendId, s.current().id);
  assert.deepEqual(decided.decision && [decided.decision.destinationId, decided.decision.how], [
    s.d[2],
    'round',
  ]);
});

test('F4.22, D1, D2: fewer than two voters left cancel the running round without a result, as without a yes', (t) => {
  const s = started(t, 3);
  const round = s.current();
  const votesOf = () =>
    getRow<{ n: number }>(s.db, 'SELECT COUNT(*) AS n FROM vote WHERE round_id = ?', round.id)!.n;
  s.answer(s.a, [0, 1]);
  s.withdraw(s.people.third);
  assert.equal(s.current().endedAt, null, 'two voters are enough to go on');

  s.withdraw(s.people.participant);
  const canceled = findingOf(s.organizer, s.weekendId);
  const [only] = canceled.rounds;
  assert.equal(canceled.rounds.length, 1);
  assert.equal(only!.endedBy, 'canceled');
  assert.ok(only!.endedAt);
  assert.deepEqual(
    only!.entries.map((e) => [e.yes, e.points, e.votes]),
    [
      [null, null, null],
      [null, null, null],
      [null, null, null],
    ],
  );
  // The single remaining ballot is gone, so no result shows it (F4.8).
  assert.equal(votesOf(), 0);
  assert.equal(canceled.stage, 'noYes');
  assert.equal(canceled.decision, null);
  assert.equal(canceled.canVote, false);
  assert.deepEqual(progress(s.db, s.weekendId).missing, {
    destination: [s.people.organizer.personId],
  });
  rejects(() => startRound(s.organizer, s.weekendId), 409, 'a new round needs two voters');

  // As after no yes: with two voters again a new preliminary round starts, or a destination is entered.
  s.confirm(s.people.participant);
  const again = startRound(s.organizer, s.weekendId);
  assert.equal(again.stage, 'round');
  assert.equal(again.rounds.length, 2);
});

test('F4.22: a final with fewer than two voters left is canceled too, an organizer enters the destination', (t) => {
  const s = started(t, 6);
  toFinal(s);
  s.vote(s.a, ranking(s, [0, 1, 2, 3, 4]));
  s.withdraw(s.people.participant, s.people.third);
  const view = findingOf(s.organizer, s.weekendId);
  assert.deepEqual(
    view.rounds.map((r) => [r.kind, r.endedBy]),
    [
      ['preliminary', 'complete'],
      ['final', 'canceled'],
    ],
  );
  assert.ok(view.rounds[1]!.entries.every((e) => e.points === null && e.vetoes === null));
  assert.equal(view.stage, 'noYes');
  assert.deepEqual(view.nextUp, []);
  const entered = enterDestination(s.organizer, s.weekendId, { destinationId: s.d[3]! });
  assert.deepEqual(entered.decision && [entered.decision.destinationId, entered.decision.how], [
    s.d[3],
    'organizer',
  ]);
});

test('F4.22: a round already left with one voter is canceled at its deadline instead of extended', (t) => {
  const s = started(t, 3);
  const round = s.current();
  s.answer(s.a, [0]);
  // As stored by an earlier version, which kept such a round running.
  for (const person of [s.people.participant, s.people.third]) {
    run(
      s.db,
      'DELETE FROM round_voter WHERE round_id = ? AND person_id = ?',
      round.id,
      person.personId,
    );
  }
  endExpiredRounds({ ...s.organizer, now: new Date('2027-03-04T19:00:30Z') });
  const view = findingOf(s.organizer, s.weekendId);
  assert.equal(view.rounds[0]!.endedBy, 'canceled');
  assert.equal(view.rounds[0]!.deadline, round.deadline);
  assert.equal(view.stage, 'noYes');
  assert.equal(
    getRow<{ n: number }>(s.db, 'SELECT COUNT(*) AS n FROM vote WHERE round_id = ?', round.id)!.n,
    0,
  );
});
