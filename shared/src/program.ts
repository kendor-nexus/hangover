import { z } from 'zod';
import { addDays, dayOf, isTimeZone, zonedToUtc } from './dates.ts';
import { sniffImageType } from './images.ts';

// Program and documents (F6): items of a weekend by day in the time zone of their place, sign-ups
// and documents, and the rules that decide what is due and what is missing.

export const PROGRAM_KINDS = ['flight', 'hotel', 'excursion'] as const;
const programKindSchema = z.enum(PROGRAM_KINDS);
export type ProgramKind = z.infer<typeof programKindSchema>;

/** Kinds of file a document may have (F6.3, F6.6); the server decides by the start of the file. */
export const DOCUMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
const documentTypeSchema = z.enum(DOCUMENT_TYPES);
export type DocumentType = z.infer<typeof documentTypeSchema>;
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

export const DEFAULT_TIME_ZONE = 'Europe/Zurich';

const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((value) => value?.trim() || null);

/** Moment in UTC as the API takes and gives it: `2027-09-16T08:20:00.000Z`. */
const instantSchema = z.iso.datetime();

const itemFields = {
  kind: programKindSchema,
  title: z.string().trim().min(1).max(120),
  startsAt: instantSchema,
  endsAt: instantSchema.nullish().transform((value) => value ?? null),
  /** Time zone of the place; day and time of the item are read in it (F6.2). */
  timeZone: z.string().refine(isTimeZone, 'Unknown time zone').default(DEFAULT_TIME_ZONE),
  place: optionalText(200),
  flightNo: optionalText(20),
  bookingNo: optionalText(40),
  /** Estimated text or an amount with currency, without effect on the accounts. */
  cost: optionalText(60),
  note: optionalText(2000),
};

/** Item of the program as organizers enter it; the end lies not before the start. */
export const programItemInputSchema = z
  .object(itemFields)
  .refine((item) => item.endsAt === null || Date.parse(item.endsAt) >= Date.parse(item.startsAt), {
    message: 'The end must not lie before the start',
    path: ['endsAt'],
  });
export type ProgramItemInput = z.input<typeof programItemInputSchema>;

const programItemSchema = z.object({
  id: z.string(),
  kind: programKindSchema,
  title: z.string(),
  startsAt: z.string(),
  endsAt: z.string().nullable(),
  timeZone: z.string(),
  place: z.string().nullable(),
  flightNo: z.string().nullable(),
  bookingNo: z.string().nullable(),
  cost: z.string().nullable(),
  note: z.string().nullable(),
  /** Persons signed up for an excursion (F6.4); empty for flights and hotels. */
  attendees: z.array(z.string()),
});
export type ProgramItem = z.infer<typeof programItemSchema>;

const programDocumentSchema = z.object({
  id: z.string(),
  itemId: z.string(),
  /** The person the document is for; null means for all (F6.6). */
  personId: z.string().nullable(),
  title: z.string(),
  type: documentTypeSchema,
  /** Checksum of the file; the file lives under it on the server and on the device. */
  sha256: z.string(),
  size: z.number().int(),
  updatedAt: z.string(),
});
export type ProgramDocument = z.infer<typeof programDocumentSchema>;

/** Persons for whom an item still lacks a personal document, shown to organizers (F6.11). */
const programMissingSchema = z.object({
  itemId: z.string(),
  personIds: z.array(z.string()),
});
export type ProgramMissing = z.infer<typeof programMissingSchema>;

/** Part of the module in the state of a weekend, only what the person may read (F6.7). */
export const programOverviewSchema = z.object({
  items: z.array(programItemSchema),
  documents: z.array(programDocumentSchema),
  missing: z.array(programMissingSchema),
});
export type ProgramOverview = z.infer<typeof programOverviewSchema>;

export const attendanceSchema = z.object({ attending: z.boolean() });

/** Query of an upload: the body is the file itself. Without `personId` the document is for all. */
export const documentQuerySchema = z.object({
  title: z.string().trim().min(1).max(120),
  personId: z.string().optional(),
});

/** Kind of a file by its first bytes, null if it is none of the allowed ones. */
export function sniffDocumentType(bytes: Uint8Array): DocumentType | null {
  const image = sniffImageType(bytes);
  if (image) return image;
  // PDF readers accept the header within the first kilobyte.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  return head.includes('%PDF-') ? 'application/pdf' : null;
}

// --- days of the program ---

export type ProgramEntry = {
  item: ProgramItem;
  /** Moment the entry stands at: the start, or the end of a hotel stay (check-out). */
  at: string;
  edge: 'start' | 'end';
};
export type ProgramDay = { day: string; entries: ProgramEntry[] };

/**
 * Entries by day in the time zone of their place, in order of time; a hotel stay stands on the day
 * of arrival and on the day of departure (F6.2).
 */
export function programDays(items: readonly ProgramItem[]): ProgramDay[] {
  const days = new Map<string, ProgramEntry[]>();
  const add = (item: ProgramItem, at: string, edge: ProgramEntry['edge']) => {
    const day = dayOf(at, item.timeZone);
    days.set(day, [...(days.get(day) ?? []), { item, at, edge }]);
  };
  for (const item of items) {
    add(item, item.startsAt, 'start');
    if (item.kind === 'hotel' && item.endsAt) add(item, item.endsAt, 'end');
  }
  return [...days.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, entries]) => ({
      day,
      entries: entries.sort(
        (a, b) => Date.parse(a.at) - Date.parse(b.at) || a.item.title.localeCompare(b.item.title),
      ),
    }));
}

// --- what is due and what is missing ---

/** Personal documents of a person that are due: from the day before the item to its last day (F6.8). */
export function dueDocuments(
  program: ProgramOverview,
  personId: string,
  now: Date,
): { item: ProgramItem; document: ProgramDocument }[] {
  const due: { item: ProgramItem; document: ProgramDocument }[] = [];
  for (const document of program.documents) {
    if (document.personId !== personId) continue;
    const item = program.items.find((i) => i.id === document.itemId);
    if (!item) continue;
    if (item.kind === 'excursion' && !item.attendees.includes(personId)) continue;
    const first = dayOf(item.startsAt, item.timeZone);
    const last = dayOf(item.endsAt ?? item.startsAt, item.timeZone);
    const from = Date.parse(zonedToUtc(addDays(first, -1), '00:00', item.timeZone));
    const until = Date.parse(zonedToUtc(addDays(last, 1), '00:00', item.timeZone));
    if (now.getTime() >= from && now.getTime() < until) due.push({ item, document });
  }
  return due.sort(
    (a, b) =>
      Date.parse(a.item.startsAt) - Date.parse(b.item.startsAt) ||
      (a.document.id < b.document.id ? -1 : 1),
  );
}

/** Who still lacks a personal document: signed-up persons for an excursion, confirmed for the rest (F6.11). */
export function missingDocuments(
  items: readonly ProgramItem[],
  documents: readonly Pick<ProgramDocument, 'itemId' | 'personId'>[],
  confirmed: readonly string[],
): ProgramMissing[] {
  return items.flatMap((item) => {
    const expected = item.kind === 'excursion' ? item.attendees : confirmed;
    const has = new Set(documents.filter((d) => d.itemId === item.id).map((d) => d.personId));
    const personIds = expected.filter((id) => !has.has(id));
    return personIds.length ? [{ itemId: item.id, personIds }] : [];
  });
}
