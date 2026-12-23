import {
  addDays,
  countYes,
  dayIn,
  deadlineAfter,
  deadlineOn,
  DESTINATION_REFUSALS,
  finalOutcome,
  finalStanding,
  MIN_BALLOTS,
  preliminaryOutcome,
  ROUND_DAYS,
  tiebreakOutcome,
  secureRandomInt,
  tallyFinal,
  runoffOutcome,
  uuidv7,
  type Ballot,
  type DestinationFinding,
  type FinalBallot,
  type RandomInt,
  type RoundKind,
  type YesNoBallot,
} from '@hangover/shared';
import type { Context } from '../../core/context.ts';
import { conflict, forbidden, invalid, notFound } from '../../core/errors.ts';
import { authorize, bumpVersion } from '../../core/weekends.ts';
import { allRows, getRow, run, transaction, type Database } from '../../db/database.ts';
import {
  ballotCount,
  candidatesOf,
  decisionOf,
  findingOf,
  missingVoters,
  nextUpOf,
  openRound,
  stageNow,
  votersOf,
  type RoundRow,
  type DestinationContext,
} from './view.ts';

/** What starting and ending a round needs; requests and the job of the module both have it. */
export type RoundEnv = Pick<Context, 'db' | 'now' | 'timeZone' | 'progress'> & {
  random?: RandomInt;
};

/**
 * Persons who may vote now (D1): participants whose confirmation the responses module reports.
 * Without such a report nobody may vote (docs/03-arch.md, Components).
 */
function eligible(env: RoundEnv, weekendId: string): string[] {
  const confirmed = new Set(env.progress.flatMap((p) => p(env.db, weekendId).confirmed ?? []));
  return allRows<{ person_id: string }>(
    env.db,
    'SELECT person_id FROM participation WHERE weekend_id = ? ORDER BY person_id',
    weekendId,
  )
    .map((row) => row.person_id)
    .filter((person) => confirmed.has(person));
}

/** Starts a round with its candidates, deadline (F4.7) and voters (D1); returns its id. */
function beginRound(
  env: RoundEnv,
  weekendId: string,
  kind: RoundKind,
  candidates: readonly string[],
  extra: { picks?: number; seeded?: readonly string[] } = {},
): string {
  const id = uuidv7(env.now.getTime());
  run(
    env.db,
    `INSERT INTO vote_round (id, weekend_id, kind, started_at, deadline, picks, seeded)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id,
    weekendId,
    kind,
    env.now.toISOString(),
    deadlineAfter(env.now, ROUND_DAYS[kind], env.timeZone).toISOString(),
    extra.picks ?? null,
    JSON.stringify(extra.seeded ?? []),
  );
  candidates.forEach((destination, i) =>
    run(
      env.db,
      'INSERT INTO round_entry (round_id, destination_id, position) VALUES (?, ?, ?)',
      id,
      destination,
      i + 1,
    ),
  );
  for (const person of eligible(env, weekendId)) {
    run(env.db, 'INSERT INTO round_voter (round_id, person_id) VALUES (?, ?)', id, person);
  }
  return id;
}

/** Sets the destination of the weekend (F4.6, F4.21, F4.19). */
function decide(
  env: RoundEnv,
  weekendId: string,
  destinationId: string | null,
  text: string,
  how: 'round' | 'single' | 'organizer' | 'switch',
) {
  run(
    env.db,
    `INSERT INTO destination_decision (weekend_id, destination_id, how, decided_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (weekend_id) DO UPDATE SET destination_id = excluded.destination_id,
       how = excluded.how, decided_at = excluded.decided_at`,
    weekendId,
    destinationId,
    how,
    env.now.toISOString(),
  );
  run(env.db, 'UPDATE weekend SET destination = ? WHERE id = ?', text, weekendId);
}

const cityOf = (db: Database, destinationId: string) =>
  getRow<{ city: string }>(db, 'SELECT city FROM destination WHERE id = ?', destinationId)!.city;

/** The destination is found outside the app; organizers enter it (F2.4). */
export function foundOutside(db: Database, weekendId: string): boolean {
  return (
    getRow<{ destination_mode: string }>(
      db,
      'SELECT destination_mode FROM weekend WHERE id = ?',
      weekendId,
    )?.destination_mode === 'external'
  );
}

/** Starts the preliminary round with all destinations of the shortlist (F4.3, F4.21). */
export function startPreliminary(env: RoundEnv, weekendId: string): void {
  if (foundOutside(env.db, weekendId)) throw conflict(DESTINATION_REFUSALS.external);
  const stage = stageNow(env.db, weekendId);
  if (stage !== 'shortlist' && stage !== 'noYes') {
    throw conflict(DESTINATION_REFUSALS.notNow);
  }
  if (eligible(env, weekendId).length < MIN_BALLOTS) {
    throw conflict(DESTINATION_REFUSALS.needTwo);
  }
  const destinations = allRows<{ id: string }>(
    env.db,
    `SELECT id FROM destination WHERE weekend_id = ? AND status = 'taken'
     AND unavailable_reason IS NULL ORDER BY position, id`,
    weekendId,
  ).map((row) => row.id);
  if (destinations.length < 2) throw conflict(DESTINATION_REFUSALS.fewDestinations);
  beginRound(env, weekendId, 'preliminary', destinations);
}

export function startRound(ctx: DestinationContext, weekendId: string): DestinationFinding {
  authorize(ctx, weekendId, 'round.manage');
  transaction(ctx.db, () => {
    startPreliminary(ctx, weekendId);
    bumpVersion(ctx.db, weekendId);
  });
  return findingOf(ctx, weekendId);
}

type VoteRow = { person_id: string; destination_id: string; value: number; veto: number };

const flag = (value: boolean) => (value ? 1 : 0);

/** Ends the round once every voter has voted, if at least two did (F4.14, F4.22). */
function endIfComplete(env: RoundEnv, round: RoundRow): boolean {
  return (
    missingVoters(env.db, round).length === 0 &&
    ballotCount(env.db, round) >= MIN_BALLOTS &&
    endRound(env, round.id, 'complete')
  );
}

/**
 * Ends a running round (docs/03-arch.md, Closing a round), inside the caller's transaction: writes
 * the result per destination, deletes every vote (D2) and starts the next round in the same
 * moment or sets the destination. Missing votes count as abstention (F4.20). Returns false if the
 * round had ended already, so a repetition changes nothing.
 */
function endRound(env: RoundEnv, roundId: string, by: 'deadline' | 'complete' | 'organizer') {
  const round = getRow<RoundRow>(
    env.db,
    'SELECT * FROM vote_round WHERE id = ? AND ended_at IS NULL',
    roundId,
  );
  if (!round) return false;
  const random = env.random ?? secureRandomInt;
  const weekendId = round.weekend_id;
  const candidates = candidatesOf(env.db, round.id);
  // The votes of one person are her ballot.
  const ballots = [
    ...Map.groupBy(
      allRows<VoteRow>(
        env.db,
        'SELECT person_id, destination_id, value, veto FROM vote WHERE round_id = ?',
        round.id,
      ),
      (vote) => vote.person_id,
    ).values(),
  ];
  // Ended first: the next round may start in the same moment (F4.7), only one runs at a time.
  run(
    env.db,
    'UPDATE vote_round SET ended_at = ?, ended_by = ? WHERE id = ?',
    env.now.toISOString(),
    by,
    round.id,
  );
  const setEntry = (destination: string, column: string, value: number) =>
    run(
      env.db,
      `UPDATE round_entry SET ${column} = ? WHERE round_id = ? AND destination_id = ?`,
      value,
      round.id,
      destination,
    );
  const markLot = (lot: { among: string[]; drawn: string[] } | null) => {
    for (const id of lot?.among ?? []) setEntry(id, 'lot', 1);
    for (const id of lot?.drawn ?? []) setEntry(id, 'drawn', 1);
  };

  switch (round.kind) {
    case 'preliminary': {
      const counts = countYes(
        candidates,
        ballots.map((votes): YesNoBallot =>
          Object.fromEntries(votes.map((v) => [v.destination_id, v.value === 1])),
        ),
      );
      for (const count of counts) setEntry(count.id, 'yes', count.yes);
      const outcome = preliminaryOutcome(counts);
      if (outcome.kind === 'tiebreak') {
        beginRound(env, weekendId, 'tiebreak', outcome.tied, {
          picks: outcome.picks,
          seeded: outcome.seeded,
        });
      } else if (outcome.finalists.length === 1) {
        const [only] = outcome.finalists;
        decide(env, weekendId, only!, cityOf(env.db, only!), 'single');
      } else if (outcome.finalists.length > 1) {
        beginRound(env, weekendId, 'final', outcome.finalists);
      }
      break;
    }
    case 'tiebreak': {
      const result = tiebreakOutcome(
        {
          seeded: JSON.parse(round.seeded) as string[],
          tied: candidates,
          picks: round.picks ?? 1,
        },
        ballots.map((votes) => votes.map((v) => v.destination_id)),
        random,
      );
      for (const count of result.votes) setEntry(count.id, 'votes', count.votes);
      markLot(result.lot);
      // A renewed tie may take more than seeded and picks along, up to eight (B5).
      beginRound(env, weekendId, 'final', result.finalists);
      break;
    }
    case 'final': {
      const tallies = tallyFinal(
        candidates,
        ballots.map((votes): FinalBallot => ({
          ranking: votes.toSorted((a, b) => a.value - b.value).map((v) => v.destination_id),
          veto: votes.find((v) => v.veto === 1)?.destination_id,
        })),
      );
      const outcome = finalOutcome(tallies);
      for (const tally of tallies) {
        setEntry(tally.id, 'points', tally.points);
        setEntry(tally.id, 'vetoes', tally.vetoes);
      }
      for (const id of outcome.eliminated) setEntry(id, 'vetoed_out', 1);
      if (outcome.kind === 'winner') {
        decide(env, weekendId, outcome.winner, cityOf(env.db, outcome.winner), 'round');
      } else {
        beginRound(env, weekendId, 'runoff', outcome.tied, { picks: 1 });
      }
      break;
    }
    case 'runoff': {
      const result = runoffOutcome(
        candidates,
        ballots.flatMap((votes) => votes.map((v) => v.destination_id)),
        random,
      );
      for (const count of result.votes) setEntry(count.id, 'votes', count.votes);
      markLot(result.lot);
      decide(
        env,
        weekendId,
        result.winner,
        cityOf(env.db, result.winner),
        startedByFinal(env.db, round) ? 'round' : 'switch',
      );
      break;
    }
  }
  // Only the results stay, the single votes go (D2); secure_delete overwrites them.
  run(env.db, 'DELETE FROM vote WHERE round_id = ?', round.id);
  bumpVersion(env.db, weekendId);
  return true;
}

/**
 * Whether a runoff comes from a tie in the final (F4.18) and not from moving up (F4.19): only a
 * final whose first group holds several destinations starts a runoff in the moment it ends, so
 * such a final is the round right before. A runoff after moving up follows a final with a winner
 * or another runoff.
 */
function startedByFinal(db: Database, runoff: RoundRow): boolean {
  const rounds = allRows<{ id: string; kind: RoundKind }>(
    db,
    'SELECT id, kind FROM vote_round WHERE weekend_id = ? ORDER BY started_at, rowid',
    runoff.weekend_id,
  );
  const before = rounds[rounds.findIndex((r) => r.id === runoff.id) - 1];
  if (before?.kind !== 'final') return false;
  const entries = allRows<{ destination_id: string; points: number | null; vetoes: number | null }>(
    db,
    'SELECT destination_id, points, vetoes FROM round_entry WHERE round_id = ?',
    before.id,
  );
  // A canceled final has no result and starts no runoff (F4.22).
  if (entries.some((e) => e.points === null)) return false;
  const { groups } = finalStanding(
    entries.map((e) => ({ id: e.destination_id, points: e.points!, vetoes: e.vetoes ?? 0 })),
  );
  return (groups[0]?.length ?? 0) > 1;
}

/**
 * Fewer than two voters remain in a running round (F4.22, D1): it ends without a result, its votes
 * go (D2, F4.8), and the stand is as without a yes (F4.21). The column `ended_by` has no value of
 * its own for this (migration 0005); a round ended without any result per destination counts as
 * canceled (`roundOf` in view.ts). The caller empties the log of SQLite after its transaction or
 * leaves it to the job of every minute.
 */
function cancelRound(env: RoundEnv, round: RoundRow): void {
  run(
    env.db,
    'UPDATE vote_round SET ended_at = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL',
    env.now.toISOString(),
    'complete',
    round.id,
  );
  run(env.db, 'DELETE FROM vote WHERE round_id = ?', round.id);
  bumpVersion(env.db, round.weekend_id);
}

const tooFewVoters = (db: Database, round: RoundRow) => votersOf(db, round.id).length < MIN_BALLOTS;

/**
 * Writes the deleted votes back into the database file, so the log of SQLite keeps none (D2).
 * Returns false if the checkpoint was busy; the job of every minute tries again.
 */
function checkpoint(db: Database): boolean {
  return getRow<{ busy: number }>(db, 'PRAGMA wal_checkpoint(TRUNCATE)')?.busy === 0;
}

function runningRound(ctx: DestinationContext, weekendId: string, roundId: string): RoundRow {
  const round = getRow<RoundRow>(
    ctx.db,
    'SELECT * FROM vote_round WHERE id = ? AND weekend_id = ?',
    roundId,
    weekendId,
  );
  if (!round) throw notFound('Round');
  if (round.ended_at) throw conflict('The round has ended');
  return round;
}

function checkIn(candidates: ReadonlySet<string>, ids: readonly string[]) {
  for (const id of ids) {
    if (!candidates.has(id)) throw invalid(`${id} is not part of this round`);
  }
  if (new Set(ids).size !== ids.length) throw invalid('A destination appears twice');
}

/**
 * Saves the own ballot (F4.3, F4.5, F4.17, F4.18) and changes it until the round ends (F4.8).
 * Preliminary answers add to the earlier ones; ranking and picks replace them. The last missing
 * ballot ends the round (F4.14).
 */
export function castBallot(
  ctx: DestinationContext,
  weekendId: string,
  roundId: string,
  ballot: Ballot,
): DestinationFinding {
  authorize(ctx, weekendId, 'round.vote');
  settleIfDue(ctx, roundId);
  const person = ctx.actor.personId;
  let ended = false;
  transaction(ctx.db, () => {
    const round = runningRound(ctx, weekendId, roundId);
    if (
      !getRow(
        ctx.db,
        'SELECT 1 FROM round_voter WHERE round_id = ? AND person_id = ?',
        round.id,
        person,
      )
    ) {
      throw forbidden();
    }
    const candidates = candidatesOf(ctx.db, round.id);
    const known = new Set(candidates);
    const insert = (destination: string, value: number, veto = 0) =>
      run(
        ctx.db,
        `INSERT INTO vote (round_id, person_id, destination_id, value, veto) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (round_id, person_id, destination_id)
         DO UPDATE SET value = excluded.value, veto = excluded.veto`,
        round.id,
        person,
        destination,
        value,
        veto,
      );
    const replace = () =>
      run(ctx.db, 'DELETE FROM vote WHERE round_id = ? AND person_id = ?', round.id, person);

    if (round.kind === 'preliminary') {
      const answers = Object.entries(ballot.answers ?? {});
      if (!answers.length) throw invalid('A preliminary round takes answers');
      checkIn(
        known,
        answers.map(([id]) => id),
      );
      for (const [id, yes] of answers) insert(id, flag(yes));
    } else if (round.kind === 'final') {
      const ranking = ballot.ranking ?? [];
      checkIn(known, ranking);
      if (ranking.length !== candidates.length)
        throw invalid('Rank every destination of the final');
      const veto = ballot.veto ?? null;
      if (veto !== null) checkIn(known, [veto]);
      replace();
      ranking.forEach((id, i) => insert(id, i + 1, flag(id === veto)));
    } else {
      const picks = ballot.picks ?? [];
      checkIn(known, picks);
      if (picks.length !== round.picks) throw invalid(`Pick ${round.picks} destinations`);
      replace();
      for (const id of picks) insert(id, 1);
    }
    ended = endIfComplete(ctx, round);
    if (!ended) bumpVersion(ctx.db, weekendId);
  });
  if (ended) checkpoint(ctx.db);
  return findingOf(ctx, weekendId);
}

/** Moves the deadline to 20:00 on a later day (F4.7). */
export function extendRound(
  ctx: DestinationContext,
  weekendId: string,
  roundId: string,
  day: string,
): DestinationFinding {
  authorize(ctx, weekendId, 'round.manage');
  settleIfDue(ctx, roundId);
  transaction(ctx.db, () => {
    const round = runningRound(ctx, weekendId, roundId);
    const deadline = deadlineOn(day, ctx.timeZone).toISOString();
    if (deadline <= round.deadline) throw invalid('The new deadline must be later');
    run(ctx.db, 'UPDATE vote_round SET deadline = ? WHERE id = ?', deadline, round.id);
    bumpVersion(ctx.db, weekendId);
  });
  return findingOf(ctx, weekendId);
}

/** Ends a round at once if two have voted (F4.22); missing votes count as abstention (F4.20). */
export function endRoundEarly(
  ctx: DestinationContext,
  weekendId: string,
  roundId: string,
): DestinationFinding {
  authorize(ctx, weekendId, 'round.manage');
  transaction(ctx.db, () => {
    const round = runningRound(ctx, weekendId, roundId);
    if (ballotCount(ctx.db, round) < MIN_BALLOTS) {
      throw conflict('A round ends only with at least two ballots');
    }
    endRound(ctx, roundId, 'organizer');
  });
  checkpoint(ctx.db);
  return findingOf(ctx, weekendId);
}

/**
 * A round whose deadline has passed (F4.14): ends with two ballots or more; with one the deadline
 * moves on by a day (F4.22), without any by the default length (F4.15), as often as needed to lie
 * ahead. With fewer than two voters left it is canceled (F4.22). Returns true if the round ended.
 */
function settle(env: RoundEnv, roundId: string): boolean {
  const now = env.now.toISOString();
  return transaction(env.db, () => {
    const round = getRow<RoundRow>(
      env.db,
      'SELECT * FROM vote_round WHERE id = ? AND ended_at IS NULL AND deadline <= ?',
      roundId,
      now,
    );
    if (!round) return false;
    if (tooFewVoters(env.db, round)) {
      cancelRound(env, round);
      return true;
    }
    const ballots = ballotCount(env.db, round);
    if (ballots >= MIN_BALLOTS) return endRound(env, round.id, 'deadline');
    const step = ballots === 0 ? ROUND_DAYS[round.kind] : 1;
    let day = dayIn(new Date(round.deadline), env.timeZone);
    let deadline = round.deadline;
    while (deadline <= now) {
      day = addDays(day, step);
      deadline = deadlineOn(day, env.timeZone).toISOString();
    }
    run(env.db, 'UPDATE vote_round SET deadline = ? WHERE id = ?', deadline, round.id);
    bumpVersion(env.db, round.weekend_id);
    return false;
  });
}

/** A request after the deadline first does what the job would do (docs/03-arch.md). */
function settleIfDue(env: RoundEnv, roundId: string): void {
  if (settle(env, roundId)) checkpoint(env.db);
}

/**
 * Job of every minute: settles each round whose deadline has passed, then empties the log of
 * SQLite, also after an abort or a busy checkpoint (D2). Returns false if the checkpoint was busy.
 */
export function endExpiredRounds(env: RoundEnv): boolean {
  const due = allRows<{ id: string }>(
    env.db,
    'SELECT id FROM vote_round WHERE ended_at IS NULL AND deadline <= ? ORDER BY deadline',
    env.now.toISOString(),
  );
  for (const { id } of due) settle(env, id);
  return checkpoint(env.db);
}

/**
 * A participation or a confirmation changed (D1): who no longer votes loses the ballot of the
 * running round, who newly confirmed votes; then the round ends if everybody left has voted, and
 * with fewer than two voters left it is canceled (F4.22).
 */
export function followVoters(ctx: Context, weekendId: string): void {
  const round = openRound(ctx.db, weekendId);
  if (!round) return;
  const now = new Set(eligible(ctx, weekendId));
  const before = new Set(votersOf(ctx.db, round.id));
  const gone = [...before].filter((person) => !now.has(person));
  const added = [...now].filter((person) => !before.has(person));
  for (const person of gone) {
    run(ctx.db, 'DELETE FROM vote WHERE round_id = ? AND person_id = ?', round.id, person);
    run(ctx.db, 'DELETE FROM round_voter WHERE round_id = ? AND person_id = ?', round.id, person);
  }
  for (const person of added) {
    run(ctx.db, 'INSERT INTO round_voter (round_id, person_id) VALUES (?, ?)', round.id, person);
  }
  if (!gone.length && !added.length) return;
  if (tooFewVoters(ctx.db, round)) return cancelRound(ctx, round);
  if (!endIfComplete(ctx, round)) bumpVersion(ctx.db, weekendId);
}

/**
 * An organizer enters the destination: after a preliminary round without yes (F4.21) or at any
 * time when it is found outside the app (F2.4).
 */
export function enterDestination(
  ctx: DestinationContext,
  weekendId: string,
  input: { destinationId?: string | undefined; text?: string | undefined },
): DestinationFinding {
  authorize(ctx, weekendId, 'round.manage');
  transaction(ctx.db, () => {
    // The end of a running round would replace the entered destination.
    if (openRound(ctx.db, weekendId)) throw conflict('A round is running; end it first');
    if (!foundOutside(ctx.db, weekendId) && stageNow(ctx.db, weekendId) !== 'noYes') {
      throw conflict('Only after a preliminary round without yes or when found outside');
    }
    if (input.destinationId) {
      const row = getRow<{ city: string }>(
        ctx.db,
        "SELECT city FROM destination WHERE id = ? AND weekend_id = ? AND status = 'taken' AND unavailable_reason IS NULL",
        input.destinationId,
        weekendId,
      );
      if (!row) throw notFound('Destination');
      decide(ctx, weekendId, input.destinationId, row.city, 'organizer');
    } else {
      decide(ctx, weekendId, null, input.text!, 'organizer');
    }
    bumpVersion(ctx.db, weekendId);
  });
  return findingOf(ctx, weekendId);
}

/**
 * The chosen destination cannot be booked (F4.19): it keeps the reason, the next placed of the
 * final moves up as in B4; several still tied start a runoff, meanwhile the weekend has no
 * destination. Without anybody to move up the decision is lifted and the stand is as without a
 * yes (F4.21).
 */
export function switchDestination(
  ctx: DestinationContext,
  weekendId: string,
  reason: string,
): DestinationFinding {
  authorize(ctx, weekendId, 'round.manage');
  transaction(ctx.db, () => {
    if (openRound(ctx.db, weekendId)) throw conflict('A round is running');
    const decision = decisionOf(ctx.db, weekendId);
    const next = nextUpOf(ctx.db, weekendId, decision);
    if (!decision?.destinationId || decision.how === 'organizer') {
      throw conflict('Only a destination found by a round can be given up');
    }
    run(
      ctx.db,
      'UPDATE destination SET unavailable_reason = ? WHERE id = ?',
      reason,
      decision.destinationId,
    );
    if (!next.length) {
      run(ctx.db, 'DELETE FROM destination_decision WHERE weekend_id = ?', weekendId);
      run(ctx.db, 'UPDATE weekend SET destination = NULL WHERE id = ?', weekendId);
    } else if (next.length === 1) {
      decide(ctx, weekendId, next[0]!, cityOf(ctx.db, next[0]!), 'switch');
    } else {
      if (eligible(ctx, weekendId).length < MIN_BALLOTS) {
        throw conflict(DESTINATION_REFUSALS.needTwo);
      }
      run(ctx.db, 'DELETE FROM destination_decision WHERE weekend_id = ?', weekendId);
      run(ctx.db, 'UPDATE weekend SET destination = NULL WHERE id = ?', weekendId);
      beginRound(ctx, weekendId, 'runoff', next, { picks: 1 });
    }
    bumpVersion(ctx.db, weekendId);
  });
  return findingOf(ctx, weekendId);
}
