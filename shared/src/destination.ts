import { z } from 'zod';
import { destinationFieldsSchema, TEMPLATE_COUNT } from './shortlist.ts';

// Destination finding (F4): destinations, rounds, ballots and the view of the module; the
// shortlist format is in shortlist.ts, the deadlines of the rounds in dates.ts.

// ---------- Rounds ----------

const ROUND_KINDS = ['preliminary', 'tiebreak', 'final', 'runoff'] as const;
export type RoundKind = (typeof ROUND_KINDS)[number];

/** Default length of a round in days (F4.7): the third day after the start, tiebreaks the next. */
export const ROUND_DAYS: Record<RoundKind, number> = {
  preliminary: 3,
  tiebreak: 1,
  final: 3,
  runoff: 1,
};
/** Ballots a round needs for a result, so that no result shows a single vote (F4.22). */
export const MIN_BALLOTS = 2;

// ---------- API: destinations, rounds and the view of the module ----------

const destinationImageSchema = z.object({
  id: z.string(),
  source: z.enum(['wikimedia', 'own']),
  title: z.string(),
  author: z.string(),
  license: z.string(),
  sourceUrl: z.string().nullable(),
  chosen: z.boolean(),
});
export type DestinationImage = z.infer<typeof destinationImageSchema>;

const destinationSchema = destinationFieldsSchema.extend({
  id: z.string(),
  position: z.number().int(),
  /** A pasted shortlist waits as preview until an organizer takes it (F4.10). */
  status: z.enum(['preview', 'taken']),
  /** Suggestions with credit; at most one is chosen (F4.12). */
  images: z.array(destinationImageSchema),
  /** The search for suggestions still runs. */
  imagesPending: z.boolean(),
  /** Set when the destination was won but could not be booked (F4.19). */
  unavailableReason: z.string().nullable(),
});
export type Destination = z.infer<typeof destinationSchema>;

/**
 * How a round ended; `canceled` without a result, because fewer than two voters remained (F4.22).
 * The database keeps no value of its own for it: a round ended without any result is canceled.
 */
const roundEndSchema = z.enum(['deadline', 'complete', 'organizer', 'canceled']);

const roundEntrySchema = z.object({
  destinationId: z.string(),
  /** Results after the end, null while the round runs (F4.16). */
  yes: z.number().int().nullable(),
  points: z.number().int().nullable(),
  vetoes: z.number().int().nullable(),
  votes: z.number().int().nullable(),
  /** Part of a lot (B5, B6) and drawn by it. */
  lot: z.boolean(),
  drawn: z.boolean(),
  /** Dropped out by two or more vetoes (B3). */
  vetoedOut: z.boolean(),
});

const roundSchema = z.object({
  id: z.string(),
  kind: z.enum(ROUND_KINDS),
  startedAt: z.string(),
  deadline: z.string(),
  endedAt: z.string().nullable(),
  endedBy: roundEndSchema.nullable(),
  /** Destinations each person picks in a tiebreak or runoff (B5, B6). */
  picks: z.number().int().nullable(),
  /** Finalists already set before a tiebreak (B5). */
  seeded: z.array(z.string()),
  entries: z.array(roundEntrySchema),
  /** Persons who may vote; follows participation and confirmation while the round runs (D1). */
  voters: z.array(z.string()),
  /** Voters who have not voted yet, only while the round runs (F4.16). */
  missing: z.array(z.string()),
});
export type Round = z.infer<typeof roundSchema>;

/**
 * Own ballot: `answers` in the preliminary round (yes or no per destination), `ranking` and
 * `veto` in the final, `picks` in a tiebreak or runoff. Only its owner ever sees it (F4.8).
 */
export const ballotSchema = z.object({
  answers: z.record(z.string(), z.boolean()).optional(),
  ranking: z.array(z.string()).optional(),
  veto: z.string().nullable().optional(),
  picks: z.array(z.string()).optional(),
});
export type Ballot = z.infer<typeof ballotSchema>;

const decisionSchema = z.object({
  /** Null when an organizer entered a destination outside the shortlist (F4.21). */
  destinationId: z.string().nullable(),
  text: z.string(),
  /** Final or runoff, single yes (F4.21), entered by an organizer, moved up (F4.19). */
  how: z.enum(['round', 'single', 'organizer', 'switch']),
  decidedAt: z.string(),
});
export type Decision = z.infer<typeof decisionSchema>;

/** Stage of the destination finding (docs/02-spec.md, State models, Destination finding). */
const DESTINATION_STAGES = ['empty', 'shortlist', 'round', 'noYes', 'decided'] as const;
export type DestinationStage = (typeof DESTINATION_STAGES)[number];

export const destinationFindingSchema = z.object({
  stage: z.enum(DESTINATION_STAGES),
  shortlist: z.array(destinationSchema),
  /** Pasted shortlist not yet taken; only for organizers (F4.10). */
  preview: z.array(destinationSchema).nullable(),
  /** All rounds, oldest first; the running one is last. */
  rounds: z.array(roundSchema),
  /** The asking person may vote in the running round (D1). */
  canVote: z.boolean(),
  /** Own ballot in the running round, never anybody else's (F4.8). */
  myBallot: ballotSchema.nullable(),
  decision: decisionSchema.nullable(),
  /** Destinations that would move up if the chosen one is not bookable (F4.19). */
  nextUp: z.array(z.string()),
});
export type DestinationFinding = z.infer<typeof destinationFindingSchema>;

export const takeShortlistSchema = z.object({
  /** Start the preliminary round right away, as the button of the UI draft does. */
  start: z.boolean().default(false),
});
export const chooseImageSchema = z.object({ imageId: z.string().nullable() });
/** Page of a file on Wikimedia Commons, such as https://commons.wikimedia.org/wiki/File:X.jpg (F4.23). */
export const commonsImageSchema = z.object({ url: z.string().trim().min(1).max(2000) });
export const extendRoundSchema = z.object({ deadline: z.iso.date() });
export const switchDestinationSchema = z.object({ reason: z.string().trim().min(1).max(300) });
export const enterDestinationSchema = z
  .object({
    destinationId: z.string().optional(),
    text: z.string().trim().min(1).max(80).optional(),
  })
  .refine((input) => (input.destinationId === undefined) !== (input.text === undefined), {
    message: 'Give either a destination of the shortlist or a text',
  });
export const templateQuerySchema = z.object({
  count: z.coerce.number().int().min(1).max(100).default(TEMPLATE_COUNT),
  /** Language of the request; without it the header Accept-Language decides. */
  lang: z.enum(['en', 'de']).optional(),
});
export const templateSchema = z.object({ text: z.string() });
