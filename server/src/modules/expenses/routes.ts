import {
  categoryInputSchema,
  categoryListSchema,
  categoryOrderSchema,
  categoryPatchSchema,
  currencySchema,
  expenseUpdateSchema,
  expensesOverviewSchema,
  isoDateSchema,
  ledger,
  type Lang,
  MAX_RECEIPT_BYTES,
  paymentInputSchema,
  parseRate,
  rateInputSchema,
  RECEIPT_TYPES,
  settlementSchema,
  uuidv7,
} from '@hangover/shared';
import type { FastifyError, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Context } from '../../core/context.ts';
import {
  acceptRaw,
  contextOf,
  errorHandler,
  rawBody,
  requestLang,
  sendFile,
  weekendParams,
  type ZodTypeProvider,
} from '../../core/http.ts';
import { getWeekend } from '../../core/weekends.ts';
import { addCategory, deleteExpense, saveExpense } from './expenses.ts';
import {
  addListCategory,
  changeCategory,
  listCategories,
  orderCategories,
  removeCategory,
} from './categories.ts';
import { documentName, exportPdf, exportXlsx, type ExportData } from './export.ts';
import { dismissNotice, getExpenses, participantsOf, settlementOf } from './overview.ts';
import { deletePayment, savePayment } from './payments.ts';
import { fillRates, setRate, suggestRate } from './rates.ts';
import { addReceipt, deleteReceipt, readReceipt } from './receipts.ts';

/** Language of the settlement; without it the header Accept-Language decides (F12.4). */
const exportQuery = z.object({ lang: z.enum(['en', 'de']).optional() });
const expenseParams = weekendParams.extend({ expenseId: z.uuid() });
const receiptParams = weekendParams.extend({ receiptId: z.string() });
const paymentParams = weekendParams.extend({ paymentId: z.uuid() });
const rateParams = weekendParams.extend({ currency: currencySchema });
const noticeParams = weekendParams.extend({ noticeId: z.string() });
const overview = { 200: expensesOverviewSchema };

/** Download of the export: an ASCII name for old clients, the title itself in UTF-8. */
function attachment(title: string, extension: string, lang: Lang): string {
  const name = `${documentName(lang)} ${title}.${extension}`;
  const ascii = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w.-]+/g, '-');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** Expenses, receipts, payments, rates, settlement and export (F7, F11.1). */
export const expenseRoutes: FastifyPluginAsync = async (base) => {
  const app = base.withTypeProvider<ZodTypeProvider>();
  // The parser takes a little more than the limit, so addReceipt refuses a receipt over 2.5 MB
  // with its reason; whatever is larger still names the reason instead of a bare 413 (F7.18).
  acceptRaw(app, RECEIPT_TYPES, MAX_RECEIPT_BYTES + 64 * 1024);
  app.setErrorHandler((error: FastifyError, request, reply) =>
    error.code === 'FST_ERR_CTP_BODY_TOO_LARGE'
      ? reply.code(400).send({ error: 'validation', reason: 'too_large', field: 'file' })
      : errorHandler(error, request, reply),
  );

  app.get(
    '/weekends/:weekendId/expenses',
    {
      config: {
        summary: 'Expenses, payments, rates, categories, history and own notices of a weekend (F7)',
      },
      schema: { params: weekendParams, response: overview },
    },
    async (request) => getExpenses(contextOf(request), request.params.weekendId),
  );

  app.put(
    '/weekends/:weekendId/expenses/items/:expenseId',
    {
      config: {
        summary:
          'Enters or changes an expense; the first payer carries the rest, shares without amount split the rest evenly (F7.1, F7.3, F7.11). A change that passes the shares back unchanged or leaves them out keeps them, those set by hand scaled to a new amount (B11); programItemId null unlinks the excursion, without it the link stays (F6.5)',
      },
      schema: { params: expenseParams, body: expenseUpdateSchema, response: overview },
    },
    async (request) => {
      const ctx = contextOf(request);
      const { weekendId, expenseId } = request.params;
      saveExpense(ctx, weekendId, expenseId, request.body);
      await fillRates(ctx, weekendId).catch((error: unknown) =>
        request.log.error({ err: error }, 'rates could not be fetched'),
      );
      return getExpenses(ctx, weekendId);
    },
  );

  app.delete(
    '/weekends/:weekendId/expenses/items/:expenseId',
    {
      config: { summary: 'Deletes an expense with its receipts (F7.1)' },
      schema: { params: expenseParams, response: overview },
    },
    async (request) => {
      const ctx = contextOf(request);
      deleteExpense(ctx, request.params.weekendId, request.params.expenseId);
      return getExpenses(ctx, request.params.weekendId);
    },
  );

  app.post(
    '/weekends/:weekendId/expenses/items/:expenseId/receipts',
    {
      config: {
        summary: 'Receipt of an expense as JPEG, PNG or WebP, up to 2.5 MB (F7.18)',
        binary: 'request',
      },
      schema: {
        params: expenseParams,
        querystring: z.object({ receiptId: z.uuid().optional() }),
        response: { 201: expensesOverviewSchema },
      },
    },
    async (request, reply) => {
      const ctx = contextOf(request);
      const { weekendId, expenseId } = request.params;
      const id = request.query.receiptId ?? uuidv7(ctx.now.getTime());
      const bytes = rawBody(request.body, RECEIPT_TYPES.join(', '));
      addReceipt(ctx, weekendId, id, expenseId, bytes);
      return reply.code(201).send(getExpenses(ctx, weekendId));
    },
  );

  app.delete(
    '/weekends/:weekendId/expenses/receipts/:receiptId',
    {
      config: { summary: 'Deletes a receipt (F7.18)' },
      schema: { params: receiptParams, response: overview },
    },
    async (request) => {
      const ctx = contextOf(request);
      deleteReceipt(ctx, request.params.weekendId, request.params.receiptId);
      return getExpenses(ctx, request.params.weekendId);
    },
  );

  app.get(
    '/weekends/:weekendId/expenses/receipts/:receiptId/file',
    {
      config: { summary: 'Picture of a receipt (F7.18)', binary: 'response' },
      schema: { params: receiptParams },
    },
    async (request, reply) =>
      sendFile(
        reply,
        readReceipt(contextOf(request), request.params.weekendId, request.params.receiptId),
      ),
  );

  app.put(
    '/weekends/:weekendId/expenses/payments/:paymentId',
    {
      config: {
        summary: 'Enters or changes a payment between two persons in francs (F7.13, F7.8)',
      },
      schema: { params: paymentParams, body: paymentInputSchema, response: overview },
    },
    async (request) => {
      const ctx = contextOf(request);
      const { weekendId, paymentId } = request.params;
      savePayment(ctx, weekendId, paymentId, request.body);
      return getExpenses(ctx, weekendId);
    },
  );

  app.delete(
    '/weekends/:weekendId/expenses/payments/:paymentId',
    {
      config: { summary: 'Deletes a payment (F7.13, F7.8)' },
      schema: { params: paymentParams, response: overview },
    },
    async (request) => {
      const ctx = contextOf(request);
      deletePayment(ctx, request.params.weekendId, request.params.paymentId);
      return getExpenses(ctx, request.params.weekendId);
    },
  );

  app.put(
    '/weekends/:weekendId/expenses/rates/:currency',
    {
      config: {
        summary:
          'Rate of a currency as decimal text in francs per unit, such as "0.9412", at most nine decimals; organizers only, converts all its expenses (F7.6, F7.7)',
      },
      schema: { params: rateParams, body: rateInputSchema, response: overview },
    },
    async (request) => {
      const ctx = contextOf(request);
      const { weekendId, currency } = request.params;
      setRate(ctx, weekendId, currency, parseRate(request.body.rate)!);
      return getExpenses(ctx, weekendId);
    },
  );

  app.get(
    '/weekends/:weekendId/expenses/rates/:currency/suggestion',
    {
      config: {
        summary:
          'Rate of the exchange service for a day, rateBillionths in billionths of a franc per unit, today without date; 404 if it knows none (F7.6)',
      },
      schema: {
        params: rateParams,
        querystring: z.object({ date: isoDateSchema.optional() }),
        response: {
          200: z.object({ rateBillionths: z.number(), date: z.string() }),
        },
      },
    },
    async (request) => {
      const { weekendId, currency } = request.params;
      return suggestRate(contextOf(request), weekendId, currency, request.query.date);
    },
  );

  app.post(
    '/weekends/:weekendId/expenses/categories',
    {
      config: { summary: 'Adds a category for all participants of the weekend (F7.14)' },
      schema: { params: weekendParams, body: categoryInputSchema, response: overview },
    },
    async (request) => {
      const ctx = contextOf(request);
      addCategory(ctx, request.params.weekendId, request.body.name);
      return getExpenses(ctx, request.params.weekendId);
    },
  );

  // The list of categories for all weekends; only the administrator, also through their key (F7.22, F11.1).
  const list = { 200: categoryListSchema };
  const categoryParams = z.object({ categoryId: z.string() });
  app.get(
    '/expense-categories',
    {
      config: { summary: 'List of categories for all weekends (F7.22)' },
      schema: { response: list },
    },
    async (request) => ({ categories: listCategories(contextOf(request)) }),
  );
  app.post(
    '/expense-categories',
    {
      config: { summary: 'Adds a category at the end of the list (F7.22)' },
      schema: { body: categoryInputSchema, response: list },
    },
    async (request) => ({
      categories: addListCategory(contextOf(request), request.body.name),
    }),
  );
  app.put(
    '/expense-categories/order',
    {
      config: {
        summary: 'Sets the order of the list, every identifier once (F7.22)',
      },
      schema: { body: categoryOrderSchema, response: list },
    },
    async (request) => ({
      categories: orderCategories(contextOf(request), request.body.ids),
    }),
  );
  app.patch(
    '/expense-categories/:categoryId',
    {
      config: {
        summary: 'Renames a category, also in all expenses, or hides or shows it (F7.22)',
      },
      schema: { params: categoryParams, body: categoryPatchSchema, response: list },
    },
    async (request) => ({
      categories: changeCategory(contextOf(request), request.params.categoryId, request.body),
    }),
  );
  app.delete(
    '/expense-categories/:categoryId',
    {
      config: { summary: 'Removes a category no expense uses (F7.22)' },
      schema: { params: categoryParams, response: list },
    },
    async (request) => ({
      categories: removeCategory(contextOf(request), request.params.categoryId),
    }),
  );

  app.delete(
    '/weekends/:weekendId/expenses/notices/:noticeId',
    {
      config: { summary: 'Closes an own notice of an overwritten change (F10.5)' },
      schema: { params: noticeParams, response: overview },
    },
    async (request) => {
      const ctx = contextOf(request);
      dismissNotice(ctx, request.params.weekendId, request.params.noticeId);
      return getExpenses(ctx, request.params.weekendId);
    },
  );

  app.get(
    '/weekends/:weekendId/expenses/settlement',
    {
      config: {
        summary: 'Balances and the fewest payments that settle them, in francs (F7.2, B9, B10)',
      },
      schema: { params: weekendParams, response: { 200: settlementSchema } },
    },
    async (request) => settlementOf(contextOf(request), request.params.weekendId),
  );

  const exportData = (ctx: Context, weekendId: string, lang: Lang): ExportData => {
    const weekend = getWeekend(ctx, weekendId);
    const view = getExpenses(ctx, weekendId);
    const persons = participantsOf(ctx.db, weekendId);
    return {
      lang,
      title: weekend.title,
      today: ctx.today,
      persons,
      overview: view,
      ledger: ledger(view, persons),
    };
  };

  app.get(
    '/weekends/:weekendId/expenses/export.pdf',
    {
      config: {
        summary: 'Settlement as PDF: amounts per expense and person, balances, payments (F7.17)',
        binary: 'response',
      },
      schema: { params: weekendParams, querystring: exportQuery },
    },
    async (request, reply) => {
      const data = exportData(
        contextOf(request),
        request.params.weekendId,
        requestLang(request, request.query.lang),
      );
      return reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', attachment(data.title, 'pdf', data.lang))
        .send(await exportPdf(data));
    },
  );

  app.get(
    '/weekends/:weekendId/expenses/export.xlsx',
    {
      config: {
        summary: 'Settlement as Excel file with the same content as the PDF (F7.17)',
        binary: 'response',
      },
      schema: { params: weekendParams, querystring: exportQuery },
    },
    async (request, reply) => {
      const data = exportData(
        contextOf(request),
        request.params.weekendId,
        requestLang(request, request.query.lang),
      );
      return reply
        .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('content-disposition', attachment(data.title, 'xlsx', data.lang))
        .send(await exportXlsx(data));
    },
  );
};
