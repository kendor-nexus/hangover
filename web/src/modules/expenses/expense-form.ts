// State of the expense form as pure functions, without React (F7.1, F7.10, F7.11).
import {
  currencyDigits,
  evenShares,
  formatAmount,
  type Expense,
  type ExpenseError,
  type ExpensePrefill,
  type ExpensesOverview,
  type Share,
  type WeekendDetail,
} from '@hangover/shared';
import { texts } from '../../i18n/index.tsx';
import type { NewReceipt } from './receipt.ts';

export type Form = {
  title: string;
  amountText: string;
  amount: number;
  currency: string;
  category: string;
  /** Name of an own category while «Custom category …» is chosen (F7.14). */
  own: string | null;
  date: string;
  several: boolean;
  /** Payers in order; the first carries the rest (F7.11). */
  payers: string[];
  further: Record<string, number>;
  /** Shares in the order of the persons (B8, B11), in the currency of the expense. */
  shares: Share[];
  added: NewReceipt[];
  removed: string[];
};

const byId = (ids: readonly string[]) => [...ids].sort();

/** Even split; without an amount yet every share is 0. */
export function even(amount: number, persons: readonly string[], offset: number): Share[] {
  const ordered = byId(persons);
  return amount > 0
    ? evenShares(amount, ordered, offset)
    : ordered.map((person) => ({ person, amount: 0, manual: false, changed: 0 }));
}

/** Proposal of the list for a new expense or one for an excursion, never a name outside it (F7.22). */
const proposedCategory = (part: ExpensesOverview, prefill: ExpensePrefill | undefined) =>
  (prefill?.programItemId ? part.presets?.excursion : part.presets?.expense) ??
  part.categories[0] ??
  '';

export function initialForm(
  part: ExpensesOverview,
  detail: WeekendDetail,
  me: string,
  today: string,
  expense: Expense | undefined,
  prefill: ExpensePrefill | undefined,
  offset: number,
): Form {
  if (expense) {
    return {
      title: expense.title,
      amountText: formatAmount(expense.amount, expense.currency),
      amount: expense.amount,
      currency: expense.currency,
      category: expense.category ?? '',
      own: null,
      date: expense.date,
      several: expense.payers.length > 1,
      payers: expense.payers.map((p) => p.personId),
      further: Object.fromEntries(expense.payers.slice(1).map((p) => [p.personId, p.amount])),
      shares: expense.shares.map((s) => ({
        person: s.personId,
        amount: s.amount,
        manual: s.manual,
        changed: s.changed,
      })),
      added: [],
      removed: [],
    };
  }
  const everybody = detail.participants.map((p) => p.personId);
  const payer = everybody.includes(me) ? me : everybody[0]!;
  return {
    title: prefill?.title ?? '',
    amountText: '',
    amount: 0,
    currency: 'CHF',
    category: proposedCategory(part, prefill),
    own: null,
    date: today,
    several: false,
    payers: [payer],
    further: {},
    shares: even(0, prefill?.personIds ?? everybody, offset),
    added: [],
    removed: [],
  };
}

/** Why a typed amount cannot be read: not a number, or more decimals than the currency has. */
export function amountError(text: string, currency: string): string {
  const t = texts().expenses.form;
  if (!/^[\d'’\s]+([.,]\d+)?$/.test(text.trim())) return t.amountInvalid;
  const digits = currencyDigits(currency);
  return digits === 0 ? t.noDecimals(currency) : t.maxDecimals(currency, digits);
}

/** Text of a problem found in the form. */
export const errorText = (code: ExpenseError['code']): string => texts().expenses.form.errors[code];
