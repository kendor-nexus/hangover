import { z } from 'zod';
import { can, type Actor, type WeekendRole } from './access.ts';
import { historyEntrySchema, type HistoryEntry } from './history.ts';
import { formatMoney, parseRate } from './money.ts';
import {
  CURRENCY_CODES,
  currencyDigits,
  payersToChf,
  RATE_SCALE,
  toChf,
} from './rules/currency.ts';
import { balances, settle, type Payment as Transfer } from './rules/settlement.ts';
import { distributeProportionally, onePercent, rescaleShares, splitEvenly } from './rules/split.ts';
import { isoDateSchema } from './weekend.ts';

// Expenses (F7): schemas of the module, the amounts of an expense in its currency and in francs
// (B7, B8, B11, D3), balances and settlement of a weekend (B9, B10); amounts as text are in
// money.ts.

/** Receipts the server takes (F7.18); the device makes a JPEG of at most 1600 px. */
export const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const receiptTypeSchema = z.enum(RECEIPT_TYPES);
export const MAX_RECEIPT_BYTES = 2.5 * 1024 * 1024;

/** A currency of the catalogue (Data catalog, Expense). */
export const currencySchema = z.enum(
  CURRENCY_CODES,
  'currency of the catalogue, such as CHF or EUR',
);
const amountSchema = z.number().int().min(1).max(1e12);
/** At most 10 billion units of a currency, so that francs stay exact (Data catalog, Expense). */
const MAX_UNITS = 1e10;
const personAmountSchema = z.object({
  personId: z.string(),
  amount: z.number().int().min(0),
});
export type ExpenseAmount = z.infer<typeof personAmountSchema>;

const shareInputSchema = z.object({
  personId: z.string(),
  /** Set by hand (B11); without it the person shares the rest evenly (B8). */
  amount: z.number().int().min(0).optional(),
  /** Order of the last change by hand, larger is later (B11). */
  changed: z.number().int().min(0).optional(),
});
type ShareInput = z.infer<typeof shareInputSchema>;
const sharesSchema = z.array(shareInputSchema).min(1).max(50);

const expenseFieldsSchema = z.object({
  title: z.string().trim().min(1).max(200),
  date: isoDateSchema,
  /** In the smallest unit of the currency, such as rappen or cents; at most 10 billion units. */
  amount: z
    .number()
    .int()
    .min(1)
    .max(MAX_UNITS * 1_000),
  currency: currencySchema,
  category: z.string().trim().min(1).max(60).nullable().default(null),
  /**
   * Excursion the expense belongs to (F6.5); null unlinks it, without it a change keeps the link
   * the expense has.
   */
  programItemId: z.string().nullable().optional(),
  payers: z
    .array(
      z.object({
        personId: z.string(),
        amount: z.number().int().min(0).optional(),
      }),
    )
    .min(1)
    .max(50),
  shares: sharesSchema,
});
const withinUnits = (e: { amount: number; currency: string }) =>
  e.amount <= MAX_UNITS * 10 ** currencyDigits(e.currency);
const unitsError = { message: 'at most 10 billion units of the currency', path: ['amount'] };

/** An expense as entered: the first payer carries the rest, shares without amount split evenly. */
export const expenseInputSchema = expenseFieldsSchema.refine(withinUnits, unitsError);
export type ExpenseInput = z.input<typeof expenseInputSchema>;

/**
 * An expense entered or changed through the API (F11.1): without shares a change keeps the stored
 * ones; they scale with a new amount like shares passed back unchanged (B11, `keepStoredShares`).
 */
export const expenseUpdateSchema = expenseFieldsSchema
  .extend({ shares: sharesSchema.optional() })
  .refine(withinUnits, unitsError);

/** A payment between two persons in francs (F7.13); without date it is today. */
export const paymentFieldsSchema = z.object({
  fromId: z.string(),
  toId: z.string(),
  amount: amountSchema,
  date: isoDateSchema.optional(),
});
/** Refinement of a payment: two different persons (Data catalog, Payment). */
export const samePerson = [
  (p: { fromId: string; toId: string }) => p.fromId !== p.toId,
  { message: 'from and to are the same person' },
] as const;
export const paymentInputSchema = paymentFieldsSchema.refine(...samePerson);

/** Largest rate, 1000 francs per unit, in billionths (Data catalog, Rate). */
export const MAX_RATE = 1000 * RATE_SCALE;

/**
 * Rate of a currency for the weekend as decimal text in francs per unit, such as "0.9412", above
 * 0, at most 1000 and with at most nine decimals (F7.6). Text, not a number: an old client that
 * still sends millionths as a number is refused instead of storing a rate 1000 times too large
 *.
 */
export const rateInputSchema = z.object({
  rate: z
    .string({
      error:
        'rate is a decimal number of francs per unit as text, such as "0.9412"; reload the app if it sent a number',
    })
    .regex(/^\d{1,4}(\.\d{1,9})?$/, {
      error: 'rate needs francs per unit with at most nine decimals, such as "0.9412"',
    })
    .refine(
      (text) => {
        const rate = parseRate(text);
        return rate !== null && rate <= MAX_RATE;
      },
      { error: 'rate must be above 0 and at most 1000 francs per unit' },
    ),
});
export const categoryInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
});

/** A category of the list for all weekends with the number of expenses that use it (F7.22). */
const categoryEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  hidden: z.boolean(),
  used: z.number().int().min(0),
});
export type CategoryEntry = z.infer<typeof categoryEntrySchema>;
export const categoryListSchema = z.object({ categories: z.array(categoryEntrySchema) });
export const categoryPatchSchema = z
  .object({ name: categoryInputSchema.shape.name.optional(), hidden: z.boolean().optional() })
  .refine((v) => v.name !== undefined || v.hidden !== undefined, 'name or hidden');
/** Proposals of the dialog «New expense», names of the list or none (F7.22). */
const categoryPresetsSchema = z.object({
  expense: z.string().nullable(),
  excursion: z.string().nullable(),
});
export type CategoryPresets = z.infer<typeof categoryPresetsSchema>;
export const categoryOrderSchema = z.object({ ids: z.array(z.string()).max(500) });

/** Receipt as it travels in an order of the queue: the picture in base64 (F10.2). */
export const receiptInputSchema = z.object({
  expenseId: z.string(),
  type: receiptTypeSchema,
  data: z.base64().max(Math.ceil(MAX_RECEIPT_BYTES / 3) * 4),
});

const expenseSchema = z.object({
  id: z.string(),
  /** Running number in the weekend; the rest rappen start at its position (B8). */
  seq: z.number().int(),
  title: z.string(),
  date: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  category: z.string().nullable(),
  programItemId: z.string().nullable(),
  createdBy: z.string(),
  updatedAt: z.string(),
  payers: z.array(personAmountSchema),
  shares: z.array(
    personAmountSchema.extend({
      manual: z.boolean(),
      changed: z.number().int(),
    }),
  ),
  /** Receipts; `sha256` is empty while the receipt waits in the queue of this device. */
  receipts: z.array(z.object({ id: z.string(), sha256: z.string() })),
});
export type Expense = z.infer<typeof expenseSchema>;
export type StoredShare = Expense['shares'][number];

const paymentSchema = z.object({
  id: z.string(),
  fromId: z.string(),
  toId: z.string(),
  amount: z.number().int(),
  date: z.string(),
  createdBy: z.string(),
});
export type ExpensePayment = z.infer<typeof paymentSchema>;

const rateSchema = z.object({
  currency: z.string(),
  /** Billionths of a franc per unit. */
  rateBillionths: z
    .number()
    .int()
    .describe('Exact rate in billionths of a franc per unit (0.9412 CHF per EUR is 941200000)'),
  /** Day of the rate of the exchange service; null when entered by hand. */
  date: z.string().nullable(),
});
export type Rate = z.infer<typeof rateSchema>;

/** Own change of an expense that another person overwrote later (F10.5). */
const expenseNoticeSchema = z.object({
  id: z.string(),
  expenseId: z.string(),
  title: z.string(),
  byPersonId: z.string(),
  byName: z.string(),
  at: z.string(),
});

/** Part of the expenses module in the state of a weekend (docs/03-arch.md, Sync). */
export const expensesOverviewSchema = z.object({
  /** The list for all weekends (F7.22), then the ones added in the weekend (F7.14). */
  categories: z.array(z.string()),
  /** Proposals for a new expense; a state stored before v0.6.2 lacks them. */
  presets: categoryPresetsSchema.optional(),
  /**
   * Current name of each default category of the list by its fixed id, `default-1` to
   * `default-5` (migration 0075), so that a renamed default keeps its icon; a state stored
   * before v0.8.0 lacks it.
   */
  defaults: z.record(z.string(), z.string()).optional(),
  rates: z.array(rateSchema),
  expenses: z.array(expenseSchema),
  payments: z.array(paymentSchema),
  /** History of expenses, payments and rates, newest first (F7.19). */
  history: z.array(historyEntrySchema),
  /** Notices for the person reading (F10.5). */
  notices: z.array(expenseNoticeSchema),
});
export type ExpensesOverview = z.infer<typeof expensesOverviewSchema>;

/**
 * Key under which category names count as the same regardless of capitalization, umlauts included
 * (F7.9, F7.14, F7.22): «Äpfel» and «äpfel» have the same key.
 */
export const categoryKey = (name: string): string => name.toLocaleLowerCase('de-CH');

/**
 * Fixed id of the default category an expense's category is under its current name, whatever its
 * spelling; null for own categories, unknown names and none (F7.22).
 */
export function defaultCategoryId(
  overview: Pick<ExpensesOverview, 'defaults'>,
  category: string | null,
): string | null {
  if (!category) return null;
  const key = categoryKey(category);
  const found = Object.entries(overview.defaults ?? {}).find(
    ([, name]) => categoryKey(name) === key,
  );
  return found?.[0] ?? null;
}

/** Balances and settlement of a weekend for the API (F7.2, F7.15, F7.16). */
export const settlementSchema = z.object({
  balances: z.array(z.object({ personId: z.string(), name: z.string(), balance: z.number() })),
  transfers: z.array(z.object({ fromId: z.string(), toId: z.string(), amount: z.number() })),
  total: z.number(),
  missingRate: z.array(z.string()),
});
export type Settlement = z.infer<typeof settlementSchema>;

/** Why an expense cannot be saved; `difference` is what further payers exceed it by (F7.12). */
export type ExpenseErrorCode =
  'payers_exceed' | 'no_payer' | 'duplicate_person' | 'shares_sum' | 'share_minimum';

export class ExpenseError extends Error {
  readonly code: ExpenseErrorCode;
  readonly difference: number;

  constructor(code: ExpenseErrorCode, message: string, difference = 0) {
    super(message);
    this.code = code;
    this.difference = difference;
  }
}

/**
 * Own are the expenses and payments a person entered or paid; with the right expense.others, as
 * organizers have it, a person changes all (docs/02-spec.md, Users and access).
 */
export function mayChangeOwn(
  actor: Actor,
  role: WeekendRole | null,
  createdBy: string,
  payers: readonly string[],
): boolean {
  return (
    can(actor, 'expense.others', role, false) ||
    createdBy === actor.personId ||
    payers.includes(actor.personId)
  );
}

/** Persons in the order of B8 and B11: by their ids, UUIDv7, so in the order they were created. */
const byPersonOrder = (a: { personId: string }, b: { personId: string }) =>
  a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0;

/**
 * Payers and shares of an expense in its currency (F7.11, B8, B11, D3): the first payer carries
 * what the further ones leave, a payer with nothing falls away; shares without amount split the
 * rest evenly, starting at the position of the running number `seq`.
 */
export function buildExpense(
  input: ExpenseInput,
  seq: number,
): { payers: ExpenseAmount[]; shares: StoredShare[] } {
  const amount = input.amount;
  const unique = (ids: string[]) => new Set(ids).size === ids.length;
  if (!unique(input.payers.map((p) => p.personId))) {
    throw new ExpenseError('duplicate_person', 'A person pays twice');
  }
  const further = input.payers.slice(1).reduce((sum, p) => sum + (p.amount ?? 0), 0);
  const rest = amount - further;
  if (rest < 0) {
    const text = formatMoney(-rest, input.currency, 'plain');
    throw new ExpenseError('payers_exceed', `The further payers exceed it by ${text}`, -rest);
  }
  const payers = input.payers
    .map((p, i) => ({
      personId: p.personId,
      amount: i === 0 ? rest : (p.amount ?? 0),
    }))
    .filter((p) => p.amount > 0);
  if (payers.length === 0) throw new ExpenseError('no_payer', 'Nobody pays');

  const shares = [...input.shares].sort(byPersonOrder);
  if (!unique(shares.map((s) => s.personId))) {
    throw new ExpenseError('duplicate_person', 'A person shares twice');
  }
  const minimum = onePercent(amount);
  const manual = shares.filter((s) => s.amount !== undefined);
  const automatic = shares.filter((s) => s.amount === undefined);
  if (manual.some((s) => s.amount! < minimum)) {
    throw new ExpenseError('share_minimum', 'A share set by hand is below 1 %');
  }
  const left = amount - manual.reduce((sum, s) => sum + s.amount!, 0);
  if (automatic.length === 0 && left !== 0) {
    throw new ExpenseError('shares_sum', 'The shares do not add up to the amount');
  }
  if (automatic.length > 0 && manual.length > 0 && left < automatic.length * minimum) {
    throw new ExpenseError('share_minimum', 'The others would get less than 1 % each');
  }
  const even = automatic.length > 0 ? splitEvenly(left, automatic.length, seq - 1) : [];
  let next = 0;
  return {
    payers,
    shares: shares.map((s) =>
      s.amount === undefined
        ? {
            personId: s.personId,
            amount: even[next++]!,
            manual: false,
            changed: 0,
          }
        : {
            personId: s.personId,
            amount: s.amount,
            manual: true,
            changed: s.changed ?? 0,
          },
    ),
  };
}

/**
 * Shares of a changed expense when the caller keeps them (B11, F11.1): passed back as the
 * expense has them, with or without the amounts of the even split, or left out. Then the stored
 * ones apply, those set by hand scaled in the same proportion to a new amount, as the form does;
 * other shares stay as given.
 */
export function keepStoredShares(
  input: { amount: number; shares?: readonly ShareInput[] | undefined },
  stored: Pick<Expense, 'amount' | 'seq' | 'shares'>,
): ShareInput[] {
  const given = input.shares;
  const same =
    given === undefined ||
    (given.length === stored.shares.length &&
      given.every((g) => {
        const s = stored.shares.find((x) => x.personId === g.personId);
        if (!s) return false;
        if (g.changed !== undefined && s.manual && g.changed !== s.changed) return false;
        return g.amount === undefined ? !s.manual : g.amount === s.amount;
      }));
  if (!same) return [...(given ?? [])];
  const scaled =
    input.amount === stored.amount || !stored.shares.some((s) => s.manual)
      ? stored.shares
      : rescaleShares(
          stored.shares.map((s) => ({
            person: s.personId,
            amount: s.amount,
            manual: s.manual,
            changed: s.changed,
          })),
          input.amount,
          stored.seq - 1,
        ).map((s) => ({
          personId: s.person,
          amount: s.amount,
          manual: s.manual,
          changed: s.changed,
        }));
  return scaled.map((s) =>
    s.manual
      ? { personId: s.personId, amount: s.amount, changed: s.changed }
      : { personId: s.personId },
  );
}

/** Amounts of an expense in francs: payers after B7, shares after B8 and B11 (D3). */
export type ChfAmounts = {
  total: number;
  payers: ExpenseAmount[];
  shares: ExpenseAmount[];
};

/** The expense in francs; null without a rate for its currency (F7.5, «Rate missing»). */
export function inChf(
  expense: Pick<Expense, 'amount' | 'currency' | 'seq' | 'payers' | 'shares'>,
  rate: number | undefined,
): ChfAmounts | null {
  const plain = (list: readonly ExpenseAmount[]) =>
    list.map(({ personId, amount }) => ({ personId, amount }));
  if (expense.currency === 'CHF') {
    return {
      total: expense.amount,
      payers: plain(expense.payers),
      shares: plain(expense.shares),
    };
  }
  if (!rate) return null;
  const total = toChf(expense.amount, expense.currency, rate);
  const zero = (list: readonly ExpenseAmount[]) => list.map((p) => ({ ...p, amount: 0 }));
  if (total === 0) {
    return {
      total,
      payers: zero(plain(expense.payers)),
      shares: zero(plain(expense.shares)),
    };
  }
  let paid = payersToChf(
    expense.payers.map((p) => p.amount),
    expense.currency,
    rate,
  );
  // Only for a few units on several payers can the first fall below zero; then all in proportion.
  if (paid.some((amount) => amount < 0)) {
    paid = distributeProportionally(
      total,
      expense.payers.map((p) => p.amount),
      0,
    );
  }
  const shares = rescaleShares(
    expense.shares.map((s) => ({
      person: s.personId,
      amount: s.amount,
      manual: s.manual,
      changed: s.changed,
    })),
    total,
    expense.seq - 1,
  );
  return {
    total,
    payers: expense.payers.map((p, i) => ({
      personId: p.personId,
      amount: paid[i]!,
    })),
    shares: shares.map((s) => ({ personId: s.person, amount: s.amount })),
  };
}

/** Balances, settlement and costs of a weekend in francs (F7.2, F7.9, F7.15, D4). */
export type Ledger = {
  /** Each expense in francs, null while its rate is missing (F7.5). */
  chf: Map<string, ChfAmounts | null>;
  /** Expenses left out of the balances for want of a rate. */
  missingRate: string[];
  balances: Map<string, number>;
  transfers: Transfer[];
  /** All expenses with a rate, in francs. */
  total: number;
  /** Own shares per person, the costs per person (F7.9). */
  byPerson: Map<string, number>;
};

export function ledger(
  overview: Pick<ExpensesOverview, 'expenses' | 'payments' | 'rates'>,
  persons: readonly { personId: string; name: string }[],
): Ledger {
  const rates = new Map(overview.rates.map((r) => [r.currency, r.rateBillionths]));
  const names = new Map(persons.map((p) => [p.personId, p.name]));
  const chf = new Map<string, ChfAmounts | null>();
  const known: ChfAmounts[] = [];
  const byPerson = new Map<string, number>();
  const add = (map: Map<string, number>, key: string, amount: number) =>
    map.set(key, (map.get(key) ?? 0) + amount);
  for (const expense of overview.expenses) {
    const amounts = inChf(expense, rates.get(expense.currency));
    chf.set(expense.id, amounts);
    if (!amounts) continue;
    known.push(amounts);
    for (const share of amounts.shares) add(byPerson, share.personId, share.amount);
  }
  // Persons of the expenses and payments belong to the weekend (D5); unknown ones count anyway.
  const ids = new Set(persons.map((p) => p.personId));
  for (const amounts of known) {
    for (const p of [...amounts.payers, ...amounts.shares]) ids.add(p.personId);
  }
  for (const p of overview.payments) ids.add(p.fromId).add(p.toId);
  const result = balances(
    [...ids],
    known.map((a) => ({
      payers: a.payers.map((p) => ({ person: p.personId, amount: p.amount })),
      shares: a.shares.map((s) => ({ person: s.personId, amount: s.amount })),
    })),
    overview.payments.map((p) => ({
      from: p.fromId,
      to: p.toId,
      amount: p.amount,
    })),
  );
  return {
    chf,
    missingRate: overview.expenses.filter((e) => chf.get(e.id) === null).map((e) => e.id),
    balances: result,
    transfers: settle(
      [...result].map(([id, balance]) => ({
        id,
        name: names.get(id) ?? id,
        balance,
      })),
    ),
    total: known.reduce((sum, a) => sum + a.total, 0),
    byPerson,
  };
}

/** A line of the totals by category; `name` null is the line «No category» (F7.9). */
export type CategoryLine = { name: string | null; amount: number };

/**
 * Totals by category in francs (F7.9): the categories of the selection in its order, then names
 * only expenses still carry, then the expenses without a category if there are any. Names that
 * differ only in capitalization form one line, so the lines add up to the total of the ledger.
 */
export function categoryLines(
  overview: Pick<ExpensesOverview, 'categories' | 'expenses'>,
  chf: Ledger['chf'],
): CategoryLine[] {
  const lines = new Map<string, CategoryLine>();
  for (const name of overview.categories) {
    if (!lines.has(categoryKey(name))) lines.set(categoryKey(name), { name, amount: 0 });
  }
  let none: CategoryLine | null = null;
  for (const expense of overview.expenses) {
    const amounts = chf.get(expense.id);
    if (!amounts) continue;
    if (!expense.category) {
      none ??= { name: null, amount: 0 };
      none.amount += amounts.total;
      continue;
    }
    const key = categoryKey(expense.category);
    const line = lines.get(key) ?? { name: expense.category, amount: 0 };
    line.amount += amounts.total;
    lines.set(key, line);
  }
  return [...lines.values(), ...(none ? [none] : [])];
}

/**
 * Ids of the deleted payments of a weekend, out of the entries «deleted» of its history, which never
 * change (D7); a settlement payment never gets one of them again (F10.9, `settlementPaymentId`).
 */
export const deletedPaymentIds = (
  history: readonly Pick<HistoryEntry, 'action' | 'subjectType' | 'subjectId'>[],
): string[] =>
  history
    .filter((h) => h.subjectType === 'payment' && h.action === 'deleted')
    .map((h) => h.subjectId);

/**
 * Id of the payment a ticked settlement payment books (F7.8, F7.20): from weekend, from, to, amount
 * and the ids of the payments the pair has now, so that two devices with the same state make the
 * same id and the server books it once. The ids and not their number: after a payment of the pair
 * is deleted, the number can come back while the payments differ. A booked payment moved to another
 * pair or deleted leaves the pair with the payments it had before, so an id that a payment of the
 * weekend has or had leads deterministically to the next candidate; a tick made before the
 * deletion thus no longer fits (F10.9). A UUID of version 8 out of FNV-1a with 128 bits.
 */
export function settlementPaymentId(
  weekendId: string,
  transfer: Pick<Transfer, 'from' | 'to' | 'amount'>,
  payments: readonly Pick<ExpensePayment, 'id' | 'fromId' | 'toId'>[],
  deleted: readonly string[],
): string {
  const earlier = payments
    .filter((p) => p.fromId === transfer.from && p.toId === transfer.to)
    .map((p) => p.id)
    .sort();
  const key = [weekendId, transfer.from, transfer.to, transfer.amount, ...earlier].join(' ');
  const taken = new Set([...payments.map((p) => p.id), ...deleted]);
  let id = uuidOf(key);
  for (let n = 1; taken.has(id); n++) id = uuidOf(`${key} #${n}`);
  return id;
}

function uuidOf(key: string): string {
  let hash = 0x6c62272e07bb014262b821756295c58dn;
  for (const byte of new TextEncoder().encode(key)) {
    hash = ((hash ^ BigInt(byte)) * 0x1000000000000000000013bn) & ((1n << 128n) - 1n);
  }
  const hex = hash.toString(16).padStart(32, '0');
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20)}`;
}

/** Form of an expense for an excursion: its title and the persons signed up, else all (F6.5). */
export type ExpensePrefill = {
  title: string;
  programItemId: string | null;
  personIds: string[];
};

export function excursionExpense(
  item: { id: string; title: string; attendees: readonly string[] },
  participants: readonly string[],
): ExpensePrefill {
  const signedUp = participants.filter((id) => item.attendees.includes(id));
  return {
    title: item.title,
    programItemId: item.id,
    personIds: [...(signedUp.length > 0 ? signedUp : participants)].sort(),
  };
}
