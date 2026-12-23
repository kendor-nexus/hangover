// Destination voting rules B1 to B6 (docs/02-spec.md, Calculation rules, Destination finding).

/** Destinations in the final without a tiebreak (B1, B5). */
const FINALISTS = 5;
/** B1, B5: at most this many destinations reach the final. */
export const MAX_FINALISTS = 8;
/** Vetoes that drop a destination out (B3). */
const VETO_LIMIT = 2;

/**
 * Draws a whole number in `[0, max)`. `randomInt` from `node:crypto` has the same contract, so the
 * server may pass it; tests pass a fixed sequence.
 */
export type RandomInt = (max: number) => number;

const UINT32_RANGE = 2 ** 32;

/** Default random source for a lot (B5, B6): Web Crypto, available in Node and in the browser. */
export const secureRandomInt: RandomInt = (max) => {
  if (!Number.isInteger(max) || max < 1 || max > UINT32_RANGE) {
    throw new RangeError(`random bound must be a whole number from 1 to 2^32, got ${max}`);
  }
  // Values at or above the largest multiple of max would favour the low results.
  const limit = UINT32_RANGE - (UINT32_RANGE % max);
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    const value = buffer[0] ?? limit;
    if (value < limit) return value % max;
  }
};

/** Yes votes of one destination in the preliminary round. */
export interface YesCount {
  id: string;
  yes: number;
}

/** Preliminary round ballot of one person: destination id to yes or no; a missing id abstains. */
export type YesNoBallot = Readonly<Record<string, boolean>>;

/** Counts the yes votes per destination, in the order of `destinations` (B1, F4.20). */
export function countYes(
  destinations: readonly string[],
  ballots: readonly YesNoBallot[],
): YesCount[] {
  checkUnique(destinations);
  const yes = new Map(destinations.map((id) => [id, 0]));
  for (const ballot of ballots) {
    for (const [id, answer] of Object.entries(ballot)) {
      const count = yes.get(id);
      if (count === undefined) throw new RangeError(`unknown destination ${id}`);
      if (answer) yes.set(id, count + 1);
    }
  }
  return destinations.map((id) => ({ id, yes: yes.get(id) ?? 0 }));
}

/** Outcome of the preliminary round: the finalists, or a tiebreak among the tied (B1, B5). */
export type PreliminaryOutcome =
  | { kind: 'final'; finalists: string[] }
  | { kind: 'tiebreak'; seeded: string[]; tied: string[]; picks: number };

/**
 * B1: the five destinations with the most yes votes reach the final, a tie on fifth place takes
 * all tied along as long as there are at most eight; a destination without yes never does. More
 * than eight start the tiebreak of B5. Order: most yes first, ties in the order of `counts`.
 */
export function preliminaryOutcome(counts: readonly YesCount[]): PreliminaryOutcome {
  checkUnique(counts.map((count) => count.id));
  for (const count of counts) checkCount(count.yes, `yes votes of ${count.id}`);
  const ranked = counts.filter((count) => count.yes > 0).toSorted((a, b) => b.yes - a.yes);
  const fifth = ranked[FINALISTS - 1];
  if (fifth === undefined) return { kind: 'final', finalists: ranked.map((count) => count.id) };
  const qualified = ranked.filter((count) => count.yes >= fifth.yes);
  if (qualified.length <= MAX_FINALISTS) {
    return { kind: 'final', finalists: qualified.map((count) => count.id) };
  }
  const seeded = qualified.filter((count) => count.yes > fifth.yes).map((count) => count.id);
  const tied = qualified.filter((count) => count.yes === fifth.yes).map((count) => count.id);
  return { kind: 'tiebreak', seeded, tied, picks: FINALISTS - seeded.length };
}

/** Final ballot of one person: ranking from first place on, at most one veto (F4.5). */
export interface FinalBallot {
  ranking: readonly string[];
  veto?: string | undefined;
}

/** Result of one finalist: points (B2) and vetoes (B3). */
export interface FinalTally {
  id: string;
  points: number;
  vetoes: number;
}

/**
 * B2: with n finalists place 1 gives n-1 points, each further place one less, the last place none;
 * the points of a destination are the sum over all ballots. Also counts the vetoes (B3). Order of
 * `finalists`.
 */
export function tallyFinal(
  finalists: readonly string[],
  ballots: readonly FinalBallot[],
): FinalTally[] {
  checkUnique(finalists);
  const tallies = new Map(finalists.map((id) => [id, { id, points: 0, vetoes: 0 }]));
  for (const ballot of ballots) {
    checkUnique(ballot.ranking);
    ballot.ranking.forEach((id, index) => {
      const tally = tallies.get(id);
      if (tally === undefined) throw new RangeError(`unknown finalist ${id}`);
      tally.points += finalists.length - 1 - index;
    });
    if (ballot.veto !== undefined) {
      const tally = tallies.get(ballot.veto);
      if (tally === undefined) throw new RangeError(`unknown finalist ${ballot.veto}`);
      tally.vetoes += 1;
    }
  }
  return [...tallies.values()];
}

/** B3: destinations with two or more vetoes drop out, unless that would drop all of them. */
export function vetoedOut(tallies: readonly Pick<FinalTally, 'id' | 'vetoes'>[]): string[] {
  const out = tallies.filter((tally) => tally.vetoes >= VETO_LIMIT).map((tally) => tally.id);
  return out.length === tallies.length ? [] : out;
}

/** Outcome of the final: a winner, or a tie that starts the runoff of B6 (F4.18). */
export type FinalOutcome =
  | { kind: 'winner'; winner: string; eliminated: string[] }
  | { kind: 'tie'; tied: string[]; eliminated: string[] };

/** Standing of the final after B3 and B4, shared by winner, moving up (F4.19) and result table. */
export interface FinalStanding {
  /** Remaining destinations in groups of equal standing, best first. Within a group the order of `tallies`. */
  groups: string[][];
  /** Dropped out by two or more vetoes (B3), in the order of `tallies`. */
  eliminated: string[];
  /** False when B3 was lifted because all would drop out; then vetoes do not break a tie on points. */
  vetoesCount: boolean;
}

/**
 * B3, B4, F4.19: drops the vetoed out destinations and ranks the remaining ones by points
 * descending; on equal points fewer vetoes rank first, but only when the vetoes count (B3).
 */
export function finalStanding(tallies: readonly FinalTally[]): FinalStanding {
  checkUnique(tallies.map((tally) => tally.id));
  const eliminated = vetoedOut(tallies);
  const vetoesCount = !(tallies.length > 0 && tallies.every((tally) => tally.vetoes >= VETO_LIMIT));
  const vetoes = (tally: FinalTally): number => (vetoesCount ? tally.vetoes : 0);
  const ranked = tallies
    .filter((tally) => !eliminated.includes(tally.id))
    .toSorted((a, b) => b.points - a.points || vetoes(a) - vetoes(b));
  const groups: string[][] = [];
  let previous: FinalTally | undefined;
  for (const tally of ranked) {
    const group = groups.at(-1);
    const same =
      previous !== undefined &&
      previous.points === tally.points &&
      vetoes(previous) === vetoes(tally);
    if (same && group !== undefined) group.push(tally.id);
    else groups.push([tally.id]);
    previous = tally;
  }
  return { groups, eliminated, vetoesCount };
}

/**
 * B4: the first group of the standing wins if it holds one destination; otherwise the tied ones
 * go to the runoff of B6 (F4.18).
 */
export function finalOutcome(tallies: readonly FinalTally[]): FinalOutcome {
  if (tallies.length === 0) throw new RangeError('a final needs at least one destination');
  const { groups, eliminated } = finalStanding(tallies);
  const top = groups[0] ?? [];
  const [winner] = top;
  if (top.length === 1 && winner !== undefined) return { kind: 'winner', winner, eliminated };
  return { kind: 'tie', tied: top, eliminated };
}

/** A lot that decided a tiebreak or runoff, kept in the result of the round (B5, B6). */
export interface Lot {
  among: string[];
  drawn: string[];
}

/** Votes of one destination in a tiebreak or runoff. */
export interface VoteCount {
  id: string;
  votes: number;
}

/** Result of the tiebreak after the preliminary round (B5). */
export interface TiebreakResult {
  finalists: string[];
  votes: VoteCount[];
  lot: Lot | null;
}

/**
 * B5: each person picks among the tied as many destinations as are missing up to five; the ones
 * with the most votes join the seeded ones. A renewed tie on the last place takes all tied along
 * as long as the finalists stay within `limit`; otherwise a lot fills up to five. Finalists: seeded
 * first, then the picked ones by votes; ties and drawn ones in the order of `tied`.
 */
export function tiebreakOutcome(
  tiebreak: { seeded: readonly string[]; tied: readonly string[]; picks: number },
  ballots: readonly (readonly string[])[],
  random: RandomInt = secureRandomInt,
  limit: number = MAX_FINALISTS,
): TiebreakResult {
  const { chosen, votes, lot } = pickByVotes(
    tiebreak.tied,
    ballots,
    tiebreak.picks,
    random,
    limit - tiebreak.seeded.length,
  );
  return { finalists: [...tiebreak.seeded, ...chosen], votes, lot };
}

/** Result of the runoff of the final (B6). */
export interface RunoffResult {
  winner: string;
  votes: VoteCount[];
  lot: Lot | null;
}

/**
 * B6: each person picks one of the tied destinations; the one with the most votes wins, a renewed
 * tie is decided by lot.
 */
export function runoffOutcome(
  tied: readonly string[],
  ballots: readonly string[],
  random: RandomInt = secureRandomInt,
): RunoffResult {
  const picked = pickByVotes(
    tied,
    ballots.map((id) => [id]),
    1,
    random,
  );
  const [winner] = picked.chosen;
  if (winner === undefined) throw new Error('runoff without winner');
  return { winner, votes: picked.votes, lot: picked.lot };
}

/**
 * Picks `seats` candidates by votes. The candidates tied on the last seat all come along if the
 * chosen ones stay within `room` (B5); otherwise they go to a lot for the seats left (B5, B6).
 * Each ballot names at most `seats` different candidates.
 */
function pickByVotes(
  candidates: readonly string[],
  ballots: readonly (readonly string[])[],
  seats: number,
  random: RandomInt,
  room: number = seats,
): { chosen: string[]; votes: VoteCount[]; lot: Lot | null } {
  checkUnique(candidates);
  if (!Number.isInteger(seats) || seats < 1 || seats >= candidates.length) {
    throw new RangeError(`cannot pick ${seats} of ${candidates.length} destinations`);
  }
  const tally = new Map(candidates.map((id) => [id, 0]));
  for (const ballot of ballots) {
    if (ballot.length > seats) throw new RangeError(`a ballot names more than ${seats}`);
    checkUnique(ballot);
    for (const id of ballot) {
      const count = tally.get(id);
      if (count === undefined) throw new RangeError(`${id} is not part of this vote`);
      tally.set(id, count + 1);
    }
  }
  const votes = candidates.map((id) => ({ id, votes: tally.get(id) ?? 0 }));
  const ranked = votes.toSorted((a, b) => b.votes - a.votes);
  const cutoff = ranked[seats - 1]?.votes ?? 0;
  const clear = ranked.filter((count) => count.votes > cutoff).map((count) => count.id);
  const atCutoff = votes.filter((count) => count.votes === cutoff).map((count) => count.id);
  const open = seats - clear.length;
  if (atCutoff.length === open || clear.length + atCutoff.length <= room) {
    return { chosen: [...clear, ...atCutoff], votes, lot: null };
  }
  const pool = [...atCutoff];
  const drawn = new Set<string>();
  for (let seat = 0; seat < open; seat++) {
    const [id] = pool.splice(draw(random, pool.length), 1);
    if (id !== undefined) drawn.add(id);
  }
  const winners = atCutoff.filter((id) => drawn.has(id));
  return { chosen: [...clear, ...winners], votes, lot: { among: atCutoff, drawn: winners } };
}

function draw(random: RandomInt, max: number): number {
  const value = random(max);
  if (!Number.isInteger(value) || value < 0 || value >= max) {
    throw new RangeError(`random source returned ${value} for the bound ${max}`);
  }
  return value;
}

function checkUnique(ids: readonly string[]): void {
  if (new Set(ids).size !== ids.length) throw new RangeError(`repeated destination in ${ids}`);
}

function checkCount(value: number, what: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${what} must be a whole number from 0, got ${value}`);
  }
}
