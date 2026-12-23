import {
  CURRENCY_CHOICES,
  defaultCategoryId,
  formatDate,
  formatMoney,
  formatRange,
  groupThousands,
  parseAmount,
  mayChangeOwn,
  type Actor,
  type Expense,
  type ExpensePayment,
  type ExpensesOverview,
  type HistoryChange,
  type HistoryEntry,
  type WeekendDetail,
  type WeekendModules,
} from '@hangover/shared';
import type { IconName } from '../../icons.ts';
import { texts } from '../../i18n/index.tsx';

export const money = formatMoney;

/** Part of the module in the local state; a state stored before the module came has none. */
export const expensesOf = (modules: WeekendModules | null) =>
  (modules?.expenses as ExpensesOverview | undefined) ?? null;

/** Icon per default category by its fixed id (migration 0075), as in the UI draft. */
const DEFAULT_ICONS: Record<string, IconName> = {
  'default-1': 'plane',
  'default-2': 'beer',
  'default-3': 'utensils',
  'default-4': 'ticket',
  'default-5': 'bed-double',
};

/**
 * Icon of an expense's category: a default keeps its icon when renamed, own categories and
 * unknown names show the wallet (F7.22).
 */
export function categoryIcon(part: ExpensesOverview, category: string | null): IconName {
  const id = defaultCategoryId(part, category);
  return (id && DEFAULT_ICONS[id]) || 'wallet';
}

export const balanceClass = (balance: number) =>
  balance > 0 ? 'balance--plus' : balance < 0 ? 'balance--minus' : '';

/**
 * Currencies to choose from: every one of the catalogue, CHF, EUR, GBP and USD first, then by code
 * (F7.5); the current one also if it is not in the catalogue.
 */
export function currencies(current: string): readonly string[] {
  return CURRENCY_CHOICES.includes(current) ? CURRENCY_CHOICES : [...CURRENCY_CHOICES, current];
}

/** Changing and deleting: organizers all, others what they entered or paid (docs/02-spec.md, Users and access). */
export function mayChangeExpense(actor: Actor, detail: WeekendDetail, expense: Expense): boolean {
  if (detail.state === 'archive') return false;
  const payers = expense.payers.map((p) => p.personId);
  return mayChangeOwn(actor, detail.role, expense.createdBy, payers);
}

export function mayChangePayment(
  actor: Actor,
  detail: WeekendDetail,
  payment: ExpensePayment,
): boolean {
  if (detail.state === 'archive') return false;
  return mayChangeOwn(actor, detail.role, payment.createdBy, [payment.fromId]);
}

/** Verb of a history entry: «recorded», «changed», «deleted». */
export const actionText = (action: HistoryEntry['action']) =>
  texts().expenses.history.action[action];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PLAIN_MONEY = /^(−|-)?(\d+(?:\.\d+)?) ([A-Z]{3})$/;

/** A stored value as shown: ISO dates and plain amounts in the language, older text as stored (F7.19). */
function valueText(field: string, value: string | null): string {
  if (value === null) return '–';
  if ((field === 'date' || field === 'rateDate') && ISO_DATE.test(value)) return formatDate(value);
  const range = field === 'dates' ? value.split('/') : [];
  if (range.length === 2 && range.every((d) => ISO_DATE.test(d))) {
    return formatRange(range[0]!, range[1]!, false);
  }
  if (field === 'amount') {
    const match = PLAIN_MONEY.exec(value);
    const minor = match && parseAmount(match[2]!, match[3], 'en');
    if (match && minor !== null) return formatMoney(match[1] ? -minor : minor, match[3]);
  }
  // Names with plain amounts, «Anna 1234.50, Ben 20.00»: the amounts get the groups of the language.
  if (field === 'payers' || field === 'shares') {
    return value.replace(
      / (−?)(\d+)(\.\d+)?(?=,|$)/g,
      (_, sign: string, whole: string, fraction = '') =>
        ` ${sign}${groupThousands(whole)}${fraction}`,
    );
  }
  return value;
}

/** One change of the history as text: «Amount: 168.50 EUR → 186.50 EUR» (F7.19). */
export function changeText(change: HistoryChange): string {
  const fields: Partial<Record<string, string>> = texts().expenses.history.field;
  const label = fields[change.field] ?? change.field;
  if (change.old === null) return `${label}: ${valueText(change.field, change.new)}`;
  return `${label}: ${valueText(change.field, change.old)} → ${valueText(change.field, change.new)}`;
}

/** What an entry of the history is about: the title, «Payment from X to Y», «Rate EUR», «Date». */
export function subjectText(entry: HistoryEntry): string {
  const t = texts().expenses.history;
  const label = entry.subjectLabel;
  if (entry.subjectType === 'payment') {
    const [from, to, ...more] = label.split(' → ');
    return to !== undefined && !more.length ? t.payment(from!, to) : label;
  }
  if (entry.subjectType === 'rate') return /^[A-Z]{3}$/.test(label) ? t.rate(label) : label;
  if (entry.subjectType === 'date') return t.date;
  return label;
}
