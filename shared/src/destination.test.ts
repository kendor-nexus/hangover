import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { deadlineAfter, deadlineOn } from './dates.ts';
import {
  parseShortlist,
  readShortlist,
  shortlistProblemText,
  shortlistTemplate,
} from './shortlist.ts';

const fixture = readFileSync(new URL('../fixtures/shortlist-2027.json', import.meta.url), 'utf8');

test('F4.1 reads the reference shortlist with 35 destinations', () => {
  const result = parseShortlist(fixture);
  assert.ok(result.ok);
  assert.equal(result.destinations.length, 35);
  const [budapest] = result.destinations;
  assert.deepEqual(budapest, {
    city: 'Budapest',
    country: 'Ungarn',
    character: 'Partystadt mit Thermalbädern',
    summary:
      'Ruinenbars im jüdischen Viertel, Thermalbäder gegen den Kater und deftige Küche. Viel Programm auf engem Raum zu mittleren Preisen.',
    flight: {
      airports: ['ZRH', 'BSL'],
      hours: 1.7,
      direct: true,
      airlines: ['SWISS', 'easyJet', 'Wizz Air'],
    },
    costs: { flight: 200, lodging: 230, food: 320, excursion: 50, totalMin: 680, totalMax: 930 },
    nightlife:
      'VII. Bezirk (Erzsébetváros): Szimpla Kert, Instant-Fogas mit mehreren Dancefloors, Doboz, Mazel Tov.',
    foodAndDrink:
      'Gulasch, Lángos, Pálinka und Weine aus Eger und Tokaj. Tipps: Gettó Gulyás, Mazel Tov, Grosse Markthalle.',
    dayTrips: [
      {
        destination: 'Szentendre',
        description: 'Künstlerstädtchen an der Donau, gut für einen gemütlichen Halbtag.',
        travel: 'Vorortbahn H5, ca. 40 Min.',
      },
      {
        destination: 'Eger',
        description: 'Weinkeller im Tal der schönen Frauen, Burg und Altstadt.',
        travel: 'Zug oder Bus, ca. 2 Std.',
      },
    ],
    weather: { minC: 11, maxC: 20, description: 'Mild, rund ein Viertel der Tage mit Regen.' },
    events: '',
    notes: budapest!.notes,
  });
  assert.match(budapest!.notes, /^Geprüft im Dezember 2026/);
  assert.equal(result.destinations[34]!.city, 'Skopje');
});

test('F4.1 ignores id, travelDates and unknown fields, keeps the order', () => {
  const data = JSON.parse(fixture) as { destinations: Record<string, unknown>[] };
  data.destinations[0]!.picture = 'https://example.org/x.jpg';
  data.destinations[0]!.events = null;
  delete data.destinations[1]!.dayTrips;
  const result = readShortlist(data);
  assert.ok(result.ok);
  assert.equal(result.destinations[0]!.city, 'Budapest');
  assert.equal(result.destinations[1]!.city, 'Prag');
  assert.deepEqual(result.destinations[1]!.dayTrips, []);
  assert.equal(result.destinations[0]!.events, '');
  assert.ok(!('id' in result.destinations[0]!));
  assert.ok(!('bild' in result.destinations[0]!));
});

test('F4.1 takes a code fence around the JSON', () => {
  const result = parseShortlist('```json\n' + fixture + '\n```');
  assert.ok(result.ok);
  assert.equal(result.destinations.length, 35);
});

test('F4.11 names destination and field of a missing or invalid entry', () => {
  const data = JSON.parse(fixture) as {
    destinations: Record<string, Record<string, unknown> | string>[];
  };
  const part = (i: number, key: string) => data.destinations[i]![key] as Record<string, unknown>;
  delete part(2, 'flight').hours;
  const missing = parseShortlist(JSON.stringify(data));
  assert.deepEqual(missing, {
    ok: false,
    problem: {
      kind: 'field',
      destination: 3,
      city: 'Belgrad',
      field: 'flight.hours',
      missing: true,
    },
  });
  assert.equal(
    shortlistProblemText(missing.ok ? null! : missing.problem, 'de'),
    'Ziel 3 (Belgrad): Das Feld «flight.hours» fehlt. Übernommen wird nichts.',
  );

  part(2, 'flight').hours = 1.8;
  part(4, 'costs').flight = 'günstig';
  const invalid = parseShortlist(JSON.stringify(data));
  assert.deepEqual(invalid, {
    ok: false,
    problem: {
      kind: 'field',
      destination: 5,
      city: 'Bukarest',
      field: 'costs.flight',
      missing: false,
    },
  });
  assert.equal(
    shortlistProblemText(invalid.ok ? null! : invalid.problem, 'de'),
    'Ziel 5 (Bukarest): Das Feld «costs.flight» ist ungültig. Übernommen wird nichts.',
  );

  part(4, 'costs').flight = 120;
  data.destinations[6]!.city = '  ';
  const blank = parseShortlist(JSON.stringify(data));
  assert.deepEqual(blank, {
    ok: false,
    problem: { kind: 'field', destination: 7, city: null, field: 'city', missing: true },
  });
  assert.equal(
    shortlistProblemText(blank.ok ? null! : blank.problem, 'de'),
    'Ziel 7: Das Feld «city» fehlt. Übernommen wird nichts.',
  );
});

test('F4.11 a cost or temperature "from" greater than "to" names destination and field', () => {
  const data = JSON.parse(fixture) as { destinations: Record<string, Record<string, number>>[] };
  const costs = data.destinations[1]!.costs!;
  costs.totalMin = costs.totalMax! + 1;
  const cost = parseShortlist(JSON.stringify(data));
  assert.deepEqual(cost, {
    ok: false,
    problem: {
      kind: 'field',
      destination: 2,
      city: 'Prag',
      field: 'costs.totalMax',
      missing: false,
    },
  });
  assert.equal(
    shortlistProblemText(cost.ok ? null! : cost.problem, 'de'),
    'Ziel 2 (Prag): Das Feld «costs.totalMax» ist ungültig. Übernommen wird nichts.',
  );

  // Equal values are a range of one value and pass.
  costs.totalMin = costs.totalMax!;
  assert.equal(parseShortlist(JSON.stringify(data)).ok, true);
  const weather = data.destinations[3]!.weather!;
  weather.minC = weather.maxC! + 0.5;
  assert.deepEqual(parseShortlist(JSON.stringify(data)), {
    ok: false,
    problem: {
      kind: 'field',
      destination: 4,
      city: 'Sofia',
      field: 'weather.maxC',
      missing: false,
    },
  });
});

test('F4.11 rejects text that is no JSON and JSON without destinations', () => {
  const broken = parseShortlist('Hier sind 20 Ziele: Porto, Budapest');
  assert.deepEqual(broken, { ok: false, problem: { kind: 'json' } });
  assert.equal(
    shortlistProblemText({ kind: 'json' }, 'de'),
    'Die Antwort ist kein lesbares JSON. Übernommen wird nichts.',
  );
  assert.deepEqual(parseShortlist('{"destinations": []}'), {
    ok: false,
    problem: { kind: 'empty' },
  });
  assert.deepEqual(parseShortlist('[1, 2]'), { ok: false, problem: { kind: 'empty' } });
  assert.equal(
    shortlistProblemText({ kind: 'empty' }, 'de'),
    'Die Antwort enthält keine Liste «destinations» mit mindestens einem Ziel. Übernommen wird nichts.',
  );
});

test('F4.9 template asks for the chosen number, 20 by default, in a format the app reads', () => {
  const input = { persons: 5, startsOn: '2027-09-23', endsOn: '2027-09-26', conditions: null };
  const standard = shortlistTemplate(input, 'de');
  assert.match(standard, /^Ermittle 20 Reiseziele für ein verlängertes Wochenende\./);
  assert.match(standard, /5 Personen, 23\.09\. bis 26\.09\.2027/);
  assert.match(shortlistTemplate({ ...input, count: 35 }, 'de'), /^Ermittle 35 Reiseziele/);
  assert.match(
    shortlistTemplate({ ...input, conditions: 'Flug höchstens 3 Stunden ab ZRH' }, 'de'),
    /Flug höchstens 3 Stunden ab ZRH/,
  );
  const example = standard.slice(standard.indexOf('{'));
  const parsed = parseShortlist(example);
  assert.ok(parsed.ok, 'the example of the template is a valid shortlist');
  const english = shortlistTemplate(input, 'en');
  assert.match(english, /^Find 20 travel destinations for a long weekend\./);
  assert.match(english, /5 people, Sep 23 – Sep 26, 2027/);
  assert.ok(parseShortlist(english.slice(english.indexOf('{'))).ok);
  assert.equal(
    shortlistProblemText({ kind: 'json' }, 'en'),
    'The answer is not readable JSON. Nothing is taken over.',
  );
});

test('F4.7 deadline at 20:00 in TZ on the third or next day after the start', () => {
  const tz = 'Europe/Zurich';
  // Wednesday morning in winter (UTC+1): Saturday 20:00.
  assert.equal(
    deadlineAfter(new Date('2027-02-10T09:00:00Z'), 3, tz).toISOString(),
    '2027-02-13T19:00:00.000Z',
  );
  // 23:30 local in summer (UTC+2) still counts as that day.
  assert.equal(
    deadlineAfter(new Date('2027-09-01T21:30:00Z'), 1, tz).toISOString(),
    '2027-09-02T18:00:00.000Z',
  );
  // 00:30 local is already the next day.
  assert.equal(
    deadlineAfter(new Date('2027-09-01T22:30:00Z'), 1, tz).toISOString(),
    '2027-09-03T18:00:00.000Z',
  );
  // Over the change to summer time on 28 March 2027.
  assert.equal(
    deadlineAfter(new Date('2027-03-26T12:00:00Z'), 3, tz).toISOString(),
    '2027-03-29T18:00:00.000Z',
  );
  assert.equal(deadlineOn('2027-10-31', tz).toISOString(), '2027-10-31T19:00:00.000Z');
  assert.equal(deadlineOn('2027-10-30', tz).toISOString(), '2027-10-30T18:00:00.000Z');
  assert.equal(
    deadlineOn('2027-07-01', 'America/New_York').toISOString(),
    '2027-07-02T00:00:00.000Z',
  );
});

test('F4.1 a shortlist takes at most 200 destinations, more are refused as a whole', () => {
  const [first] = (JSON.parse(fixture) as { destinations: unknown[] }).destinations;
  assert.equal(readShortlist({ destinations: Array<unknown>(200).fill(first) }).ok, true);
  const result = readShortlist({ destinations: Array<unknown>(201).fill(first) });
  assert.deepEqual(result, { ok: false, problem: { kind: 'tooMany', max: 200 } });
  assert.equal(
    shortlistProblemText({ kind: 'tooMany', max: 200 }, 'de'),
    'Die Antwort enthält mehr als 200 Ziele. Übernommen wird nichts.',
  );
});
