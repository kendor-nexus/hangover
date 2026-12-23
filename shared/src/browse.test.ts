import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  airportsOf,
  browseDestinations,
  costLimitSteps,
  DEFAULT_BROWSE_CHOICE,
  timeLimitSteps,
  type Browsable,
  type BrowseChoice,
} from './browse.ts';

const place = (
  city: string,
  min: number,
  max: number,
  hours: number,
  airports: string[] = ['ZRH'],
  more: Partial<Browsable> = {},
): Browsable => ({
  city,
  country: 'Land',
  character: 'Charakter',
  summary: 'Profil',
  flight: { airports, hours, direct: true, airlines: ['X'] },
  costs: { flight: 0, lodging: 0, food: 0, excursion: 0, totalMin: min, totalMax: max },
  weather: { minC: 5, maxC: 20, description: 'mild' },
  ...more,
});
const choose = (part: Partial<BrowseChoice>): BrowseChoice => ({
  ...DEFAULT_BROWSE_CHOICE,
  ...part,
});
const cities = (list: Browsable[]) => list.map((d) => d.city);

const list = [
  place('Prag', 680, 930, 1.3),
  place('Riga', 720, 800, 2.4, ['BSL']),
  place('Bern', 600, 760, 2, ['ZRH', 'BSL'], { country: 'Schweiz' }),
  place('Oslo', 830, 1000, 2.3, ['ZRH'], {
    summary: 'Fjorde und Bier',
    weather: { minC: 0, maxC: 15, description: 'kalt' },
  }),
];

test('B12 empty filters let everything through, ordered by cost', () => {
  assert.deepEqual(cities(browseDestinations(list, DEFAULT_BROWSE_CHOICE)), [
    'Bern',
    'Prag',
    'Riga',
    'Oslo',
  ]);
});

test('B12 cost limit compares the total from (example: limit 700)', () => {
  const shown = cities(browseDestinations(list, choose({ costLimit: 700 })));
  assert.deepEqual(shown, ['Bern', 'Prag']);
  assert.ok(!shown.includes('Riga'));
  assert.deepEqual(cities(browseDestinations(list, choose({ costLimit: 680 }))), ['Bern', 'Prag']);
});

test('B12 time limit keeps flights up to the limit', () => {
  assert.deepEqual(cities(browseDestinations(list, choose({ timeLimit: 2, order: 'flight' }))), [
    'Prag',
    'Bern',
  ]);
});

test('B12 search ignores case and looks in city, country, character and summary', () => {
  assert.deepEqual(cities(browseDestinations(list, choose({ search: 'PRAG' }))), ['Prag']);
  assert.deepEqual(cities(browseDestinations(list, choose({ search: 'schweiz' }))), ['Bern']);
  assert.deepEqual(cities(browseDestinations(list, choose({ search: 'bier' }))), ['Oslo']);
  assert.equal(browseDestinations(list, choose({ search: 'charakter' })).length, 4);
  assert.equal(browseDestinations(list, choose({ search: 'zzz' })).length, 0);
});

test('B12 airport: shown if any of its departure airports is chosen, unknown ones are ignored', () => {
  assert.deepEqual(cities(browseDestinations(list, choose({ airports: ['BSL'] }))), [
    'Bern',
    'Riga',
  ]);
  assert.deepEqual(
    cities(browseDestinations(list, choose({ airports: ['BSL', 'ZRH'] }))).length,
    4,
  );
  // an airport the list does not offer is ignored, so the filter lets everything through
  assert.equal(browseDestinations(list, choose({ airports: ['GVA'] })).length, 4);
  assert.deepEqual(cities(browseDestinations(list, choose({ airports: ['GVA', 'BSL'] }))), [
    'Bern',
    'Riga',
  ]);
});

test('B12 direct flights only', () => {
  const mixed = [
    place('A', 1, 2, 1),
    place('B', 1, 2, 1, ['ZRH'], {
      flight: { airports: ['ZRH'], hours: 1, direct: false, airlines: ['X'] },
    }),
  ];
  assert.deepEqual(cities(browseDestinations(mixed, choose({ directOnly: true }))), ['A']);
  assert.equal(browseDestinations(mixed, DEFAULT_BROWSE_CHOICE).length, 2);
});

test('B12 order by flight time, warmth and name; ties ordered by city', () => {
  const tied = [
    place('Zagreb', 700, 800, 2),
    place('Athen', 700, 800, 2),
    place('Bern', 700, 800, 2),
  ];
  for (const order of ['cost', 'flight', 'warmth', 'name'] as const) {
    assert.deepEqual(cities(browseDestinations(tied, choose({ order }))), [
      'Athen',
      'Bern',
      'Zagreb',
    ]);
  }
  assert.deepEqual(cities(browseDestinations(list, choose({ order: 'flight' }))), [
    'Prag',
    'Bern',
    'Oslo',
    'Riga',
  ]);
  assert.deepEqual(cities(browseDestinations(list, choose({ order: 'warmth' }))).at(-1), 'Oslo');
  assert.deepEqual(cities(browseDestinations(list, choose({ order: 'name' }))), [
    'Bern',
    'Oslo',
    'Prag',
    'Riga',
  ]);
});

test('B12 order by city and ties follow the Swiss German collation, umlauts beside their vowel', () => {
  const names = ['Zürich', 'Überlingen', 'Uster', 'Österreich-Stadt', 'Oslo', 'Ämmenegg', 'Bern'];
  const tied = names.map((city) => place(city, 700, 800, 2));
  const expected = [
    'Ämmenegg',
    'Bern',
    'Oslo',
    'Österreich-Stadt',
    'Überlingen',
    'Uster',
    'Zürich',
  ];
  for (const order of ['cost', 'name'] as const) {
    assert.deepEqual(cities(browseDestinations(tied, choose({ order }))), expected);
  }
});

test('B12 does not change the given list', () => {
  const before = cities(list);
  browseDestinations(list, choose({ order: 'name' }));
  assert.deepEqual(cities(list), before);
});

test('F4.25 offered options derive from the list', () => {
  assert.deepEqual(airportsOf(list), ['BSL', 'ZRH']);
  assert.deepEqual(costLimitSteps(list), [600, 700, 800, 900]);
  assert.deepEqual(timeLimitSteps(list), [1.5, 2, 2.5]);
  assert.deepEqual(costLimitSteps([]), []);
  assert.deepEqual(timeLimitSteps([]), []);
});
