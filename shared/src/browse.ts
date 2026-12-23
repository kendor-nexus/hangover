import type { Destination } from './destination.ts';

// Filter and order of the view of all destinations (B12, F4.25): a pure function over the shortlist.

export type BrowseOrder = 'cost' | 'flight' | 'warmth' | 'name';
export const BROWSE_ORDERS: readonly BrowseOrder[] = ['cost', 'flight', 'warmth', 'name'];

/** What the person chose in the filter bar; kept on the device (F4.25). */
export type BrowseChoice = {
  /** Text that must occur in city, country, character or short profile. */
  search: string;
  /** Departure airports; empty lets every airport through. */
  airports: string[];
  /** Highest total cost from in whole francs; null for any. */
  costLimit: number | null;
  /** Longest flight time in hours; null for any. */
  timeLimit: number | null;
  directOnly: boolean;
  order: BrowseOrder;
};

export const DEFAULT_BROWSE_CHOICE: BrowseChoice = {
  search: '',
  airports: [],
  costLimit: null,
  timeLimit: null,
  directOnly: false,
  order: 'cost',
};

/** The part of a destination the filter looks at. */
export type Browsable = Pick<
  Destination,
  'city' | 'country' | 'character' | 'summary' | 'flight' | 'costs' | 'weather'
>;

/** Names in Swiss German order, as everywhere in the app (docs/03-arch.md, Languages). */
const collator = new Intl.Collator('de-CH');
const byCity = (a: Browsable, b: Browsable) => collator.compare(a.city, b.city);

const ORDERS: Record<BrowseOrder, (a: Browsable, b: Browsable) => number> = {
  cost: (a, b) => a.costs.totalMin - b.costs.totalMin,
  flight: (a, b) => a.flight.hours - b.flight.hours,
  warmth: (a, b) => b.weather.maxC - a.weather.maxC,
  name: () => 0,
};

/** B12: the destinations that pass every filter, in the chosen order; equal values by city. */
export function browseDestinations<T extends Browsable>(
  list: readonly T[],
  choice: BrowseChoice,
): T[] {
  const needle = choice.search.trim().toLocaleLowerCase();
  const offered = new Set(choice.airports.filter((code) => airportsOf(list).includes(code)));
  return list
    .filter((d) => {
      if (
        needle &&
        ![d.city, d.country, d.character, d.summary].some((text) =>
          text.toLocaleLowerCase().includes(needle),
        )
      ) {
        return false;
      }
      if (offered.size && !d.flight.airports.some((code) => offered.has(code))) return false;
      if (choice.costLimit !== null && d.costs.totalMin > choice.costLimit) return false;
      if (choice.timeLimit !== null && d.flight.hours > choice.timeLimit) return false;
      return !choice.directOnly || d.flight.direct;
    })
    .sort((a, b) => ORDERS[choice.order](a, b) || byCity(a, b));
}

/** Departure airports a list offers, sorted. */
export function airportsOf(list: readonly Browsable[]): string[] {
  return [...new Set(list.flatMap((d) => d.flight.airports))].sort();
}

/** Steps of the cost limit: multiples of 100 CHF from the lowest to the highest total from, rounded up. */
export function costLimitSteps(list: readonly Browsable[]): number[] {
  return steps(
    list.map((d) => d.costs.totalMin),
    100,
  );
}

/** Steps of the time limit: half hours from the shortest to the longest flight, rounded up. */
export function timeLimitSteps(list: readonly Browsable[]): number[] {
  return steps(
    list.map((d) => d.flight.hours),
    0.5,
  );
}

function steps(values: readonly number[], size: number): number[] {
  if (!values.length) return [];
  const first = Math.ceil(Math.min(...values) / size);
  const last = Math.ceil(Math.max(...values) / size);
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * size);
}
