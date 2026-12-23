import {
  buildExpense,
  categoryKey,
  ExpenseError,
  type Expense,
  type ExpensesOverview,
  type WeekendModules,
} from '@hangover/shared';
import { localToday } from '../../format.ts';
import type { LocalEffect } from '../../sync/local.ts';

// What the orders of the module do to the local state until the server has them (F10.2, F10.3).
// The history follows with the state of the server.

/** Applies a change to the part of the module; a state from before the module has none. */
function change(
  modules: WeekendModules,
  update: (part: ExpensesOverview) => ExpensesOverview,
): WeekendModules {
  const part = modules.expenses as ExpensesOverview | undefined;
  return part ? { ...modules, expenses: update(part) } : modules;
}

/** Newest first, as the server lists them. */
const ordered = (expenses: Expense[]) =>
  expenses.sort((a, b) => (a.date === b.date ? b.seq - a.seq : a.date < b.date ? 1 : -1));

export const saveLocally: LocalEffect<'expenses.expense'> = (modules, { id, ...input }, me) =>
  change(modules, (part) => {
    const existing = part.expenses.find((e) => e.id === id);
    // The server gives the running number; until then the next one on the device.
    const seq = existing?.seq ?? Math.max(0, ...part.expenses.map((e) => e.seq)) + 1;
    let built: ReturnType<typeof buildExpense>;
    try {
      built = buildExpense(input, seq);
    } catch (error) {
      if (error instanceof ExpenseError) return part;
      throw error;
    }
    const expense: Expense = {
      id,
      seq,
      title: input.title,
      date: input.date,
      amount: input.amount,
      currency: input.currency,
      // A category of the weekend in another spelling is that category (F7.14).
      category:
        (input.category &&
          part.categories.find((c) => categoryKey(c) === categoryKey(input.category!))) ??
        input.category,
      programItemId:
        input.programItemId === undefined ? (existing?.programItemId ?? null) : input.programItemId,
      createdBy: existing?.createdBy ?? me,
      updatedAt: new Date().toISOString(),
      ...built,
      receipts: existing?.receipts ?? [],
    };
    const category = expense.category;
    return {
      ...part,
      categories:
        category && !part.categories.includes(category)
          ? [...part.categories, category]
          : part.categories,
      expenses: ordered([...part.expenses.filter((e) => e.id !== id), expense]),
    };
  });

export const deleteLocally: LocalEffect<'expenses.expense.delete'> = (modules, { id }) =>
  change(modules, (part) => ({ ...part, expenses: part.expenses.filter((e) => e.id !== id) }));

/** A receipt waiting in the queue has no checksum yet; the view takes its picture from the order. */
export const receiptLocally: LocalEffect<'expenses.receipt'> = (modules, { id, expenseId }) =>
  change(modules, (part) => ({
    ...part,
    expenses: part.expenses.map((e) =>
      e.id === expenseId && !e.receipts.some((r) => r.id === id)
        ? { ...e, receipts: [...e.receipts, { id, sha256: '' }] }
        : e,
    ),
  }));

export const receiptDeleteLocally: LocalEffect<'expenses.receipt.delete'> = (modules, { id }) =>
  change(modules, (part) => ({
    ...part,
    expenses: part.expenses.map((e) => ({
      ...e,
      receipts: e.receipts.filter((r) => r.id !== id),
    })),
  }));

export const paymentLocally: LocalEffect<'expenses.payment'> = (
  modules,
  { id, fromId, toId, amount, date },
  me,
) =>
  change(modules, (part) => {
    const existing = part.payments.find((p) => p.id === id);
    const payment = {
      id,
      fromId,
      toId,
      amount,
      date: date ?? existing?.date ?? localToday(),
      createdBy: existing?.createdBy ?? me,
    };
    return { ...part, payments: [payment, ...part.payments.filter((p) => p.id !== id)] };
  });

/** A ticked settlement payment; known on this device already, it stays as it is (F7.20). */
export const settleLocally: LocalEffect<'expenses.settle'> = (modules, payload, me) =>
  change(modules, (part) =>
    part.payments.some((p) => p.id === payload.id)
      ? part
      : {
          ...part,
          payments: [{ ...payload, date: localToday(), createdBy: me }, ...part.payments],
        },
  );

export const paymentDeleteLocally: LocalEffect<'expenses.payment.delete'> = (modules, { id }) =>
  change(modules, (part) => ({ ...part, payments: part.payments.filter((p) => p.id !== id) }));
