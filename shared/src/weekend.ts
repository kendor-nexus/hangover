import { z } from 'zod';
import { formatDate } from './dates.ts';
import { currentLang, type Lang } from './i18n.ts';
import { sharedTexts } from './texts.ts';

/** States of the state model Weekend (docs/02-spec.md, State models), derived, never stored. */
const WEEKEND_STATES = [
  'dates',
  'responses',
  'destination',
  'organisation',
  'underway',
  'settlement',
  'archive',
] as const;
export type WeekendState = (typeof WEEKEND_STATES)[number];

/** Six steps of the overview: dates, responses, destination, trip, weekend, settlement; archive is past them. */
export const STEP_OF_STATE: Record<WeekendState, number> = {
  dates: 0,
  responses: 1,
  destination: 2,
  organisation: 3,
  underway: 4,
  settlement: 5,
  archive: 6,
};

const weekendRoleSchema = z.enum(['participant', 'organizer']);
/** A step runs in the app or outside, then organizers enter its result (F2.4). */
const modeSchema = z.enum(['app', 'external']);
export const isoDateSchema = z.iso.date();

const weekendSettingsSchema = z.object({
  datesMode: modeSchema,
  responsesMode: modeSchema,
  destinationMode: modeSchema,
  /** Answers of the date poll become responses (F5.3). */
  pollConfirms: z.boolean(),
});
export type WeekendSettings = z.infer<typeof weekendSettingsSchema>;
export const DEFAULT_SETTINGS: WeekendSettings = {
  datesMode: 'app',
  responsesMode: 'app',
  destinationMode: 'app',
  pollConfirms: false,
};

const weekendSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  startsOn: isoDateSchema.nullable(),
  endsOn: isoDateSchema.nullable(),
  destination: z.string().nullable(),
  state: z.enum(WEEKEND_STATES),
  /** Role of the person asking; null for the administrator outside the weekend. */
  role: weekendRoleSchema.nullable(),
  createdAt: z.string(),
  closedAt: z.string().nullable(),
});
export type WeekendSummary = z.infer<typeof weekendSummarySchema>;
export const weekendListSchema = z.object({ weekends: z.array(weekendSummarySchema) });

const participantSchema = z.object({
  personId: z.string(),
  name: z.string(),
  role: weekendRoleSchema,
});
export type Participant = z.infer<typeof participantSchema>;

export const weekendDetailSchema = weekendSummarySchema.extend({
  settings: weekendSettingsSchema,
  participants: z.array(participantSchema),
  /** Persons who still owe something in the current step, null if the step knows none (F2.5). */
  missing: z.array(z.string()).nullable(),
  /** Ready text with link for the group chat (F9.1). */
  shareText: z.string(),
  version: z.number().int(),
});
export type WeekendDetail = z.infer<typeof weekendDetailSchema>;

const titleSchema = z.string().trim().min(1).max(80);
const memberSchema = z.object({ personId: z.string(), role: weekendRoleSchema });

/** Both dates or none, the end not before the start (docs/02-spec.md, Data catalog). */
const datesValid = (w: { startsOn?: string | null; endsOn?: string | null }) =>
  !w.startsOn === !w.endsOn && (!w.startsOn || !w.endsOn || w.endsOn >= w.startsOn);

export const createWeekendSchema = z
  .object({
    title: titleSchema,
    startsOn: isoDateSchema.nullable().default(null),
    endsOn: isoDateSchema.nullable().default(null),
    destination: z.string().trim().min(1).max(80).nullable().default(null),
    /** Without them the participants and organizers of the last weekend apply (F2.11). */
    participants: z.array(memberSchema).optional(),
    /** Without them the settings of the last weekend apply (F2.11). */
    settings: weekendSettingsSchema.optional(),
  })
  .refine(datesValid, {
    message: 'Give both dates, the end not before the start',
    path: ['endsOn'],
  });
export type CreateWeekend = z.infer<typeof createWeekendSchema>;

export const updateWeekendSchema = z.object({
  title: titleSchema.optional(),
  settings: weekendSettingsSchema.partial().optional(),
});
export type UpdateWeekend = z.infer<typeof updateWeekendSchema>;

/** Proposal for a new weekend from the last one (F2.11). */
export const weekendProposalSchema = z.object({
  participants: z.array(memberSchema),
  settings: weekendSettingsSchema,
});
export type WeekendProposal = z.infer<typeof weekendProposalSchema>;

export const participantRoleSchema = z.object({ role: weekendRoleSchema });

/**
 * What the state depends on; `shortlistTaken` comes from the destination module,
 * `everyoneResponded` from the responses module.
 */
export type StateFacts = {
  startsOn: string | null;
  endsOn: string | null;
  destination: string | null;
  closedAt: string | null;
  shortlistTaken: boolean;
  /** The destination finding runs outside the app (F2.4). */
  destinationExternal: boolean;
  /** Every participant has a response Yes, No or Maybe. */
  everyoneResponded: boolean;
};

/** State of a weekend on the given day (YYYY-MM-DD in the time zone TZ). */
export function weekendState(w: StateFacts, today: string): WeekendState {
  if (w.closedAt) return 'archive';
  if (!w.startsOn || !w.endsOn) return 'dates';
  if (today > w.endsOn) return 'settlement';
  if (today >= w.startsOn) return 'underway';
  if (w.destination) return 'organisation';
  if (w.shortlistTaken) return 'destination';
  // Outside the app no shortlist starts the step: it begins once every response is in (F2.5).
  if (w.destinationExternal && w.everyoneResponded) return 'destination';
  return 'responses';
}

const STARTED: readonly WeekendState[] = ['underway', 'settlement', 'archive'];

/** The weekend has begun: underway, in settlement or in the archive (F2.4). */
export const hasStarted = (state: WeekendState) => STARTED.includes(state);

/**
 * A fixed date may be unfixed (F3.5): at the responses step, or at the destination step while the
 * destination finding runs outside the app and no destination is entered yet, and only if the date
 * poll runs in the app. The state already tells that no destination is entered and the weekend is
 * not started; the archive is past it.
 */
export const mayUnfixDate = (
  state: WeekendState,
  settings: Pick<WeekendSettings, 'datesMode' | 'destinationMode'>,
): boolean =>
  settings.datesMode === 'app' &&
  (state === 'responses' || (state === 'destination' && settings.destinationMode === 'external'));

type Pickable = {
  state: WeekendState;
  startsOn: string | null;
  endsOn: string | null;
  createdAt: string;
};

const PLANNED: readonly WeekendState[] = ['dates', 'responses', 'destination', 'organisation'];

/** Ascending, missing values last. */
const asc = (a: string | null, b: string | null) =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1;

/**
 * Weekend shown when the app opens (F2.10): the running one, else the one in settlement,
 * else the next planned, else the youngest in the archive.
 */
export function pickWeekend<T extends Pickable>(weekends: readonly T[]): T | undefined {
  const of = (states: readonly WeekendState[]) => weekends.filter((w) => states.includes(w.state));
  const byStart = (a: T, b: T) => asc(a.startsOn, b.startsOn) || asc(a.createdAt, b.createdAt);
  const latestEnd = (a: T, b: T) => asc(b.endsOn, a.endsOn) || asc(b.createdAt, a.createdAt);
  return (
    of(['underway']).sort(byStart)[0] ??
    of(['settlement']).sort(latestEnd)[0] ??
    of(PLANNED).sort(byStart)[0] ??
    of(['archive']).sort(latestEnd)[0]
  );
}

type Shareable = {
  title: string;
  state: WeekendState;
  startsOn: string | null;
  endsOn: string | null;
  destination: string | null;
};

/** Ready text for the group chat with the link to the app (F9.1). */
export function shareText(
  w: Shareable,
  settings: WeekendSettings,
  baseUrl: string,
  lang: Lang = currentLang(),
): string {
  const t = sharedTexts(lang).share;
  const from = w.startsOn ? formatDate(w.startsOn, { year: false }, lang) : '';
  const to = w.endsOn ? formatDate(w.endsOn, {}, lang) : '';
  const news: Record<WeekendState, string> = {
    dates: settings.datesMode === 'external' ? t.datesExternal(w.title) : t.dates(w.title),
    responses: t.responses(w.title, from, to),
    destination:
      settings.destinationMode === 'external'
        ? t.destinationExternal(w.title)
        : t.destination(w.title),
    organisation: t.organisation(w.title, w.destination),
    underway: t.news(w.title),
    settlement: t.settlement(w.title),
    archive: t.news(w.title),
  };
  return `${news[w.state]}\n${baseUrl}`;
}
