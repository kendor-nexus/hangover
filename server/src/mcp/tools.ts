import {
  attendanceSchema,
  chooseImageSchema,
  commonsImageSchema,
  currencySchema,
  destinationInputSchema,
  expenseInputSchema,
  expenseUpdateSchema,
  paymentInputSchema,
  programItemInputSchema,
  rateInputSchema,
  shortlistFileSchema,
  templateQuerySchema,
  updateWeekendSchema,
  uuidv7,
} from '@hangover/shared';
import { z } from 'zod';
import type { ApiRequest } from './api.ts';

/** Tool of the MCP server: one call of the API, described by the schemas of `shared` (F11.2). */
export type Tool = {
  name: string;
  title: string;
  description: string;
  input: z.ZodRawShape;
  /** Changes nothing; read-only keys may call it (F11.3). */
  readOnly: boolean;
  request: (args: Record<string, unknown>) => ApiRequest;
};

function tool<S extends z.ZodRawShape>(definition: {
  name: string;
  title: string;
  description: string;
  input: S;
  readOnly: boolean;
  request: (args: z.output<z.ZodObject<S>>) => ApiRequest;
}): Tool {
  return definition as unknown as Tool;
}

const id = (what: string) => z.string().min(1).describe(what);
const weekendId = id('Id of the weekend, from list_weekends');
const itemId = id('Id of the program item, from get_program');
const weekend = (value: string) => `/api/weekends/${encodeURIComponent(value)}`;
const item = (w: string, i: string) => `${weekend(w)}/program/items/${encodeURIComponent(i)}`;
const expenses = (w: string, rest = '') => `${weekend(w)}/expenses${rest}`;
const expenseId = id('Id of the expense, from get_expenses');
const MONEY =
  'Amounts are whole numbers in the smallest unit of the currency: 12.50 CHF is 1250. Persons by their ids from get_weekend.';
/** Own id of a new entry, kept on a repeat, so a call whose answer got lost counts once (F10.3). */
const newId = (what: string) =>
  z
    .uuid()
    .optional()
    .describe(
      `Own UUID of the new ${what}. Repeating a call whose answer did not arrive, give the same one again; the ${what} is then entered only once. Without it every call enters a new ${what}.`,
    );
/** An entry through the queue of the API like an order of a device: a repeat is only confirmed. */
const order = (w: string, type: string, payload: { id: string }): ApiRequest => ({
  method: 'POST',
  url: `${weekend(w)}/mutations`,
  body: { id: payload.id, type, baseVersion: 0, payload },
});

/** All tools, by module (docs/03-arch.md, MCP). */
export const TOOLS: readonly Tool[] = [
  tool({
    name: 'whoami',
    title: 'Person of the key',
    description: 'The person this key acts for; every tool has her rights and sees what she sees.',
    input: {},
    readOnly: true,
    request: () => ({ method: 'GET', url: '/api/me' }),
  }),
  tool({
    name: 'list_weekends',
    title: 'Weekends',
    description:
      'Weekends the person takes part in (an administrator sees all), with dates, destination and state.',
    input: {},
    readOnly: true,
    request: () => ({ method: 'GET', url: '/api/weekends' }),
  }),
  tool({
    name: 'get_weekend',
    title: 'Weekend',
    description:
      'Title, dates, destination, state, flow settings, participants with roles and who still owes something in the current step.',
    input: { weekendId },
    readOnly: true,
    request: ({ weekendId }) => ({ method: 'GET', url: weekend(weekendId) }),
  }),
  tool({
    name: 'update_weekend',
    title: 'Change a weekend',
    description:
      'Changes the title or the flow of a step (in the app or outside); organizers only. Titles in the language the weekend already uses.',
    input: { weekendId, ...updateWeekendSchema.shape },
    readOnly: false,
    request: ({ weekendId, ...body }) => ({ method: 'PATCH', url: weekend(weekendId), body }),
  }),
  tool({
    name: 'list_persons',
    title: 'Persons',
    description: 'Persons the person may see: those of her weekends, all for organizers.',
    input: {},
    readOnly: true,
    request: () => ({ method: 'GET', url: '/api/persons' }),
  }),
  tool({
    name: 'get_date_poll',
    title: 'Date poll',
    description: 'Date proposals of a weekend with the answers of all participants.',
    input: { weekendId },
    readOnly: true,
    request: ({ weekendId }) => ({ method: 'GET', url: `${weekend(weekendId)}/dates` }),
  }),
  tool({
    name: 'get_responses',
    title: 'Confirmations',
    description: 'Yes, no or maybe of every participant with remarks, and the count per answer.',
    input: { weekendId },
    readOnly: true,
    request: ({ weekendId }) => ({ method: 'GET', url: `${weekend(weekendId)}/responses` }),
  }),
  tool({
    name: 'get_destination_finding',
    title: 'Destination finding',
    description:
      'Shortlist with profiles, the preview for organizers, rounds with results, the own ballot of the person only, and the decision.',
    input: { weekendId },
    readOnly: true,
    request: ({ weekendId }) => ({
      method: 'GET',
      url: `${weekend(weekendId)}/destination-finding`,
    }),
  }),
  tool({
    name: 'get_shortlist_template',
    title: 'Request for a shortlist',
    description:
      'The request whose answer is a shortlist in the JSON format of submit_shortlist, with the number of destinations wanted.',
    input: { weekendId, ...templateQuerySchema.partial().shape },
    readOnly: true,
    request: ({ weekendId, count }) => ({
      method: 'GET',
      url: `${weekend(weekendId)}/shortlist/template${count ? `?count=${count}` : ''}`,
    }),
  }),
  tool({
    name: 'submit_shortlist',
    title: 'Submit a shortlist',
    description:
      'Puts a shortlist into the preview of the destination finding, as if pasted in the app; an organizer checks and takes it there. Replaces an earlier preview. Organizers only. Texts in the language the weekend already uses.',
    input: { weekendId, shortlist: shortlistFileSchema },
    readOnly: false,
    request: ({ weekendId, shortlist }) => ({
      method: 'PUT',
      url: `${weekend(weekendId)}/shortlist/preview`,
      body: shortlist,
    }),
  }),
  tool({
    name: 'update_destination',
    title: 'Change a destination',
    description:
      'Replaces every attribute of a destination in the preview or the shortlist; organizers only.',
    input: {
      weekendId,
      destinationId: id('Id of the destination, from get_destination_finding'),
      destination: destinationInputSchema,
    },
    readOnly: false,
    request: ({ weekendId, destinationId, destination }) => ({
      method: 'PUT',
      url: `${weekend(weekendId)}/destinations/${encodeURIComponent(destinationId)}`,
      body: destination,
    }),
  }),
  tool({
    name: 'choose_destination_image',
    title: 'Choose a picture',
    description:
      'Chooses one of the pictures of a destination by its id from get_destination_finding, or none with null; organizers only.',
    input: {
      weekendId,
      destinationId: id('Id of the destination, from get_destination_finding'),
      ...chooseImageSchema.shape,
    },
    readOnly: false,
    request: ({ weekendId, destinationId, imageId }) => ({
      method: 'PUT',
      url: `${weekend(weekendId)}/destinations/${encodeURIComponent(destinationId)}/image`,
      body: { imageId },
    }),
  }),
  tool({
    name: 'set_commons_image',
    title: 'Picture from Wikimedia Commons',
    description:
      'Loads a picture of Wikimedia Commons, given by the page of its file (https://commons.wikimedia.org/wiki/File:…), with author and license as credit, and chooses it for the destination; organizers only.',
    input: {
      weekendId,
      destinationId: id('Id of the destination, from get_destination_finding'),
      ...commonsImageSchema.shape,
    },
    readOnly: false,
    request: ({ weekendId, destinationId, url }) => ({
      method: 'POST',
      url: `${weekend(weekendId)}/destinations/${encodeURIComponent(destinationId)}/images/commons`,
      body: { url },
    }),
  }),
  tool({
    name: 'get_program',
    title: 'Program',
    description:
      'Flights, hotels and excursions with times in UTC and the time zone of the place, sign-ups and the documents the person may read.',
    input: { weekendId },
    readOnly: true,
    request: ({ weekendId }) => ({ method: 'GET', url: `${weekend(weekendId)}/program` }),
  }),
  tool({
    name: 'add_program_item',
    title: 'Add to the program',
    description:
      'Adds a flight, hotel or excursion; times as UTC instants, the time zone is that of the place. Organizers only.',
    input: { weekendId, item: programItemInputSchema },
    readOnly: false,
    request: ({ weekendId, item: body }) => ({
      method: 'POST',
      url: `${weekend(weekendId)}/program/items`,
      body,
    }),
  }),
  tool({
    name: 'update_program_item',
    title: 'Change a program item',
    description: 'Replaces every attribute of an item of the program; organizers only.',
    input: { weekendId, itemId, item: programItemInputSchema },
    readOnly: false,
    request: ({ weekendId, itemId, item: body }) => ({
      method: 'PUT',
      url: item(weekendId, itemId),
      body,
    }),
  }),
  tool({
    name: 'delete_program_item',
    title: 'Delete a program item',
    description: 'Deletes an item with its sign-ups and documents; organizers only.',
    input: { weekendId, itemId },
    readOnly: false,
    request: ({ weekendId, itemId }) => ({ method: 'DELETE', url: item(weekendId, itemId) }),
  }),
  tool({
    name: 'get_expenses',
    title: 'Expenses',
    description: `Expenses with payers and shares, payments, rates, categories and the history of a weekend; entries through a key carry viaKey. Rates in francs per unit: rateBillionths exact in billionths (0.9412 is 941200000). ${MONEY}`,
    input: { weekendId },
    readOnly: true,
    request: ({ weekendId }) => ({ method: 'GET', url: expenses(weekendId) }),
  }),
  tool({
    name: 'get_settlement',
    title: 'Balances',
    description:
      'Balance of every person in rappen (positive: gets money back) and the fewest payments that settle them; currencies without a rate are listed apart.',
    input: { weekendId },
    readOnly: true,
    request: ({ weekendId }) => ({ method: 'GET', url: expenses(weekendId, '/settlement') }),
  }),
  tool({
    name: 'add_expense',
    title: 'Enter an expense',
    description: `Enters an expense and answers with its id. The first payer carries the rest, further payers give their amount; shares without amount split the rest evenly. Without a rate the server fetches the rate of the day for a foreign currency. Titles in the language the weekend already uses. ${MONEY}`,
    input: { weekendId, id: newId('expense'), expense: expenseInputSchema },
    readOnly: false,
    request: ({ weekendId, id, expense }) =>
      order(weekendId, 'expenses.expense', { ...expense, id: id ?? uuidv7() }),
  }),
  tool({
    name: 'update_expense',
    title: 'Change an expense',
    description: `Replaces the attributes of an expense; own ones, or any for organizers. Shares passed back as get_expenses gives them, or left out, stay as they are, and those set by hand scale with a new amount; programItemId null unlinks the excursion, left out it stays. ${MONEY}`,
    input: { weekendId, expenseId, expense: expenseUpdateSchema },
    readOnly: false,
    request: ({ weekendId, expenseId, expense }) => ({
      method: 'PUT',
      url: expenses(weekendId, `/items/${encodeURIComponent(expenseId)}`),
      body: expense,
    }),
  }),
  tool({
    name: 'delete_expense',
    title: 'Delete an expense',
    description: 'Deletes an expense with its receipts; own ones, or any for organizers.',
    input: { weekendId, expenseId },
    readOnly: false,
    request: ({ weekendId, expenseId }) => ({
      method: 'DELETE',
      url: expenses(weekendId, `/items/${encodeURIComponent(expenseId)}`),
    }),
  }),
  tool({
    name: 'add_payment',
    title: 'Enter a payment',
    description: `Enters money one person gave another, in francs, such as a settling payment, and answers with its id; without date it is today. ${MONEY}`,
    input: { weekendId, id: newId('payment'), payment: paymentInputSchema },
    readOnly: false,
    request: ({ weekendId, id, payment }) =>
      order(weekendId, 'expenses.payment', { ...payment, id: id ?? uuidv7() }),
  }),
  tool({
    name: 'delete_payment',
    title: 'Delete a payment',
    description: 'Deletes a payment; own ones, or any for organizers.',
    input: { weekendId, paymentId: id('Id of the payment, from get_expenses') },
    readOnly: false,
    request: ({ weekendId, paymentId }) => ({
      method: 'DELETE',
      url: expenses(weekendId, `/payments/${encodeURIComponent(paymentId)}`),
    }),
  }),
  tool({
    name: 'set_rate',
    title: 'Set a rate',
    description:
      'Sets the rate of a currency for the weekend as decimal text in francs per unit, at most nine decimals (0.9412 CHF per EUR is "0.9412"); organizers only. All expenses in it are converted anew.',
    input: { weekendId, currency: currencySchema, ...rateInputSchema.shape },
    readOnly: false,
    request: ({ weekendId, currency, rate }) => ({
      method: 'PUT',
      url: expenses(weekendId, `/rates/${currency}`),
      body: { rate },
    }),
  }),
  tool({
    name: 'set_attendance',
    title: 'Sign up for an excursion',
    description: 'Signs the person of the key up for an excursion or off it.',
    input: { weekendId, itemId, ...attendanceSchema.shape },
    readOnly: false,
    request: ({ weekendId, itemId, attending }) => ({
      method: 'PUT',
      url: `${item(weekendId, itemId)}/attendance`,
      body: { attending },
    }),
  }),
];
