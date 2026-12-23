import { sum } from './split.ts';

// Balances B9 and settlement B10 (docs/02-spec.md, Calculation rules, Expenses). Amounts in rappen.

/**
 * Up to this many open balances B10 searches the smallest number of payments exactly; the search
 * grows with 2^n. Beyond, the largest debtor pays the largest creditor, which settles everything
 * with at most one payment less than persons, but not always with the fewest.
 */
const EXACT_LIMIT = 14;

/** Amount of one person in an expense, as payer or as share. */
export interface PersonAmount {
  person: string;
  amount: number;
}

/** An expense in francs: payers and shares each add up to its amount (D3). */
export interface ExpenseAmounts {
  payers: readonly PersonAmount[];
  shares: readonly PersonAmount[];
}

/** A payment between two persons, recorded (F7.13) or proposed (B10). */
export interface Payment {
  from: string;
  to: string;
  amount: number;
}

/**
 * B9: paid amounts − own shares + payments made − payments received, per person in the order of
 * `persons`. All balances add up to zero.
 */
export function balances(
  persons: readonly string[],
  expenses: readonly ExpenseAmounts[],
  payments: readonly Payment[],
): Map<string, number> {
  const result = new Map(persons.map((person) => [person, 0]));
  if (result.size !== persons.length) throw new RangeError('a person appears twice');
  const add = (person: string, amount: number): void => {
    const balance = result.get(person);
    if (balance === undefined) throw new RangeError(`${person} is not part of the weekend`);
    result.set(person, balance + amount);
  };
  for (const expense of expenses) {
    for (const entry of [...expense.payers, ...expense.shares]) checkWhole(entry.amount, 0);
    const paid = sum(expense.payers.map((payer) => payer.amount));
    const shared = sum(expense.shares.map((share) => share.amount));
    if (paid !== shared) {
      throw new RangeError(`payers (${paid}) and shares (${shared}) of an expense differ (D3)`);
    }
    for (const payer of expense.payers) add(payer.person, payer.amount);
    for (const share of expense.shares) add(share.person, -share.amount);
  }
  for (const payment of payments) {
    checkWhole(payment.amount, 1);
    add(payment.from, payment.amount);
    add(payment.to, -payment.amount);
  }
  return result;
}

/** Balance of one person with the name that breaks ties in B10. */
export interface Balance {
  id: string;
  name: string;
  balance: number;
}

/**
 * B10: the smallest number of payments that brings all balances to zero, from persons with a
 * negative balance to persons with a positive one. Among equally small solutions, the largest
 * debtor pays first, to the largest creditor that still allows the smallest number; equal amounts
 * go by name. Payments are listed by amount, largest first, then by the names of payer and payee.
 */
export function settle(balances: readonly Balance[]): Payment[] {
  if (new Set(balances.map((entry) => entry.id)).size !== balances.length) {
    throw new RangeError('a person appears twice');
  }
  for (const entry of balances) checkWhole(entry.balance, Number.MIN_SAFE_INTEGER);
  const total = sum(balances.map((entry) => entry.balance));
  if (total !== 0) throw new RangeError(`balances add up to ${total} instead of 0`);

  const names = new Map(balances.map((entry) => [entry.id, entry.name]));
  const byAmountThenName = (a: Balance, b: Balance): number =>
    Math.abs(b.balance) - Math.abs(a.balance) ||
    compareNames(a.name, b.name) ||
    compare(a.id, b.id);
  let open = balances.filter((entry) => entry.balance !== 0).map((entry) => ({ ...entry }));
  const payments: Payment[] = [];
  while (open.length > 0) {
    const [debtor] = open.filter((entry) => entry.balance < 0).sort(byAmountThenName);
    const creditors = open.filter((entry) => entry.balance > 0).sort(byAmountThenName);
    if (debtor === undefined) throw new Error('open balances without a debtor');
    let creditor = creditors[0];
    if (open.length <= EXACT_LIMIT) {
      const fewest = fewestPayments(open.map((entry) => entry.balance));
      creditor = creditors.find((candidate) => {
        const amount = Math.min(-debtor.balance, candidate.balance);
        const after = open
          .map((entry) =>
            entry === debtor
              ? entry.balance + amount
              : entry === candidate
                ? entry.balance - amount
                : entry.balance,
          )
          .filter((balance) => balance !== 0);
        return 1 + fewestPayments(after) === fewest;
      });
    }
    if (creditor === undefined) throw new Error('open balances without a creditor');
    const amount = Math.min(-debtor.balance, creditor.balance);
    payments.push({ from: debtor.id, to: creditor.id, amount });
    debtor.balance += amount;
    creditor.balance -= amount;
    open = open.filter((entry) => entry.balance !== 0);
  }
  const nameOf = (id: string): string => names.get(id) ?? id;
  return payments.sort(
    (a, b) =>
      b.amount - a.amount ||
      compareNames(nameOf(a.from), nameOf(b.from)) ||
      compareNames(nameOf(a.to), nameOf(b.to)),
  );
}

/**
 * Fewest payments for nonzero balances that add up to zero: one less than persons in each group
 * that settles on its own, so the count of persons less the most such groups. `groups[mask]` is
 * the most groups that fill the persons in `mask` one after the other.
 */
function fewestPayments(values: readonly number[]): number {
  const full = (1 << values.length) - 1;
  const sums = new Float64Array(full + 1);
  const groups = new Uint8Array(full + 1);
  for (let mask = 1; mask <= full; mask++) {
    const lowest = mask & -mask;
    sums[mask] = (sums[mask ^ lowest] ?? 0) + (values[31 - Math.clz32(lowest)] ?? 0);
    let most = 0;
    for (let rest = mask; rest !== 0; rest &= rest - 1) {
      most = Math.max(most, groups[mask ^ (rest & -rest)] ?? 0);
    }
    groups[mask] = most + (sums[mask] === 0 ? 1 : 0);
  }
  return values.length - (groups[full] ?? 0);
}

const collator = new Intl.Collator('de-CH');

/** Names in German order; equal under the collator, by code units so that the order is total. */
function compareNames(a: string, b: string): number {
  return collator.compare(a, b) || compare(a, b);
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function checkWhole(value: number, minimum: number): void {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(`amount must be a whole number from ${minimum}, got ${value}`);
  }
}
