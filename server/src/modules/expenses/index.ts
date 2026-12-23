import { allRows } from '../../db/database.ts';
import type { ServerModule } from '../index.ts';
import { deleteExpense, saveExpense } from './expenses.ts';
import { getExpenses } from './overview.ts';
import { deletePayment, savePayment, settlePayment } from './payments.ts';
import { assertRatesComplete, fillRates, retryRates } from './rates.ts';
import { addReceipt, deleteReceipt } from './receipts.ts';
import { expenseRoutes } from './routes.ts';

/** Expenses (F7): expenses, receipts, payments, rates, balances and settlement. */
export const expenseModule: ServerModule = {
  name: 'expenses',
  routes: expenseRoutes,
  state: getExpenses,
  mutations: {
    'expenses.expense': (ctx, weekendId, { id, ...input }) =>
      saveExpense(ctx, weekendId, id, input, ctx),
    'expenses.expense.delete': (ctx, weekendId, { id }) => deleteExpense(ctx, weekendId, id),
    'expenses.receipt': (ctx, weekendId, { id, expenseId, data }) =>
      addReceipt(ctx, weekendId, id, expenseId, Buffer.from(data, 'base64')),
    'expenses.receipt.delete': (ctx, weekendId, { id }) => deleteReceipt(ctx, weekendId, id),
    'expenses.payment': (ctx, weekendId, { id, ...input }) =>
      savePayment(ctx, weekendId, id, input),
    'expenses.payment.delete': (ctx, weekendId, { id }) => deletePayment(ctx, weekendId, id),
    'expenses.settle': (ctx, weekendId, { id, ...input }) =>
      settlePayment(ctx, weekendId, id, input),
  },
  beforeClose: assertRatesComplete,
  // A new currency gets its rate before the device loads the state again (F7.6).
  afterMutation: async (ctx, weekendId, type) => {
    if (type === 'expenses.expense') await fillRates(ctx, weekendId);
  },
  everyMinute: retryRates,
  // Receipts keep their files; a deleted receipt leaves its file to the clean-up (N9).
  fileReferences: (db) =>
    allRows<{ sha256: string }>(db, 'SELECT file_sha256 AS sha256 FROM expense_receipt').map(
      (row) => row.sha256,
    ),
};
