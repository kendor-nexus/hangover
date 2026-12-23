import { z } from 'zod';
import { formatRange } from './dates.ts';
import { currentLang, type Lang } from './i18n.ts';
import { sharedTexts } from './texts.ts';

// Shortlist of the destination finding (F4.1, F4.9 to F4.11): the JSON format an AI answers in,
// the attributes of a destination as the API names them and the request to the AI.

const text = (max: number) => z.string().trim().min(1).max(max);
/** Optional text: missing, null and blank all become ''. */
const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((value) => value?.trim() ?? '');
const airport = z
  .string()
  .trim()
  .transform((code) => code.toUpperCase())
  .pipe(z.string().regex(/^[A-Z]{3}$/));
/** Whole francs per person (docs/02-spec.md, Data catalog). */
const francs = z.number().int().min(0).max(1_000_000);
const celsius = z.number().min(-90).max(70);

/** Technical limit far above the 20 to 35 needed, against thousands of picture searches. */
const MAX_DESTINATIONS = 200;

const costs = z.object({
  flight: francs,
  lodging: francs,
  food: francs,
  excursion: francs,
  totalMin: francs,
  totalMax: francs,
});
const weather = z.object({ minC: celsius, maxC: celsius, description: text(500) });

/**
 * Attributes of a destination as stored and sent; without the check of the ranges, so that a
 * destination taken before that check still loads.
 */
export const destinationFieldsSchema = z.object({
  city: text(80),
  country: text(80),
  character: text(200),
  summary: text(2000),
  flight: z.object({
    airports: z.array(airport).min(1).max(10),
    hours: z.number().positive().max(48),
    direct: z.boolean(),
    airlines: z.array(text(80)).min(1).max(20),
  }),
  costs,
  nightlife: text(2000),
  foodAndDrink: text(2000),
  dayTrips: z
    .array(
      z.object({
        destination: text(200),
        description: optionalText(2000),
        travel: optionalText(500),
      }),
    )
    .max(20),
  weather,
  events: optionalText(2000),
  notes: optionalText(4000),
});

/**
 * Attributes of a destination (docs/02-spec.md, Data catalog, Destination), as the API takes them:
 * a cost or temperature "from" above its "to" names the field "to" (F4.11).
 */
export const destinationInputSchema = destinationFieldsSchema.extend({
  costs: costs.refine((c) => c.totalMin <= c.totalMax, {
    path: ['totalMax'],
    message: 'Total from is greater than total to',
  }),
  weather: weather.refine((w) => w.minC <= w.maxC, {
    path: ['maxC'],
    message: 'Temperature from is greater than temperature to',
  }),
});
export type DestinationInput = z.output<typeof destinationInputSchema>;

/**
 * Shortlist format of docs/03-arch.md: the reference is shared/fixtures/shortlist-2027.json.
 * A list `destinations` of the attributes of a destination; `dayTrips` may be missing.
 * zod drops unknown fields, so `id`, `travelDates` and anything else are ignored (F4.1).
 */
export const shortlistFileSchema = z.object({
  destinations: z
    .array(
      destinationInputSchema.extend({
        dayTrips: destinationInputSchema.shape.dayTrips.nullish().transform((trips) => trips ?? []),
      }),
    )
    .min(1)
    .max(MAX_DESTINATIONS),
});

/** Shortlist as the API takes it: the JSON format in, destinations out (F4.1, F11.5). */
export const shortlistSchema = shortlistFileSchema.transform((file) => file.destinations);

/** Why a pasted answer was not taken (F4.11); `destination` counts from 1. */
export type ShortlistProblem =
  | { kind: 'json' }
  | { kind: 'empty' }
  | { kind: 'tooMany'; max: number }
  | { kind: 'field'; destination: number; city: string | null; field: string; missing: boolean };

export type ShortlistResult =
  { ok: true; destinations: DestinationInput[] } | { ok: false; problem: ShortlistProblem };

const valueAt = (data: unknown, path: readonly PropertyKey[]): unknown =>
  path.reduce<unknown>(
    (value, key) =>
      value !== null && typeof value === 'object'
        ? (value as Record<PropertyKey, unknown>)[key]
        : undefined,
    data,
  );

/** Checks parsed JSON against the shortlist format; the first problem names destination and field. */
export function readShortlist(data: unknown): ShortlistResult {
  const result = shortlistFileSchema.safeParse(data);
  if (result.success) return { ok: true, destinations: result.data.destinations };
  const issue = result.error.issues[0]!;
  const [root, index, ...rest] = issue.path;
  if (issue.code === 'too_big' && issue.path.length === 1) {
    return { ok: false, problem: { kind: 'tooMany', max: MAX_DESTINATIONS } };
  }
  if (root !== 'destinations' || typeof index !== 'number' || rest.length === 0) {
    return { ok: false, problem: { kind: 'empty' } };
  }
  const city = valueAt(data, ['destinations', index, 'city']);
  const value = valueAt(data, issue.path);
  return {
    ok: false,
    problem: {
      kind: 'field',
      destination: index + 1,
      city: typeof city === 'string' && city.trim() ? city.trim() : null,
      field: rest.map(String).join('.'),
      missing:
        value === undefined || value === null || (typeof value === 'string' && !value.trim()),
    },
  };
}

/** Reads the answer of an AI as pasted (F4.10, F4.11); a surrounding code fence is allowed. */
export function parseShortlist(answer: string): ShortlistResult {
  const fenced = /^\s*```[a-z]*\s*\n([\s\S]*?)\n\s*```\s*$/i.exec(answer);
  let data: unknown;
  try {
    data = JSON.parse(fenced ? fenced[1]! : answer);
  } catch {
    return { ok: false, problem: { kind: 'json' } };
  }
  return readShortlist(data);
}

/** Message of F4.11 for the UI. */
export function shortlistProblemText(
  problem: ShortlistProblem,
  lang: Lang = currentLang(),
): string {
  const t = sharedTexts(lang).shortlist;
  switch (problem.kind) {
    case 'json':
      return `${t.json} ${t.nothing}`;
    case 'empty':
      return `${t.empty} ${t.nothing}`;
    case 'tooMany':
      return `${t.tooMany(problem.max)} ${t.nothing}`;
    case 'field':
      return `${t.field(t.destination(problem.destination, problem.city), problem.field, problem.missing)} ${t.nothing}`;
  }
}

/** Number of destinations the template asks for unless chosen otherwise (F4.9). */
export const TEMPLATE_COUNT = 20;

const templateExample = (lang: Lang) => {
  const e = sharedTexts(lang).shortlist.template.example;
  return {
    destinations: [
      {
        city: e.city,
        country: e.country,
        character: e.character,
        summary: e.summary,
        flight: { airports: ['ZRH'], hours: 1.5, direct: true, airlines: [e.airline] },
        costs: { flight: 0, lodging: 0, food: 0, excursion: 0, totalMin: 0, totalMax: 0 },
        nightlife: e.nightlife,
        foodAndDrink: e.foodAndDrink,
        dayTrips: [
          {
            destination: e.dayTripDestination,
            description: e.dayTripDescription,
            travel: e.dayTripTravel,
          },
        ],
        weather: { minC: 0, maxC: 0, description: e.weather },
        events: e.events,
        notes: e.notes,
      },
    ],
  };
};

/** Request to an AI whose answer can be pasted as shortlist (F4.9). */
export function shortlistTemplate(
  input: {
    count?: number;
    persons: number;
    startsOn: string | null;
    endsOn: string | null;
    conditions: string | null;
  },
  lang: Lang = currentLang(),
): string {
  const t = sharedTexts(lang).shortlist.template;
  const count = input.count ?? TEMPLATE_COUNT;
  const when =
    input.startsOn && input.endsOn ? formatRange(input.startsOn, input.endsOn, false, lang) : null;
  const frame = [t.persons(input.persons), when, input.conditions?.trim() || t.defaultConditions]
    .filter(Boolean)
    .join(', ');
  return [
    t.intro(count),
    t.constraints(frame),
    t.format,
    JSON.stringify(templateExample(lang), null, 2),
  ].join('\n');
}
