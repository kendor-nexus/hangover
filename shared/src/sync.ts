import { z } from 'zod';
import {
  datesOverviewSchema,
  pollAnswerSchema,
  responsesOverviewSchema,
  setResponseSchema,
} from './poll.ts';
import {
  expenseInputSchema,
  expensesOverviewSchema,
  paymentFieldsSchema,
  receiptInputSchema,
  samePerson,
} from './expense.ts';
import { photoOverviewSchema } from './photos.ts';
import { programOverviewSchema } from './program.ts';
import { weekendDetailSchema } from './weekend.ts';

/**
 * Sync of the devices (docs/03-arch.md, Sync): the whole state of a weekend goes to the device,
 * changes come back as orders of a queue, each with an id made on the device (F10.3).
 */

/** Key of an order, a UUIDv7 made on the device, so a repeat is recognised (F10.3). */
const mutationIdSchema = z.uuid();

const order = <T extends string, P extends z.ZodType>(type: T, payload: P) =>
  z.object({
    id: mutationIdSchema,
    type: z.literal(type),
    /** Version of the weekend on the device when the change was made. */
    baseVersion: z.number().int().min(0),
    payload,
  });

/** Every kind of order with its content; a module adds its kinds here (N1). */
export const mutationSchema = z.discriminatedUnion('type', [
  // Own answer to a date proposal (F3.2).
  order('dates.answer', z.object({ optionId: z.string(), answer: pollAnswerSchema })),
  // Answer and note of a person, for oneself or by an organizer for others (F5.1).
  order('responses.response', setResponseSchema.extend({ personId: z.string() })),
  // Expense, new or changed, with the id made on the device (F7.1, F10.2, F10.5).
  order('expenses.expense', expenseInputSchema.safeExtend({ id: z.uuid() })),
  order('expenses.expense.delete', z.object({ id: z.string() })),
  // Receipt of an expense as picture in base64 (F7.18, F10.2).
  order('expenses.receipt', receiptInputSchema.extend({ id: z.uuid() })),
  order('expenses.receipt.delete', z.object({ id: z.string() })),
  // Payment, also a settlement payment ticked off (F7.13, F7.8).
  order('expenses.payment', paymentFieldsSchema.extend({ id: z.uuid() }).refine(...samePerson)),
  // Settlement payment ticked off, with the id `settlementPaymentId` gives it (F7.8, F7.20).
  order(
    'expenses.settle',
    paymentFieldsSchema
      .omit({ date: true })
      .extend({ id: z.uuid() })
      .refine(...samePerson),
  ),
  order('expenses.payment.delete', z.object({ id: z.string() })),
]);
export type Mutation = z.output<typeof mutationSchema>;
export type MutationInput = z.input<typeof mutationSchema>;
export type MutationType = Mutation['type'];
export type MutationPayload<T extends MutationType> = Extract<Mutation, { type: T }>['payload'];
export type MutationPayloadInput<T extends MutationType> = Extract<
  MutationInput,
  { type: T }
>['payload'];

export const mutationResultSchema = z.object({
  id: z.string(),
  /** Version of the weekend after the order. */
  version: z.number().int(),
  /** The id was known: only confirmed, nothing changed (F10.3). */
  duplicate: z.boolean(),
});
export type MutationResult = z.infer<typeof mutationResultSchema>;

/** Part of each module in the state of a weekend; a module adds its part here (N1). */
export const weekendModulesSchema = z.object({
  dates: datesOverviewSchema,
  responses: responsesOverviewSchema,
  program: programOverviewSchema,
  expenses: expensesOverviewSchema,
  photos: photoOverviewSchema,
});
export type WeekendModules = z.infer<typeof weekendModulesSchema>;

/** Whole state of a weekend; only the version if it is still the one the device has. */
export const weekendSnapshotSchema = z.object({
  version: z.number().int(),
  /** Stamp of the lists for all weekends, the categories (docs/03-arch.md, Sync). */
  lists: z.string().optional(),
  weekend: weekendDetailSchema.optional(),
  modules: weekendModulesSchema.optional(),
});
export type WeekendSnapshot = z.infer<typeof weekendSnapshotSchema>;
