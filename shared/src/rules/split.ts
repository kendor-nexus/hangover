// Shares of an expense: even split B8 and uneven split B11 (docs/02-spec.md, Calculation rules,
// Expenses). Amounts are whole rappen.

/**
 * B8: amount divided by the number of persons, rounded down to rappen; the remaining rappen go one
 * by one around the persons, starting at position `offset` (taken modulo `count`). The caller
 * changes `offset` from expense to expense so that nobody always carries the extra rappen.
 */
export function splitEvenly(amount: number, count: number, offset: number): number[] {
  checkWhole(amount, 'amount', 1);
  checkWhole(count, 'count', 1);
  if (!Number.isSafeInteger(offset)) throw new RangeError(`offset must be whole, got ${offset}`);
  return distributeEvenly(amount, count, offset);
}

/** Share of one person in an expense (Data catalog, Share). */
export interface Share {
  person: string;
  /** Rappen. */
  amount: number;
  /** Set by hand (B11); otherwise part of the even split of the rest. */
  manual: boolean;
  /** Order of the last change by hand, larger is later; 0 if never set by hand. */
  changed: number;
}

/** B8 as shares: all persons in the given order, none set by hand. */
export function evenShares(amount: number, persons: readonly string[], offset: number): Share[] {
  if (new Set(persons).size !== persons.length) throw new RangeError('a person appears twice');
  return splitEvenly(amount, persons.length, offset).map((share, i) => ({
    person: persons[i] ?? '',
    amount: share,
    manual: false,
    changed: 0,
  }));
}

/** B11: the share in rappen for a percentage of `total`, rounded half up; percent is an input aid. */
export function shareFromPercent(total: number, percent: number): number {
  checkWhole(total, 'total', 1);
  if (!Number.isFinite(percent) || percent < 0) {
    throw new RangeError(`percent must be a number from 0, got ${percent}`);
  }
  // Percent to two decimals, then exact: total × hundredths / 10'000, rounded half up.
  const hundredths = BigInt(Math.round(percent * 100));
  return Number((2n * BigInt(total) * hundredths + 10_000n) / 20_000n);
}

/**
 * B11: sets the share of `person` by hand and adjusts the others so that the shares still add up
 * to the expense (F7.10). Rules, in this order:
 * - The value is kept between 1 % of the expense and the expense less 1 % for each other person.
 * - Shares set by hand stay; the rest is split evenly (B8 with `offset`) among the persons
 *   without one. If all others have one, the one changed by hand the longest ago takes the rest.
 * - If that leaves one of them below 1 %, all others share the rest in proportion to their
 *   previous shares, each with at least 1 %.
 */
export function setShare(
  shares: readonly Share[],
  person: string,
  amount: number,
  offset: number,
): Share[] {
  const total = checkShares(shares);
  if (!Number.isSafeInteger(amount)) throw new RangeError(`share must be whole, got ${amount}`);
  const result = shares.map((share) => ({ ...share }));
  const target = result.find((share) => share.person === person);
  if (target === undefined) throw new RangeError(`${person} has no share in this expense`);
  target.manual = true;
  target.changed = Math.max(...shares.map((share) => share.changed)) + 1;
  const others = result.filter((share) => share !== target);
  if (others.length === 0) {
    target.amount = total;
    return result;
  }

  const minimum = onePercent(total);
  if (result.length * minimum > total) {
    throw new RangeError(`${total} rappen are too few to give ${result.length} persons 1 % each`);
  }
  target.amount = Math.min(Math.max(amount, minimum), total - others.length * minimum);
  const rest = total - target.amount;

  const byHand = others.filter((share) => share.manual);
  const automatic = others.filter((share) => !share.manual);
  if (automatic.length > 0) {
    const left = rest - sum(byHand.map((share) => share.amount));
    if (left >= automatic.length * minimum) {
      assign(automatic, distributeEvenly(left, automatic.length, offset));
      return result;
    }
  } else {
    const oldest = byHand.reduce((a, b) => (b.changed < a.changed ? b : a));
    const left = rest - sum(byHand.filter((share) => share !== oldest).map((s) => s.amount));
    if (left >= minimum) {
      oldest.amount = left;
      return result;
    }
  }
  const previous = others.map((share) => share.amount);
  assign(others, distributeProportionally(rest, previous, minimum));
  // The persons without a value share their part by B8, as the store does when it saves.
  const pooled = sum(automatic.map((share) => share.amount));
  if (automatic.length > 0) assign(automatic, distributeEvenly(pooled, automatic.length, offset));
  return result;
}

/**
 * B11: when the amount or the rate of the expense changes, the shares set by hand scale by the same
 * ratio and the rest is split evenly again (B8 with `offset`). `total` is the new amount.
 */
export function rescaleShares(shares: readonly Share[], total: number, offset: number): Share[] {
  checkShares(shares);
  checkWhole(total, 'total', 1);
  const result = shares.map((share) => ({ ...share }));
  const automatic = result.filter((share) => !share.manual);
  if (automatic.length === result.length) {
    assign(result, distributeEvenly(total, result.length, offset));
    return result;
  }
  const minimum = result.length * onePercent(total) <= total ? onePercent(total) : 0;
  const previous = shares.map((share) => share.amount);
  assign(result, distributeProportionally(total, previous, minimum));
  const pooled = sum(automatic.map((share) => share.amount));
  assign(automatic, distributeEvenly(pooled, automatic.length, offset));
  return result;
}

/** B8 without input checks; `amount` may be 0. */
function distributeEvenly(amount: number, count: number, offset: number): number[] {
  const base = Math.floor(amount / count);
  const rest = amount - base * count;
  const start = ((offset % count) + count) % count;
  return Array.from(
    { length: count },
    (_, i) => base + ((i - start + count) % count < rest ? 1 : 0),
  );
}

/**
 * Splits `total` in proportion to `weights`, each part at least `minimum`: parts that would fall
 * below are set to the minimum and the others split again. Parts are rounded down, the remaining
 * rappen go to the largest remainders, equal remainders to the earlier position. With minimum 0
 * it splits any amount in proportion. Requires `weights.length × minimum ≤ total`.
 */
export function distributeProportionally(
  total: number,
  weights: readonly number[],
  minimum: number,
): number[] {
  const parts = weights.map(() => minimum);
  let free = weights.map((_, i) => i);
  while (free.length > 0) {
    const available = total - (weights.length - free.length) * minimum;
    const weightSum = free.reduce((sum, i) => sum + weightOf(weights, i), 0n);
    const below = free.filter((i) =>
      weightSum === 0n
        ? available < minimum * free.length
        : BigInt(available) * weightOf(weights, i) < BigInt(minimum) * weightSum,
    );
    if (below.length > 0) {
      free = free.filter((i) => !below.includes(i));
      continue;
    }
    if (weightSum === 0n) {
      const even = distributeEvenly(available, free.length, 0);
      free.forEach((i, k) => (parts[i] = even[k] ?? 0));
      return parts;
    }
    const remainders = free.map((i) => {
      const exact = BigInt(available) * weightOf(weights, i);
      parts[i] = Number(exact / weightSum);
      return { i, remainder: exact % weightSum };
    });
    remainders.sort((a, b) =>
      a.remainder === b.remainder ? a.i - b.i : a.remainder > b.remainder ? -1 : 1,
    );
    const left = total - sum(parts);
    for (const { i } of remainders.slice(0, left)) parts[i] = (parts[i] ?? 0) + 1;
    return parts;
  }
  return parts;
}

function weightOf(weights: readonly number[], index: number): bigint {
  return BigInt(weights[index] ?? 0);
}

function assign(shares: readonly Share[], amounts: readonly number[]): void {
  shares.forEach((share, i) => (share.amount = amounts[i] ?? 0));
}

/** 1 % of an amount, rounded up to the smallest unit (B11). */
export function onePercent(total: number): number {
  return Math.ceil(total / 100);
}

/** Checks the shares of one expense and returns their sum, the amount of the expense. */
function checkShares(shares: readonly Share[]): number {
  if (shares.length === 0) throw new RangeError('an expense needs at least one share');
  if (new Set(shares.map((share) => share.person)).size !== shares.length) {
    throw new RangeError('a person appears twice');
  }
  for (const share of shares) checkWhole(share.amount, `share of ${share.person}`, 0);
  const total = sum(shares.map((share) => share.amount));
  checkWhole(total, 'amount', 1);
  return total;
}

function checkWhole(value: number, what: string, minimum: number): void {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(`${what} must be a whole number from ${minimum}, got ${value}`);
  }
}

export function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
