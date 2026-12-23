import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createWeekendSchema,
  DEFAULT_SETTINGS,
  mayUnfixDate,
  pickWeekend,
  shareText,
  weekendState,
  type StateFacts,
  type WeekendState,
} from './weekend.ts';

const facts = (over: Partial<StateFacts> = {}): StateFacts => ({
  startsOn: null,
  endsOn: null,
  destination: null,
  closedAt: null,
  shortlistTaken: false,
  destinationExternal: false,
  everyoneResponded: false,
  ...over,
});

test('state model: dates, responses, destination, organisation, underway, settlement, archive', () => {
  const dated = { startsOn: '2027-09-23', endsOn: '2027-09-26' };
  const today = '2027-03-01';
  assert.equal(weekendState(facts(), today), 'dates');
  assert.equal(weekendState(facts({ destination: 'Porto' }), today), 'dates');
  assert.equal(weekendState(facts(dated), today), 'responses');
  assert.equal(weekendState(facts({ ...dated, shortlistTaken: true }), today), 'destination');
  assert.equal(
    weekendState(facts({ ...dated, shortlistTaken: true, destination: 'Porto' }), today),
    'organisation',
  );
  assert.equal(weekendState(facts({ ...dated, destination: 'Porto' }), today), 'organisation');
  assert.equal(weekendState(facts(dated), '2027-09-23'), 'underway');
  assert.equal(weekendState(facts(dated), '2027-09-26'), 'underway');
  assert.equal(weekendState(facts(dated), '2027-09-27'), 'settlement');
  assert.equal(
    weekendState(facts({ ...dated, closedAt: '2027-10-04T18:00:00.000Z' }), '2027-10-05'),
    'archive',
  );
  // Closed early stays in the archive, whatever the dates say.
  assert.equal(weekendState(facts({ closedAt: '2027-01-01T00:00:00.000Z' }), today), 'archive');
});

const dated = { startsOn: '2027-09-23', endsOn: '2027-09-26' };
const before = '2027-03-01';
const firstDay = '2027-09-23';

test('F2.5 state model Weekend: a weekend created with a date starts at the responses', () => {
  assert.equal(weekendState(facts(dated), before), 'responses');
  assert.equal(weekendState(facts({ ...dated, everyoneResponded: true }), before), 'responses');
});

test('F2.5: with the destination finding outside, the responses move to the destination once every participant has a response', () => {
  const outside = { ...dated, destinationExternal: true };
  assert.equal(weekendState(facts(outside), before), 'responses', 'a response is missing');
  assert.equal(weekendState(facts({ ...outside, everyoneResponded: true }), before), 'destination');
  assert.equal(
    weekendState(facts({ ...dated, everyoneResponded: true }), before),
    'responses',
    'in the app the shortlist starts the step',
  );
  assert.equal(
    weekendState(facts({ ...outside, everyoneResponded: true, destination: 'Porto' }), before),
    'organisation',
    'the entered destination ends the step',
  );
});

test('F3.5 a date may be unfixed at the responses step, and at the destination step only with the destination finding outside', () => {
  const app = DEFAULT_SETTINGS;
  const outside = { ...DEFAULT_SETTINGS, destinationMode: 'external' } as const;
  assert.equal(mayUnfixDate('responses', app), true);
  assert.equal(mayUnfixDate('responses', outside), true);
  assert.equal(mayUnfixDate('destination', outside), true);
  assert.equal(mayUnfixDate('destination', app), false, 'rounds depend on the date');
  for (const state of ['dates', 'organisation', 'underway', 'settlement', 'archive'] as const) {
    assert.equal(mayUnfixDate(state, outside), false, state);
  }
  const datesOutside = { ...outside, datesMode: 'external' } as const;
  assert.equal(mayUnfixDate('responses', datesOutside), false, 'the poll runs outside');
  assert.equal(mayUnfixDate('destination', datesOutside), false, 'the poll runs outside');
});

test('F2.5 state model Weekend: the responses move to underway on the first day without a destination', () => {
  assert.equal(weekendState(facts(dated), '2027-09-22'), 'responses');
  assert.equal(weekendState(facts(dated), firstDay), 'underway');
});

test('F2.5 state model Weekend: the destination finding moves to underway on the first day without a destination', () => {
  const inApp = facts({ ...dated, shortlistTaken: true });
  assert.equal(weekendState(inApp, '2027-09-22'), 'destination');
  assert.equal(weekendState(inApp, firstDay), 'underway');
  const outside = facts({ ...dated, destinationExternal: true, everyoneResponded: true });
  assert.equal(weekendState(outside, '2027-09-22'), 'destination');
  assert.equal(weekendState(outside, firstDay), 'underway');
});

type W = {
  id: string;
  state: WeekendState;
  startsOn: string | null;
  endsOn: string | null;
  createdAt: string;
  closedAt: string | null;
};
const w = (id: string, state: WeekendState, startsOn: string | null, over: Partial<W> = {}): W => ({
  id,
  state,
  startsOn,
  endsOn: startsOn,
  createdAt: '2026-12-01T00:00:00.000Z',
  closedAt: null,
  ...over,
});

test('F2.10: the running weekend comes first', () => {
  const list = [
    w('archive', 'archive', '2026-06-17'),
    w('planned', 'responses', '2028-09-21'),
    w('settlement', 'settlement', '2027-06-10'),
    w('running', 'underway', '2027-09-23'),
  ];
  assert.equal(pickWeekend(list)?.id, 'running');
});

test('F2.10: without a running one the weekend in settlement', () => {
  const list = [
    w('archive', 'archive', '2026-06-17'),
    w('planned', 'dates', null),
    w('older-settlement', 'settlement', '2027-03-10'),
    w('settlement', 'settlement', '2027-09-23'),
  ];
  assert.equal(pickWeekend(list)?.id, 'settlement');
});

test('F2.10: then the next planned, dated ones before undated ones', () => {
  const list = [
    w('archive', 'archive', '2026-06-17'),
    w('undated', 'dates', null, { createdAt: '2026-11-01T00:00:00.000Z' }),
    w('later', 'organisation', '2029-09-20'),
    w('next', 'responses', '2028-09-21'),
  ];
  assert.equal(pickWeekend(list)?.id, 'next');
  const undated = [
    w('second', 'dates', null, { createdAt: '2026-12-02T00:00:00.000Z' }),
    w('first', 'dates', null, { createdAt: '2026-11-01T00:00:00.000Z' }),
  ];
  assert.equal(pickWeekend(undated)?.id, 'first');
});

test('F2.10: otherwise the youngest weekend in the archive, none without weekends', () => {
  const list = [
    w('2025', 'archive', '2025-09-18'),
    w('2027', 'archive', '2027-09-23'),
    w('2026', 'archive', '2026-06-17'),
  ];
  assert.equal(pickWeekend(list)?.id, '2027');
  assert.equal(pickWeekend([]), undefined);
});

const weekend = {
  title: 'Weekend 2027',
  startsOn: '2027-09-23',
  endsOn: '2027-09-26',
  destination: null,
};

test('F9.1: share text names the news of the state and ends with the link', () => {
  const url = 'https://hangover.example.org';
  const text = (state: WeekendState, over = {}, settings = DEFAULT_SETTINGS) =>
    shareText({ ...weekend, state, ...over }, settings, url, 'de');
  assert.equal(
    text('dates', { startsOn: null, endsOn: null }),
    'Weekend 2027: Die Terminumfrage läuft, bitte alle Vorschläge beantworten.\nhttps://hangover.example.org',
  );
  assert.equal(
    text('dates', { startsOn: null, endsOn: null }, { ...DEFAULT_SETTINGS, datesMode: 'external' }),
    'Weekend 2027: Der Termin wird ausserhalb der App gefunden.\nhttps://hangover.example.org',
  );
  assert.equal(
    text('responses'),
    'Weekend 2027 findet vom 23.09. bis 26.09.2027 statt. Wer ist dabei?\nhttps://hangover.example.org',
  );
  assert.match(
    text('organisation', { destination: 'Porto' }),
    /^Weekend 2027: Es geht nach Porto\./,
  );
  assert.match(text('settlement'), /Die Abrechnung steht/);
  assert.equal(
    shareText({ ...weekend, state: 'responses' }, DEFAULT_SETTINGS, url, 'en'),
    'Weekend 2027 takes place from Sep 23 to Sep 26, 2027. Who is going?\nhttps://hangover.example.org',
  );
  for (const state of ['dates', 'destination', 'underway', 'archive'] as const) {
    assert.ok(text(state).endsWith(`\n${url}`), state);
  }
});

test('F9.1, F12.4: share text of the destination finding, underway and the archive in both languages', () => {
  const url = 'https://hangover.example.org';
  const text = (state: WeekendState, lang: 'en' | 'de', settings = DEFAULT_SETTINGS) =>
    shareText({ ...weekend, state, destination: 'Porto' }, settings, url, lang);
  const outside = { ...DEFAULT_SETTINGS, destinationMode: 'external' as const };
  assert.equal(
    text('destination', 'de'),
    `Weekend 2027: Die Zielfindung läuft, bitte abstimmen.\n${url}`,
  );
  assert.equal(
    text('destination', 'en'),
    `Weekend 2027: Destination finding is running, please vote.\n${url}`,
  );
  assert.equal(
    text('destination', 'de', outside),
    `Weekend 2027: Das Ziel wird ausserhalb der App gefunden.\n${url}`,
  );
  assert.equal(
    text('destination', 'en', outside),
    `Weekend 2027: The destination is being found outside the app.\n${url}`,
  );
  for (const state of ['underway', 'archive'] as const) {
    assert.equal(text(state, 'de'), `Weekend 2027: Neuigkeiten in der App.\n${url}`, state);
    assert.equal(text(state, 'en'), `Weekend 2027: News in the app.\n${url}`, state);
  }
});

test('weekend input: dates both or none, end not before start', () => {
  const ok = createWeekendSchema.safeParse({
    title: 'W',
    startsOn: '2027-09-23',
    endsOn: '2027-09-26',
  });
  assert.equal(ok.success, true);
  assert.equal(createWeekendSchema.safeParse({ title: 'W' }).success, true);
  assert.equal(
    createWeekendSchema.safeParse({ title: 'W', startsOn: '2027-09-26', endsOn: '2027-09-23' })
      .success,
    false,
  );
  assert.equal(
    createWeekendSchema.safeParse({ title: 'W', startsOn: '2027-09-26' }).success,
    false,
  );
  assert.equal(createWeekendSchema.safeParse({ title: '  ' }).success, false);
});
