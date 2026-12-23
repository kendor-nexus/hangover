import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatDate, formatRange } from './dates.ts';
import { langOf, listOf, plural } from './i18n.ts';

test('F12.1 German for every variant of German first, otherwise English', () => {
  assert.equal(langOf(['de-CH', 'en']), 'de');
  assert.equal(langOf(['de']), 'de');
  assert.equal(langOf('de-AT,de;q=0.9,en;q=0.8'), 'de');
  assert.equal(langOf(['en-GB', 'de-CH']), 'en');
  assert.equal(langOf(['fr-CH']), 'en');
  assert.equal(langOf([]), 'en');
  assert.equal(langOf(undefined), 'en');
});

test('F12.3 dates per language', () => {
  assert.equal(formatDate('2027-09-16', {}, 'en'), 'Sep 16, 2027');
  assert.equal(formatDate('2027-09-16', {}, 'de'), '16.09.2027');
  assert.equal(formatDate('2027-09-16', { weekday: true }, 'en'), 'Thu, Sep 16, 2027');
  assert.equal(formatDate('2027-09-16', { weekday: true }, 'de'), 'Do 16.09.2027');
  assert.equal(
    formatRange('2027-09-16', '2027-09-19', true, 'en'),
    'Thu, Sep 16 – Sun, Sep 19, 2027',
  );
  assert.equal(formatRange('2027-09-16', '2027-09-19', false, 'de'), '16.09. bis 19.09.2027');
});

test('F12.3 counts and lists per language', () => {
  assert.equal(plural(1, 'entry', 'entries', 'en'), 'entry');
  assert.equal(plural(2, 'Eintrag', 'Einträge', 'de'), 'Einträge');
  assert.equal(listOf(['Riga', 'Oslo', 'Bern'], 'en'), 'Riga, Oslo, and Bern');
  assert.equal(listOf(['Riga', 'Oslo', 'Bern'], 'de'), 'Riga, Oslo und Bern');
});
