import {
  mayChangeOwn,
  type ExpenseAmount,
  type HistoryChange,
  type StoredShare,
  type WeekendRole,
} from '@hangover/shared';
import type { Context } from '../../core/context.ts';
import { forbidden, validation } from '../../core/errors.ts';
import { allRows, getRow, type Database } from '../../db/database.ts';

// Parts the store of the expenses module shares between its files: rows, participants, the rights
// on own expenses and payments, and the changes the history shows (F7.19).

export type ExpenseRow = {
  id: string;
  weekend_id: string;
  seq: number;
  title: string;
  spent_on: string;
  amount: number;
  currency: string;
  category: string | null;
  program_item_id: string | null;
  created_by: string;
  created_at: string;
  updated_by: string;
  updated_at: string;
  version: number;
};

export type PaymentRow = {
  id: string;
  weekend_id: string;
  from_id: string;
  to_id: string;
  amount: number;
  paid_on: string;
  created_by: string;
};

export type Member = { participationId: string; name: string };

/** Participants of a weekend by person; payers, shares and payments refer to them (D5). */
export function membersOf(db: Database, weekendId: string): Map<string, Member> {
  return new Map(
    allRows<{ id: string; person_id: string; name: string }>(
      db,
      `SELECT pa.id, pa.person_id, p.name FROM participation pa JOIN person p ON p.id = pa.person_id
       WHERE pa.weekend_id = ?`,
      weekendId,
    ).map((row) => [row.person_id, { participationId: row.id, name: row.name }]),
  );
}

export function memberOf(members: Map<string, Member>, personId: string): Member {
  const member = members.get(personId);
  if (!member) {
    // The reason lets a device name it with a refused order (F10.8).
    throw validation('not_a_participant', `${personId} does not take part in the weekend`);
  }
  return member;
}

/** Own are what a person entered or paid; organizers change all (docs/02-spec.md, Users and access). */
export function mayChange(
  ctx: Context,
  role: WeekendRole | null,
  createdBy: string,
  payers: readonly string[],
): void {
  if (!mayChangeOwn(ctx.actor, role, createdBy, payers)) throw forbidden();
}

/** Payers of all expenses of a weekend, or of one of them, in their order (D3). */
export function readPayers(
  db: Database,
  weekendId: string,
  expenseId?: string,
): (ExpenseAmount & { expenseId: string })[] {
  return allRows<{ expense_id: string; person_id: string; amount: number }>(
    db,
    `SELECT ep.expense_id, pa.person_id, ep.amount FROM expense_payer ep
     JOIN participation pa ON pa.id = ep.participation_id
     JOIN expense e ON e.id = ep.expense_id
     WHERE e.weekend_id = ? ${expenseId ? 'AND ep.expense_id = ?' : ''} ORDER BY ep.position`,
    weekendId,
    ...(expenseId ? [expenseId] : []),
  ).map((row) => ({ expenseId: row.expense_id, personId: row.person_id, amount: row.amount }));
}

/** Shares of all expenses of a weekend, or of one of them, by person. */
export function readShares(
  db: Database,
  weekendId: string,
  expenseId?: string,
): (StoredShare & { expenseId: string })[] {
  return allRows<{
    expense_id: string;
    person_id: string;
    amount: number;
    manual: number;
    changed: number;
  }>(
    db,
    `SELECT es.expense_id, pa.person_id, es.amount, es.manual, es.changed FROM expense_share es
     JOIN participation pa ON pa.id = es.participation_id
     JOIN expense e ON e.id = es.expense_id
     WHERE e.weekend_id = ? ${expenseId ? 'AND es.expense_id = ?' : ''} ORDER BY pa.person_id`,
    weekendId,
    ...(expenseId ? [expenseId] : []),
  ).map((row) => ({
    expenseId: row.expense_id,
    personId: row.person_id,
    amount: row.amount,
    manual: row.manual === 1,
    changed: row.changed,
  }));
}

/** Own expenses are the ones a person entered or paid. */
export function mayChangeExpense(ctx: Context, role: WeekendRole | null, row: ExpenseRow): void {
  mayChange(
    ctx,
    role,
    row.created_by,
    readPayers(ctx.db, row.weekend_id, row.id).map((p) => p.personId),
  );
}

/** An expense or payment as the history shows it, one text per attribute (F7.19). */
export type Described = Record<string, string | null>;

/** Attributes whose text differs, for the entry in the history (F7.19). */
export function changesBetween(before: Described | null, after: Described | null): HistoryChange[] {
  const fields = Object.keys(after ?? before ?? {});
  return fields
    .filter((field) => (before?.[field] ?? null) !== (after?.[field] ?? null))
    .map((field) => ({ field, old: before?.[field] ?? null, new: after?.[field] ?? null }));
}

/**
 * Its entry «deleted» in the history, which nobody can delete (D7), marks a deleted expense or
 * payment; a change transferred later must not create it again (F10.9).
 */
export const wasDeleted = (
  db: Database,
  weekendId: string,
  subjectType: 'expense' | 'payment',
  id: string,
): boolean =>
  getRow<{ found: number }>(
    db,
    `SELECT 1 AS found FROM history_entry
     WHERE weekend_id = ? AND subject_type = ? AND subject_id = ? AND action = 'deleted'`,
    weekendId,
    subjectType,
    id,
  ) !== undefined;

/** Ids of the deleted payments of a weekend, out of the same entries (D7, `settlementPaymentId`). */
export const deletedPayments = (db: Database, weekendId: string): string[] =>
  allRows<{ subject_id: string }>(
    db,
    `SELECT DISTINCT subject_id FROM history_entry
     WHERE weekend_id = ? AND subject_type = 'payment' AND action = 'deleted'`,
    weekendId,
  ).map((row) => row.subject_id);
