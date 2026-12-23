import { z } from 'zod';

/** Entry of the history: who changed what when, never changed or deleted (D7). */
const historyActionSchema = z.enum(['created', 'updated', 'deleted']);

/** One changed attribute with old and new value as shown (F7.19). */
const historyChangeSchema = z.object({
  field: z.string(),
  old: z.string().nullable(),
  new: z.string().nullable(),
});

export const historyEntrySchema = z.object({
  id: z.string(),
  at: z.string(),
  personId: z.string(),
  personName: z.string(),
  action: historyActionSchema,
  /** Kind of the subject, such as expense, payment or rate; set by the module. */
  subjectType: z.string(),
  subjectId: z.string(),
  /** Name of the subject at the time of the change, kept when it is deleted later. */
  subjectLabel: z.string(),
  changes: z.array(historyChangeSchema),
  /** Change came through a key of an AI (F11.6). */
  viaKey: z.boolean(),
});
export type HistoryEntry = z.infer<typeof historyEntrySchema>;
export type HistoryChange = z.infer<typeof historyChangeSchema>;
