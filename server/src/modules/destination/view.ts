import {
  can,
  finalStanding,
  type Ballot,
  type Decision,
  type Destination,
  type DestinationFinding,
  type DestinationImage,
  type DestinationInput,
  type DestinationStage,
  type RandomInt,
  type Round,
  type RoundKind,
} from '@hangover/shared';
import type { Context, ModuleProgress } from '../../core/context.ts';
import { authorize } from '../../core/weekends.ts';
import { allRows, getRow, type Database } from '../../db/database.ts';

/** Store context of the module; tests fix the lot with `random` (B5, B6). */
export type DestinationContext = Context & { random?: RandomInt };

export type DestinationRow = {
  id: string;
  weekend_id: string;
  status: 'preview' | 'taken';
  position: number;
  city: string;
  country: string;
  character: string;
  summary: string;
  profile: string;
  images_pending: number;
  unavailable_reason: string | null;
};

type ImageRow = {
  id: string;
  destination_id: string;
  source: DestinationImage['source'];
  title: string;
  author: string;
  license: string;
  source_url: string | null;
  chosen: number;
};

export type RoundRow = {
  id: string;
  weekend_id: string;
  kind: RoundKind;
  started_at: string;
  deadline: string;
  ended_at: string | null;
  ended_by: Exclude<Round['endedBy'], 'canceled'>;
  picks: number | null;
  seeded: string;
};

type EntryRow = {
  destination_id: string;
  yes: number | null;
  points: number | null;
  vetoes: number | null;
  votes: number | null;
  lot: number;
  drawn: number;
  vetoed_out: number;
};

/** Profile columns beside city, country, character and summary, kept as JSON. */
export type Profile = Omit<DestinationInput, 'city' | 'country' | 'character' | 'summary'>;

export function profileOf(input: DestinationInput): Profile {
  return {
    flight: input.flight,
    costs: input.costs,
    nightlife: input.nightlife,
    foodAndDrink: input.foodAndDrink,
    dayTrips: input.dayTrips,
    weather: input.weather,
    events: input.events,
    notes: input.notes,
  };
}

/** Destinations of a weekend in one state, in the order of the shortlist, with their pictures. */
function destinationsOf(
  db: Database,
  weekendId: string,
  status: DestinationRow['status'],
): Destination[] {
  const rows = allRows<DestinationRow>(
    db,
    'SELECT * FROM destination WHERE weekend_id = ? AND status = ? ORDER BY position, id',
    weekendId,
    status,
  );
  const images = Map.groupBy(
    allRows<ImageRow>(
      db,
      `SELECT i.* FROM destination_image i JOIN destination d ON d.id = i.destination_id
       WHERE d.weekend_id = ? AND d.status = ? ORDER BY i.position, i.id`,
      weekendId,
      status,
    ),
    (image) => image.destination_id,
  );
  return rows.map((row) => ({
    id: row.id,
    position: row.position,
    status: row.status,
    city: row.city,
    country: row.country,
    character: row.character,
    summary: row.summary,
    ...(JSON.parse(row.profile) as Profile),
    images: (images.get(row.id) ?? []).map((image): DestinationImage => ({
      id: image.id,
      source: image.source,
      title: image.title,
      author: image.author,
      license: image.license,
      sourceUrl: image.source_url,
      chosen: image.chosen === 1,
    })),
    imagesPending: row.images_pending === 1,
    unavailableReason: row.unavailable_reason,
  }));
}

function roundRows(db: Database, weekendId: string): RoundRow[] {
  return allRows<RoundRow>(
    db,
    'SELECT * FROM vote_round WHERE weekend_id = ? ORDER BY started_at, rowid',
    weekendId,
  );
}

export function openRound(db: Database, weekendId: string): RoundRow | undefined {
  return getRow<RoundRow>(
    db,
    'SELECT * FROM vote_round WHERE weekend_id = ? AND ended_at IS NULL',
    weekendId,
  );
}

/** Candidates of a round in their order. */
export function candidatesOf(db: Database, roundId: string): string[] {
  return allRows<{ destination_id: string }>(
    db,
    'SELECT destination_id FROM round_entry WHERE round_id = ? ORDER BY position',
    roundId,
  ).map((row) => row.destination_id);
}

export function votersOf(db: Database, roundId: string): string[] {
  return allRows<{ person_id: string }>(
    db,
    'SELECT person_id FROM round_voter WHERE round_id = ? ORDER BY person_id',
    roundId,
  ).map((row) => row.person_id);
}

/**
 * Voters who have not voted yet (F4.16): in the preliminary round until every destination has
 * an answer, otherwise until a ranking or a pick is saved.
 */
export function missingVoters(db: Database, round: RoundRow): string[] {
  const candidates = candidatesOf(db, round.id).length;
  const counts = new Map(
    allRows<{ person_id: string; n: number }>(
      db,
      'SELECT person_id, COUNT(*) AS n FROM vote WHERE round_id = ? GROUP BY person_id',
      round.id,
    ).map((row) => [row.person_id, row.n]),
  );
  return votersOf(db, round.id).filter((person) => {
    const n = counts.get(person) ?? 0;
    return round.kind === 'preliminary' ? n < candidates : n === 0;
  });
}

/** Number of voters who have voted (F4.16); a result needs two of them (F4.22). */
export function ballotCount(db: Database, round: RoundRow): number {
  return votersOf(db, round.id).length - missingVoters(db, round).length;
}

function roundOf(db: Database, row: RoundRow): Round {
  const entries = allRows<EntryRow>(
    db,
    'SELECT * FROM round_entry WHERE round_id = ? ORDER BY position',
    row.id,
  );
  return {
    id: row.id,
    kind: row.kind,
    startedAt: row.started_at,
    deadline: row.deadline,
    endedAt: row.ended_at,
    // Every round that ends with a result writes one per destination; without any it was canceled.
    endedBy:
      row.ended_at && entries.every((e) => e.yes === null && e.points === null && e.votes === null)
        ? 'canceled'
        : row.ended_by,
    picks: row.picks,
    seeded: JSON.parse(row.seeded) as string[],
    entries: entries.map((e) => ({
      destinationId: e.destination_id,
      yes: e.yes,
      points: e.points,
      vetoes: e.vetoes,
      votes: e.votes,
      lot: e.lot === 1,
      drawn: e.drawn === 1,
      vetoedOut: e.vetoed_out === 1,
    })),
    voters: votersOf(db, row.id),
    missing: row.ended_at ? [] : missingVoters(db, row),
  };
}

/** The ballot of one person in a running round; nobody else's ever leaves the server (F4.8). */
function ballotOf(db: Database, round: RoundRow, personId: string): Ballot | null {
  const rows = allRows<{ destination_id: string; value: number; veto: number }>(
    db,
    `SELECT v.destination_id, v.value, v.veto FROM vote v
     JOIN round_entry e ON e.round_id = v.round_id AND e.destination_id = v.destination_id
     WHERE v.round_id = ? AND v.person_id = ? ORDER BY e.position`,
    round.id,
    personId,
  );
  if (!rows.length) return null;
  switch (round.kind) {
    case 'preliminary':
      return { answers: Object.fromEntries(rows.map((r) => [r.destination_id, r.value === 1])) };
    case 'final':
      return {
        ranking: rows.toSorted((a, b) => a.value - b.value).map((r) => r.destination_id),
        veto: rows.find((r) => r.veto === 1)?.destination_id ?? null,
      };
    default:
      return { picks: rows.map((r) => r.destination_id) };
  }
}

export function decisionOf(db: Database, weekendId: string): Decision | null {
  const row = getRow<{
    destination_id: string | null;
    how: Decision['how'];
    decided_at: string;
    destination: string | null;
  }>(
    db,
    `SELECT d.destination_id, d.how, d.decided_at, w.destination FROM destination_decision d
     JOIN weekend w ON w.id = d.weekend_id WHERE d.weekend_id = ?`,
    weekendId,
  );
  if (row) {
    return {
      destinationId: row.destination_id,
      text: row.destination ?? '',
      how: row.how,
      decidedAt: row.decided_at,
    };
  }
  return null;
}

/** The final whose points decide who moves up (F4.19). */
function lastFinal(db: Database, weekendId: string): RoundRow | undefined {
  return getRow<RoundRow>(
    db,
    `SELECT * FROM vote_round WHERE weekend_id = ? AND kind = 'final' AND ended_at IS NOT NULL
     ORDER BY started_at DESC, rowid DESC LIMIT 1`,
    weekendId,
  );
}

/**
 * Destinations that move up if the chosen one cannot be booked (F4.19): the best placed of the
 * last final as in B4 (points, then vetoes if they count) that is neither vetoed out, nor not
 * bookable, nor the chosen one; several still tied go to a runoff.
 */
export function nextUpOf(db: Database, weekendId: string, decision: Decision | null): string[] {
  if (!decision?.destinationId || (decision.how !== 'round' && decision.how !== 'switch')) {
    return [];
  }
  const final = lastFinal(db, weekendId);
  if (!final) return [];
  const entries = allRows<{
    destination_id: string;
    points: number | null;
    vetoes: number | null;
    unavailable: number;
  }>(
    db,
    `SELECT e.destination_id, e.points, e.vetoes, d.unavailable_reason IS NOT NULL AS unavailable
     FROM round_entry e JOIN destination d ON d.id = e.destination_id
     WHERE e.round_id = ? ORDER BY e.position`,
    final.id,
  );
  // The standing takes the whole final: whether the vetoes count (B3) depends on all finalists.
  const standing = finalStanding(
    entries.map((e) => ({ id: e.destination_id, points: e.points ?? 0, vetoes: e.vetoes ?? 0 })),
  );
  const out = new Set([
    decision.destinationId,
    ...entries.filter((e) => e.unavailable === 1).map((e) => e.destination_id),
  ]);
  return (
    standing.groups.map((group) => group.filter((id) => !out.has(id))).find((g) => g.length) ?? []
  );
}

function stageOf(
  shortlist: number,
  rounds: readonly RoundRow[],
  decision: Decision | null,
): DestinationStage {
  if (decision) return 'decided';
  if (rounds.some((r) => !r.ended_at)) return 'round';
  if (!shortlist) return 'empty';
  // Rounds ended without a decision and without a next round: no destination had a yes (F4.21).
  return rounds.length ? 'noYes' : 'shortlist';
}

export function stageNow(db: Database, weekendId: string): DestinationStage {
  const taken = getRow<{ n: number }>(
    db,
    "SELECT COUNT(*) AS n FROM destination WHERE weekend_id = ? AND status = 'taken'",
    weekendId,
  )!.n;
  return stageOf(taken, roundRows(db, weekendId), decisionOf(db, weekendId));
}

/** Everything of the destination finding the asking person may see (F4.2, F4.8, F4.16). */
export function findingOf(ctx: Context, weekendId: string): DestinationFinding {
  const role = authorize(ctx, weekendId, 'weekend.read');
  const manager = can(ctx.actor, 'destination.manage', role, ctx.viaKey ?? false);
  const shortlist = destinationsOf(ctx.db, weekendId, 'taken');
  const preview = manager ? destinationsOf(ctx.db, weekendId, 'preview') : [];
  const rows = roundRows(ctx.db, weekendId);
  const open = rows.find((r) => !r.ended_at);
  const canVote = Boolean(open && votersOf(ctx.db, open.id).includes(ctx.actor.personId));
  const decision = decisionOf(ctx.db, weekendId);
  return {
    stage: stageOf(shortlist.length, rows, decision),
    shortlist,
    preview: preview.length ? preview : null,
    rounds: rows.map((row) => roundOf(ctx.db, row)),
    canVote,
    myBallot: open && canVote ? ballotOf(ctx.db, open, ctx.actor.personId) : null,
    decision,
    nextUp: nextUpOf(ctx.db, weekendId, decision),
  };
}

const organizersOf = (db: Database, weekendId: string) =>
  allRows<{ person_id: string }>(
    db,
    "SELECT person_id FROM participation WHERE weekend_id = ? AND role = 'organizer'",
    weekendId,
  ).map((row) => row.person_id);

/**
 * Report to the core (docs/03-arch.md, Components): a taken shortlist puts the weekend into the
 * destination step; missing are the voters of the running round, else the organizers who start it.
 */
export function progress(db: Database, weekendId: string): ModuleProgress {
  const stage = stageNow(db, weekendId);
  if (stage === 'empty') return {};
  const open = openRound(db, weekendId);
  const missing = open
    ? missingVoters(db, open)
    : stage === 'decided'
      ? []
      : organizersOf(db, weekendId);
  return { shortlistTaken: true, missing: { destination: missing } };
}
