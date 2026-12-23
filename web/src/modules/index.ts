import type { MutationType } from '@hangover/shared';
import type { LocalEffect, OrderText } from '../sync/local.ts';
import {
  deleteLocally,
  paymentDeleteLocally,
  paymentLocally,
  receiptDeleteLocally,
  receiptLocally,
  saveLocally,
  settleLocally,
} from './expenses/local.ts';
import {
  expenseDeleteText,
  expenseText,
  paymentDeleteText,
  paymentText,
  receiptDeleteText,
  receiptText,
  settleText,
} from './expenses/texts.ts';
import { answerLocally, answerText } from './dates/local.ts';
import { respondLocally, respondText } from './responses/local.ts';

/**
 * Local effect of every kind of order in the queue; the server side carries them out in the
 * module's `mutations` (docs/04-impl.md, Code conventions). A module adds its kinds here (N1).
 */
export const localEffects: { [T in MutationType]: LocalEffect<T> } = {
  'dates.answer': answerLocally,
  'responses.response': respondLocally,
  'expenses.expense': saveLocally,
  'expenses.expense.delete': deleteLocally,
  'expenses.receipt': receiptLocally,
  'expenses.receipt.delete': receiptDeleteLocally,
  'expenses.payment': paymentLocally,
  'expenses.payment.delete': paymentDeleteLocally,
  'expenses.settle': settleLocally,
};

/** Every kind of order in words, for refused ones (F10.8). A module adds its kinds here (N1). */
export const orderTexts: { [T in MutationType]: OrderText<T> } = {
  'dates.answer': answerText,
  'responses.response': respondText,
  'expenses.expense': expenseText,
  'expenses.expense.delete': expenseDeleteText,
  'expenses.receipt': receiptText,
  'expenses.receipt.delete': receiptDeleteText,
  'expenses.payment': paymentText,
  'expenses.payment.delete': paymentDeleteText,
  'expenses.settle': settleText,
};
