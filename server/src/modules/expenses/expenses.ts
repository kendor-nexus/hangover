import {
  buildExpense,
  ExpenseError,
  expenseUpdateSchema,
  formatAmount,
  formatMoney,
  keepStoredShares,
  uuidv7,
  type ExpenseAmount,
  type StoredShare,
} from '@hangover/shared';
import type { z } from 'zod';
import type { Context } from '../../core/context.ts';
import { AppError, conflict, validation } from '../../core/errors.ts';
import { recordHistory } from '../../core/history.ts';
import { byName } from '../../core/persons.ts';
import { assertOpen, authorize, bumpVersion, versionOf } from '../../core/weekends.ts';
import { getRow, run, transaction } from '../../db/database.ts';
import { currentName, inList } from './categories.ts';
import {
  changesBetween,
  mayChange,
  mayChangeExpense,
  memberOf,
  membersOf,
  readPayers,
  readShares,
  wasDeleted,
  type Described,
  type ExpenseRow,
  type Member,
} from './common.ts';

// Store of the expenses module (F7, D3 to D7): expenses with payers and shares, and the categories
// of a weekend; receipts, payments, rates and the overview have files of their own. Every change
// writes the history in its transaction (F7.19).

/** Without shares a change keeps the stored ones (B11, F11.1); an order always has them. */
export type ExpenseData = z.output<typeof expenseUpdateSchema>;

/** A category off the list joins the weekend (F7.14); returns whether it was new there. */
function insertWeekendCategory(ctx: Context, weekendId: string, name: string): boolean {
  if (inList(ctx.db, name)) return false;
  const added = run(
    ctx.db,
    `INSERT OR IGNORE INTO expense_category (weekend_id, name, created_by, created_at)
     VALUES (?, ?, ?, ?)`,
    weekendId,
    name,
    ctx.actor.personId,
    ctx.now.toISOString(),
  );
  return added > 0;
}

/** An expense as the history shows it, one text per attribute (F7.19). */
function describeExpense(
  e: {
    title: string;
    date: string;
    amount: number;
    currency: string;
    category: string | null;
    payers: readonly ExpenseAmount[];
    shares: readonly StoredShare[];
  },
  members: Map<string, Member>,
): Described {
  const name = (id: string) => members.get(id)?.name ?? '?';
  const named = <T extends { personId: string }>(list: readonly T[]) =>
    [...list].sort((a, b) => byName(name(a.personId), name(b.personId)));
  const amount = (minor: number) => formatAmount(minor, e.currency, 'plain');
  return {
    title: e.title,
    amount: formatMoney(e.amount, e.currency, 'plain'),
    date: e.date,
    category: e.category,
    payers:
      e.payers.length === 1
        ? name(e.payers[0]!.personId)
        : e.payers.map((p) => `${name(p.personId)} ${amount(p.amount)}`).join(', '),
    shares: named(e.shares)
      .map((s) => (s.manual ? `${name(s.personId)} ${amount(s.amount)}` : name(s.personId)))
      .join(', '),
  };
}

/**
 * Enters or changes an expense (F7.1, F7.3, F7.10, F7.11). Shares and payers come out of
 * `buildExpense` (B8, B11, D3); shares a change passes back unchanged or leaves out are the stored
 * ones, those set by hand scaled to a new amount (B11, F11.1). A new category joins the weekend
 * (F7.14). An order from an older version that overwrites the change of another person leaves her
 * a notice (F10.5).
 */
export function saveExpense(
  ctx: Context,
  weekendId: string,
  id: string,
  input: ExpenseData,
  order?: { baseVersion: number },
): void {
  transaction(ctx.db, () => {
    const role = authorize(ctx, weekendId, 'expense.create');
    assertOpen(ctx.db, weekendId);
    const existing = getRow<ExpenseRow>(ctx.db, 'SELECT * FROM expense WHERE id = ?', id);
    if (existing && existing.weekend_id !== weekendId) throw conflict('The id is taken');
    // A change made before another person deleted it does not bring it back (F10.9).
    if (!existing && wasDeleted(ctx.db, weekendId, 'expense', id)) {
      throw conflict('The expense was deleted');
    }
    const members = membersOf(ctx.db, weekendId);
    const oldPayers = existing ? readPayers(ctx.db, weekendId, id) : [];
    const payerIds = oldPayers.map((p) => p.personId);
    if (existing) mayChange(ctx, role, existing.created_by, payerIds);
    const seq =
      existing?.seq ??
      getRow<{ n: number }>(
        ctx.db,
        'SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM expense WHERE weekend_id = ?',
        weekendId,
      )!.n;
    const oldShares = existing ? readShares(ctx.db, weekendId, id) : [];
    const shares = existing
      ? keepStoredShares(input, { amount: existing.amount, seq, shares: oldShares })
      : input.shares;
    if (!shares) throw validation('incomplete', 'A new expense needs its shares', 'shares');
    let built: ReturnType<typeof buildExpense>;
    try {
      built = buildExpense({ ...input, shares }, seq);
    } catch (error) {
      if (error instanceof ExpenseError) {
        // The message names the difference of the further payers (F7.12).
        throw new AppError(400, 'validation', error.message, { reason: error.code, shown: true });
      }
      throw error;
    }
    for (const p of [...built.payers, ...built.shares]) memberOf(members, p.personId);
    const category = input.category && currentName(ctx.db, weekendId, input.category);
    if (category) insertWeekendCategory(ctx, weekendId, category);
    const before = existing
      ? describeExpense(
          {
            title: existing.title,
            date: existing.spent_on,
            amount: existing.amount,
            currency: existing.currency,
            category: existing.category,
            payers: oldPayers,
            shares: oldShares,
          },
          members,
        )
      : null;
    bumpVersion(ctx.db, weekendId);
    const version = versionOf(ctx.db, weekendId);
    const now = ctx.now.toISOString();
    const me = ctx.actor.personId;
    if (existing) {
      run(
        ctx.db,
        `UPDATE expense SET title = ?, spent_on = ?, amount = ?, currency = ?, category = ?,
           program_item_id = ?, updated_by = ?, updated_at = ?, version = ?
         WHERE id = ?`,
        input.title,
        input.date,
        input.amount,
        input.currency,
        category,
        // Null unlinks the excursion, a change without it keeps the link (F6.5).
        input.programItemId === undefined ? existing.program_item_id : input.programItemId,
        me,
        now,
        version,
        id,
      );
      run(ctx.db, 'DELETE FROM expense_payer WHERE expense_id = ?', id);
      run(ctx.db, 'DELETE FROM expense_share WHERE expense_id = ?', id);
    } else {
      run(
        ctx.db,
        `INSERT INTO expense (id, weekend_id, seq, title, spent_on, amount, currency, category,
           program_item_id, created_by, created_at, updated_by, updated_at, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        weekendId,
        seq,
        input.title,
        input.date,
        input.amount,
        input.currency,
        category,
        input.programItemId ?? null,
        me,
        now,
        me,
        now,
        version,
      );
    }
    built.payers.forEach((p, position) =>
      run(
        ctx.db,
        `INSERT INTO expense_payer (expense_id, participation_id, position, amount)
         VALUES (?, ?, ?, ?)`,
        id,
        memberOf(members, p.personId).participationId,
        position,
        p.amount,
      ),
    );
    for (const s of built.shares) {
      run(
        ctx.db,
        `INSERT INTO expense_share (expense_id, participation_id, amount, manual, changed)
         VALUES (?, ?, ?, ?, ?)`,
        id,
        memberOf(members, s.personId).participationId,
        s.amount,
        s.manual ? 1 : 0,
        s.changed,
      );
    }
    const after = describeExpense({ ...input, ...built }, members);
    const changes = before ? changesBetween(before, after) : [];
    if (!existing || changes.length > 0) {
      recordHistory(ctx, {
        weekendId,
        action: existing ? 'updated' : 'created',
        subjectType: 'expense',
        subjectId: id,
        subjectLabel: input.title,
        changes,
      });
    }
    // Another person changed it after the version this order was made on: hers is overwritten.
    if (
      existing &&
      order &&
      existing.version > order.baseVersion &&
      existing.updated_by !== me &&
      changes.length > 0
    ) {
      run(
        ctx.db,
        `INSERT INTO expense_notice (id, weekend_id, person_id, expense_id, title, by_person, at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        uuidv7(ctx.now.getTime()),
        weekendId,
        existing.updated_by,
        id,
        input.title,
        me,
        now,
      );
    }
  });
}

/** Deletes an expense with its payers, shares and receipts; an unknown one is gone already. */
export function deleteExpense(ctx: Context, weekendId: string, id: string): void {
  transaction(ctx.db, () => {
    const role = authorize(ctx, weekendId, 'expense.create');
    assertOpen(ctx.db, weekendId);
    const row = getRow<ExpenseRow>(
      ctx.db,
      'SELECT * FROM expense WHERE id = ? AND weekend_id = ?',
      id,
      weekendId,
    );
    if (!row) return;
    mayChangeExpense(ctx, role, row);
    run(ctx.db, 'DELETE FROM expense WHERE id = ?', id);
    recordHistory(ctx, {
      weekendId,
      action: 'deleted',
      subjectType: 'expense',
      subjectId: id,
      subjectLabel: row.title,
    });
    bumpVersion(ctx.db, weekendId);
  });
}

/**
 * Adds a category to the weekend for all its participants (F7.14); a name that matches an existing
 * category in any spelling is that category.
 */
export function addCategory(ctx: Context, weekendId: string, name: string): void {
  transaction(ctx.db, () => {
    authorize(ctx, weekendId, 'expense.create');
    assertOpen(ctx.db, weekendId);
    const current = currentName(ctx.db, weekendId, name);
    if (insertWeekendCategory(ctx, weekendId, current)) bumpVersion(ctx.db, weekendId);
  });
}
