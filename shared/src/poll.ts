import { z } from 'zod';
import { isoDateSchema } from './weekend.ts';

/** Answer to a date proposal: yes, if needed, no (F3.2). */
export const pollAnswerSchema = z.enum(['yes', 'ifneeded', 'no']);
export type PollAnswer = z.infer<typeof pollAnswerSchema>;

/** Answer of a person to the weekend: yes, no, maybe (F5.1). */
const responseAnswerSchema = z.enum(['yes', 'maybe', 'no']);
export type ResponseAnswer = z.infer<typeof responseAnswerSchema>;

/** Answer of the poll for the fixed proposal as response: «If needed» becomes maybe (F5.3). */
export function responseFromPoll(answer: PollAnswer): ResponseAnswer {
  return answer === 'ifneeded' ? 'maybe' : answer;
}

/** Both dates, the end not before the start (docs/02-spec.md, Data catalog). */
export const dateRangeSchema = z
  .object({ startsOn: isoDateSchema, endsOn: isoDateSchema })
  .refine((r) => r.endsOn >= r.startsOn, {
    message: 'The end must not lie before the start',
    path: ['endsOn'],
  });
export type DateRange = z.infer<typeof dateRangeSchema>;

const dateOptionSchema = z.object({
  id: z.string(),
  startsOn: isoDateSchema,
  endsOn: isoDateSchema,
  /** Answers of all participants who gave one (F3.4). */
  answers: z.array(z.object({ personId: z.string(), answer: pollAnswerSchema })),
});
export type DateOption = z.infer<typeof dateOptionSchema>;

export const datesOverviewSchema = z.object({
  options: z.array(dateOptionSchema),
  /** The proposal that was fixed, null while the poll runs or if the date came from outside. */
  chosenId: z.string().nullable(),
  /** Who unfixed the date and on which day (YYYY-MM-DD in TZ), until a date is fixed again (F3.6). */
  unfixed: z.object({ by: z.string(), on: isoDateSchema }).nullable().default(null),
});
export type DatesOverview = z.infer<typeof datesOverviewSchema>;

export const fixDateSchema = z.object({ optionId: z.string() });
export const pollAnswerBodySchema = z.object({ answer: pollAnswerSchema });

const responseEntrySchema = z.object({
  personId: z.string(),
  name: z.string(),
  answer: responseAnswerSchema.nullable(),
  note: z.string().nullable(),
});
export type ResponseEntry = z.infer<typeof responseEntrySchema>;

const responseCountsSchema = z.object({
  yes: z.number().int(),
  maybe: z.number().int(),
  no: z.number().int(),
  open: z.number().int(),
});
export type ResponseCounts = z.infer<typeof responseCountsSchema>;

export const responsesOverviewSchema = z.object({
  responses: z.array(responseEntrySchema),
  counts: responseCountsSchema,
});
export type ResponsesOverview = z.infer<typeof responsesOverviewSchema>;

/** Fields left out stay as they are; `null` clears the answer or the note. */
export const setResponseSchema = z.object({
  answer: responseAnswerSchema.nullable().optional(),
  note: z
    .string()
    .trim()
    .max(500)
    .transform((n) => n || null)
    .nullable()
    .optional(),
});
export type SetResponse = z.infer<typeof setResponseSchema>;

/** Number of persons per answer (F5.2). */
export function countResponses(
  entries: readonly { answer: ResponseAnswer | null }[],
): ResponseCounts {
  const counts: ResponseCounts = { yes: 0, maybe: 0, no: 0, open: 0 };
  for (const entry of entries) counts[entry.answer ?? 'open']++;
  return counts;
}
