import { formatAmount, formatDate, formatMoney } from '@hangover/shared';
import { texts } from '../../i18n/index.tsx';
import type { OrderText } from '../../sync/local.ts';

// Orders of the module in words, for a refused one the person can still read and copy (F10.8).

export const expenseText: OrderText<'expenses.expense'> = (e, name) => {
  const t = texts().expenses.orders;
  const amount = (minor: number) => formatAmount(minor, e.currency);
  const [first, ...further] = e.payers;
  const payers = further.length
    ? `${name(first!.personId)} (${t.rest}), ${further.map((p) => `${name(p.personId)} ${amount(p.amount ?? 0)}`).join(', ')}`
    : name(first!.personId);
  const shares = e.shares
    .map((s) =>
      s.amount === undefined ? name(s.personId) : `${name(s.personId)} ${amount(s.amount)}`,
    )
    .join(', ');
  return {
    title: t.expense(e.title),
    lines: [
      `${t.amount}: ${formatMoney(e.amount, e.currency)}`,
      `${t.date}: ${formatDate(e.date)}`,
      ...(e.category ? [`${t.category}: ${e.category}`] : []),
      `${t.paidBy}: ${payers}`,
      `${t.for}: ${shares}`,
    ],
  };
};

export const expenseDeleteText: OrderText<'expenses.expense.delete'> = () => ({
  title: texts().expenses.orders.deleteExpense,
  lines: [],
});

export const receiptText: OrderText<'expenses.receipt'> = (r) => ({
  title: texts().expenses.orders.receipt,
  lines: [],
  picture: `data:${r.type};base64,${r.data}`,
});

export const receiptDeleteText: OrderText<'expenses.receipt.delete'> = () => ({
  title: texts().expenses.orders.deleteReceipt,
  lines: [],
});

export const paymentText: OrderText<'expenses.payment'> = (p, name) => ({
  title: texts().expenses.orders.payment(name(p.fromId), name(p.toId)),
  lines: [
    `${texts().expenses.orders.amount}: ${formatMoney(p.amount)}`,
    ...(p.date ? [`${texts().expenses.orders.date}: ${formatDate(p.date)}`] : []),
  ],
});

export const paymentDeleteText: OrderText<'expenses.payment.delete'> = () => ({
  title: texts().expenses.orders.deletePayment,
  lines: [],
});

export const settleText: OrderText<'expenses.settle'> = (p, name) => ({
  title: texts().expenses.orders.settle(name(p.fromId), name(p.toId)),
  lines: [`${texts().expenses.orders.amount}: ${formatMoney(p.amount)}`],
});
