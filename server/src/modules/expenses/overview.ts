import {
  ledger,
  type Expense,
  type ExpensePayment,
  type ExpensesOverview,
  type Rate,
  type Settlement,
} from '@hangover/shared';
import type { Context } from '../../core/context.ts';
import { listHistory } from '../../core/history.ts';
import { byName } from '../../core/persons.ts';
import { authorize, bumpVersion } from '../../core/weekends.ts';
import { allRows, run, transaction, type Database } from '../../db/database.ts';
import { categoriesOf, defaultsOf, presetsOf } from './categories.ts';
import { membersOf, readPayers, readShares, type ExpenseRow, type PaymentRow } from './common.ts';

// What the expenses module shows: its part of the state with the own notices, the participants and
// the settlement (F7, F10.1).

/** Kinds of subject of the history this module writes (F7.19). */
const SUBJECTS = ['expense', 'payment', 'rate'] as const;

/** Closes an own notice of an overwritten change (F10.5). */
export function dismissNotice(ctx: Context, weekendId: string, id: string): void {
  authorize(ctx, weekendId, 'weekend.read');
  transaction(ctx.db, () => {
    const gone = run(
      ctx.db,
      'DELETE FROM expense_notice WHERE id = ? AND weekend_id = ? AND person_id = ?',
      id,
      weekendId,
      ctx.actor.personId,
    );
    if (gone) bumpVersion(ctx.db, weekendId);
  });
}

/** Expenses of a weekend, the latest day first, with payers, shares and receipts. */
export function readExpenses(db: Database, weekendId: string): Expense[] {
  const rows = allRows<ExpenseRow>(
    db,
    'SELECT * FROM expense WHERE weekend_id = ? ORDER BY spent_on DESC, seq DESC',
    weekendId,
  );
  const payers = Map.groupBy(readPayers(db, weekendId), (p) => p.expenseId);
  const shares = Map.groupBy(readShares(db, weekendId), (s) => s.expenseId);
  const receipts = Map.groupBy(
    allRows<{ id: string; expense_id: string; file_sha256: string }>(
      db,
      `SELECT r.id, r.expense_id, r.file_sha256 FROM expense_receipt r
       JOIN expense e ON e.id = r.expense_id
       WHERE e.weekend_id = ? ORDER BY r.created_at, r.id`,
      weekendId,
    ),
    (r) => r.expense_id,
  );
  return rows.map((row) => ({
    id: row.id,
    seq: row.seq,
    title: row.title,
    date: row.spent_on,
    amount: row.amount,
    currency: row.currency,
    category: row.category,
    programItemId: row.program_item_id,
    createdBy: row.created_by,
    updatedAt: row.updated_at,
    payers: (payers.get(row.id) ?? []).map((p) => ({ personId: p.personId, amount: p.amount })),
    shares: (shares.get(row.id) ?? []).map((s) => ({
      personId: s.personId,
      amount: s.amount,
      manual: s.manual,
      changed: s.changed,
    })),
    receipts: (receipts.get(row.id) ?? []).map((r) => ({ id: r.id, sha256: r.file_sha256 })),
  }));
}

/** Rates of a weekend by currency (F7.6). */
export function readRates(db: Database, weekendId: string): Rate[] {
  return allRows<{ currency: string; rate_billionths: number; rate_date: string | null }>(
    db,
    `SELECT currency, rate_billionths, rate_date
     FROM expense_rate WHERE weekend_id = ? ORDER BY currency`,
    weekendId,
  ).map((row) => ({
    currency: row.currency,
    rateBillionths: row.rate_billionths,
    date: row.rate_date,
  }));
}

/** Payments of a weekend, the latest day first. */
export function readPayments(db: Database, weekendId: string): ExpensePayment[] {
  return allRows<PaymentRow>(
    db,
    `SELECT ep.id, ep.weekend_id, f.person_id AS from_id, t.person_id AS to_id, ep.amount,
       ep.paid_on, ep.created_by
     FROM expense_payment ep
     JOIN participation f ON f.id = ep.from_participation
     JOIN participation t ON t.id = ep.to_participation
     WHERE ep.weekend_id = ? ORDER BY ep.paid_on DESC, ep.created_at DESC`,
    weekendId,
  ).map((row) => ({
    id: row.id,
    fromId: row.from_id,
    toId: row.to_id,
    amount: row.amount,
    date: row.paid_on,
    createdBy: row.created_by,
  }));
}

/** Part of the state: expenses, payments, rates, categories, history and own notices (F7, F10.1). */
export function getExpenses(ctx: Context, weekendId: string): ExpensesOverview {
  authorize(ctx, weekendId, 'weekend.read');
  const subjects = new Set<string>(SUBJECTS);
  return {
    categories: categoriesOf(ctx.db, weekendId),
    presets: presetsOf(ctx.db),
    defaults: defaultsOf(ctx.db),
    rates: readRates(ctx.db, weekendId),
    expenses: readExpenses(ctx.db, weekendId),
    payments: readPayments(ctx.db, weekendId),
    history: listHistory(ctx, weekendId).filter((entry) => subjects.has(entry.subjectType)),
    notices: allRows<{
      id: string;
      expense_id: string;
      title: string;
      by_person: string;
      name: string;
      at: string;
    }>(
      ctx.db,
      `SELECT n.id, n.expense_id, n.title, n.by_person, p.name, n.at FROM expense_notice n
       JOIN person p ON p.id = n.by_person
       WHERE n.weekend_id = ? AND n.person_id = ? ORDER BY n.at, n.id`,
      weekendId,
      ctx.actor.personId,
    ).map((row) => ({
      id: row.id,
      expenseId: row.expense_id,
      title: row.title,
      byPersonId: row.by_person,
      byName: row.name,
      at: row.at,
    })),
  };
}

/** Participants of the weekend by name, for balances and the export. */
export function participantsOf(db: Database, weekendId: string) {
  return [...membersOf(db, weekendId)]
    .map(([personId, m]) => ({ personId, name: m.name }))
    .sort((a, b) => byName(a.name, b.name));
}

/** Balances and settlement payments of a weekend in francs (F7.2, F7.15, F7.16, B9, B10). */
export function settlementOf(ctx: Context, weekendId: string): Settlement {
  const overview = getExpenses(ctx, weekendId);
  const persons = participantsOf(ctx.db, weekendId);
  const result = ledger(overview, persons);
  return {
    balances: persons.map((p) => ({ ...p, balance: result.balances.get(p.personId) ?? 0 })),
    transfers: result.transfers.map((t) => ({ fromId: t.from, toId: t.to, amount: t.amount })),
    total: result.total,
    missingRate: result.missingRate,
  };
}
