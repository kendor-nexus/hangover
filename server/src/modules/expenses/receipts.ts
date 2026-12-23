import { MAX_RECEIPT_BYTES, sniffDocumentType } from '@hangover/shared';
import type { Context } from '../../core/context.ts';
import { conflict, invalid, notFound, validation } from '../../core/errors.ts';
import { recordHistory } from '../../core/history.ts';
import { assertOpen, authorize, bumpVersion } from '../../core/weekends.ts';
import { getRow, run, transaction, type Database } from '../../db/database.ts';
import { mayChangeExpense, type ExpenseRow } from './common.ts';

// Receipts of expenses (F7.18); the history notes how many an expense has (F7.19).

const receiptCount = (db: Database, expenseId: string) =>
  getRow<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM expense_receipt WHERE expense_id = ?',
    expenseId,
  )!.n;

function expenseIn(ctx: Context, weekendId: string, expenseId: string): ExpenseRow {
  const row = getRow<ExpenseRow>(
    ctx.db,
    'SELECT * FROM expense WHERE id = ? AND weekend_id = ?',
    expenseId,
    weekendId,
  );
  if (!row) throw notFound('Expense');
  return row;
}

function recordReceipts(ctx: Context, weekendId: string, row: ExpenseRow, before: number): void {
  recordHistory(ctx, {
    weekendId,
    action: 'updated',
    subjectType: 'expense',
    subjectId: row.id,
    subjectLabel: row.title,
    changes: [
      { field: 'receipts', old: String(before), new: String(receiptCount(ctx.db, row.id)) },
    ],
  });
  bumpVersion(ctx.db, weekendId);
}

/** Adds a receipt, a picture by its first bytes (F7.18); the same id again changes nothing. */
export function addReceipt(
  ctx: Context,
  weekendId: string,
  id: string,
  expenseId: string,
  bytes: Uint8Array,
): void {
  transaction(ctx.db, () => {
    const role = authorize(ctx, weekendId, 'expense.create');
    assertOpen(ctx.db, weekendId);
    const row = expenseIn(ctx, weekendId, expenseId);
    mayChangeExpense(ctx, role, row);
    const known = getRow<{ expense_id: string }>(
      ctx.db,
      'SELECT expense_id FROM expense_receipt WHERE id = ?',
      id,
    );
    if (known) {
      if (known.expense_id !== expenseId) throw conflict('The id is taken');
      return;
    }
    const type = sniffDocumentType(bytes);
    if (!type || type === 'application/pdf') throw invalid('A receipt is a picture');
    if (bytes.length > MAX_RECEIPT_BYTES) {
      throw validation('too_large', 'The receipt is larger than 2.5 MB', 'file');
    }
    const before = receiptCount(ctx.db, expenseId);
    const sha256 = ctx.files.put(ctx.db, bytes, type, ctx.now);
    run(
      ctx.db,
      `INSERT INTO expense_receipt (id, expense_id, file_sha256, created_by, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      id,
      expenseId,
      sha256,
      ctx.actor.personId,
      ctx.now.toISOString(),
    );
    recordReceipts(ctx, weekendId, row, before);
  });
}

export function deleteReceipt(ctx: Context, weekendId: string, id: string): void {
  transaction(ctx.db, () => {
    const role = authorize(ctx, weekendId, 'expense.create');
    assertOpen(ctx.db, weekendId);
    const receipt = getRow<{ expense_id: string }>(
      ctx.db,
      `SELECT r.expense_id FROM expense_receipt r JOIN expense e ON e.id = r.expense_id
       WHERE r.id = ? AND e.weekend_id = ?`,
      id,
      weekendId,
    );
    if (!receipt) return;
    const row = expenseIn(ctx, weekendId, receipt.expense_id);
    mayChangeExpense(ctx, role, row);
    const before = receiptCount(ctx.db, row.id);
    run(ctx.db, 'DELETE FROM expense_receipt WHERE id = ?', id);
    recordReceipts(ctx, weekendId, row, before);
  });
}

/** Picture of a receipt for everybody who may read the weekend (F7.18). */
export function readReceipt(ctx: Context, weekendId: string, id: string) {
  authorize(ctx, weekendId, 'weekend.read');
  const row = getRow<{ file_sha256: string }>(
    ctx.db,
    `SELECT r.file_sha256 FROM expense_receipt r JOIN expense e ON e.id = r.expense_id
     WHERE r.id = ? AND e.weekend_id = ?`,
    id,
    weekendId,
  );
  if (!row) throw notFound('Receipt');
  return ctx.files.read(ctx.db, row.file_sha256);
}
