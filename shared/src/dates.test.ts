import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clockOf, formatTime, timeOf } from './dates.ts';

test('F12.3: times in English with AM and PM, in German on the 24-hour clock', () => {
  const cases: [string, string, string][] = [
    ['14:30', '2:30\u00a0PM', '14:30'],
    ['00:00', '12:00\u00a0AM', '00:00'],
    ['00:05', '12:05\u00a0AM', '00:05'],
    ['09:00', '9:00\u00a0AM', '09:00'],
    ['12:00', '12:00\u00a0PM', '12:00'],
    ['12:30', '12:30\u00a0PM', '12:30'],
    ['13:05', '1:05\u00a0PM', '13:05'],
    ['23:59', '11:59\u00a0PM', '23:59'],
  ];
  for (const [time, en, de] of cases) {
    assert.equal(formatTime(time, 'en'), en, time);
    assert.equal(formatTime(time, 'de'), de, time);
  }
});

test('F12.3: the time of a moment follows the time zone of the place and the language', () => {
  // 12:30 UTC is 14:30 in Zurich in summer and 13:30 in London.
  const at = '2027-09-16T12:30:00.000Z';
  assert.equal(clockOf(at, 'Europe/Zurich', 'en'), '2:30\u00a0PM');
  assert.equal(clockOf(at, 'Europe/Zurich', 'de'), '14:30');
  assert.equal(clockOf(at, 'Europe/London', 'en'), '1:30\u00a0PM');
  // Fields and comparisons keep HH:mm in every language.
  assert.equal(timeOf(at, 'Europe/Zurich'), '14:30');
});
