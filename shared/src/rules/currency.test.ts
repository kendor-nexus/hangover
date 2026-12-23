import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  CURRENCIES,
  CURRENCY_CHOICES,
  CURRENCY_CODES,
  currencyDigits,
  isCurrency,
  payersToChf,
  toChf,
} from './currency.ts';

describe('B7 conversion', () => {
  test('spec example: 45.50 EUR at rate 0.9350 gives 42.54 CHF', () => {
    assert.equal(toChf(4550, 'EUR', 935_000_000), 4254);
  });

  test('B7: rounds half up to rappen', () => {
    // 10.01 EUR × 0.5 = 5.005 CHF; rounding half to even would give 5.00.
    assert.equal(toChf(1001, 'EUR', 500_000_000), 501);
    assert.equal(toChf(1003, 'EUR', 500_000_000), 502);
    assert.equal(toChf(1000, 'EUR', 935_000_001), 935);
    // 1 IDR at 0.000046805, the smallest rate of the source on 14.12.2026, stays exact.
    assert.equal(toChf(500_000_000, 'IDR', 46_805), 23_403);
  });

  test('B7: francs stay francs at rate 1', () => {
    assert.equal(toChf(12_345, 'CHF', 1_000_000_000), 12_345);
  });

  test('currencies with zero or three decimals', () => {
    assert.equal(currencyDigits('CHF'), 2);
    assert.equal(currencyDigits('JPY'), 0);
    assert.equal(currencyDigits('TND'), 3);
    // 1000 JPY at 0.0056 = 5.60 CHF; 1.234 TND at 2.6 = 3.2084 CHF.
    assert.equal(toChf(1000, 'JPY', 5_600_000), 560);
    assert.equal(toChf(1234, 'TND', 2_600_000_000), 321);
  });

  test('large amounts stay exact', () => {
    assert.equal(toChf(999_999_999, 'EUR', 935_000_000), 934_999_999);
    assert.equal(toChf(9_007_199_254, 'EUR', 123_456_789_000), 1_111_999_897_782);
  });

  test('rejects amounts and rates that are not positive whole numbers, and unknown codes', () => {
    assert.throws(() => toChf(45.5, 'EUR', 935_000_000), RangeError);
    assert.throws(() => toChf(0, 'EUR', 935_000_000), RangeError);
    assert.throws(() => toChf(4550, 'EUR', 0), RangeError);
    assert.throws(() => toChf(4550, 'EUR', 0.935), RangeError);
    assert.throws(() => toChf(4550, 'euro', 935_000_000), RangeError);
    assert.throws(() => toChf(4550, 'XXX', 935_000_000), RangeError);
  });

  test('several payers: each further payer rounded alone, the first carries the rest (F7.11)', () => {
    // 0.10 EUR at 0.9 = 0.09 CHF; the second payer's 0.05 EUR give 0.045, rounded 0.05.
    assert.deepEqual(payersToChf([5, 5], 'EUR', 900_000_000), [4, 5]);
    assert.deepEqual(payersToChf([2549, 1001, 1000], 'EUR', 935_000_000), [2383, 936, 935]);
    assert.deepEqual(payersToChf([4550], 'EUR', 935_000_000), [4254]);
  });

  test('F7.11 B7: several payers add up to the converted total', () => {
    const payers = [1234, 5, 999, 1, 77_777];
    const total = payers.reduce((sum, amount) => sum + amount, 0);
    for (const rate of [1, 333_333_333, 935_000_000, 1_666_666_667, 150_000_000_000]) {
      const chf = payersToChf(payers, 'EUR', rate);
      assert.equal(
        chf.reduce((sum, amount) => sum + amount, 0),
        toChf(total, 'EUR', rate),
      );
      assert.deepEqual(
        chf.slice(1),
        payers.slice(1).map((amount) => toChf(amount, 'EUR', rate)),
      );
    }
  });

  test('rejects an empty list of payers', () => {
    assert.throws(() => payersToChf([], 'EUR', 935_000_000), RangeError);
  });
});

describe('Data catalog: currencies with their decimals after ISO 4217', () => {
  test('the catalogue', () => {
    assert.deepEqual(CURRENCIES, {
      AED: 2,
      ALL: 2,
      AUD: 2,
      BAM: 2,
      BRL: 2,
      CAD: 2,
      CHF: 2,
      CNY: 2,
      CZK: 2,
      DKK: 2,
      EGP: 2,
      EUR: 2,
      GBP: 2,
      GEL: 2,
      HKD: 2,
      HUF: 2,
      IDR: 2,
      ILS: 2,
      INR: 2,
      ISK: 0,
      JPY: 0,
      KRW: 0,
      MAD: 2,
      MDL: 2,
      MKD: 2,
      MXN: 2,
      MYR: 2,
      NOK: 2,
      NZD: 2,
      PHP: 2,
      PLN: 2,
      RON: 2,
      RSD: 2,
      SEK: 2,
      SGD: 2,
      THB: 2,
      TND: 3,
      TRY: 2,
      UAH: 2,
      USD: 2,
      ZAR: 2,
    });
  });

  test('every currency of the ECB that Frankfurter serves is in it', () => {
    const ecb = ['AUD', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF'];
    ecb.push('IDR', 'ILS', 'INR', 'ISK', 'JPY', 'KRW', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP');
    ecb.push('PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'USD', 'ZAR');
    assert.deepEqual(
      ecb.filter((code) => !isCurrency(code)),
      [],
    );
  });

  test('the decimals come from the catalogue, the same in every browser and on the server', () => {
    // Intl gives RSD 0 in Chromium 160 and 2 in Node 26, HUF and ALL 0 in both.
    assert.deepEqual(
      ['RSD', 'HUF', 'ALL', 'ISK', 'JPY', 'TND', 'CHF'].map(currencyDigits),
      [2, 2, 2, 0, 0, 3, 2],
    );
    // Belgrade: 12'000.00 RSD at 0.007809 are 93.71 CHF.
    assert.equal(toChf(1_200_000, 'RSD', 7_809_000), 9_371);
  });

  test('an unknown currency is refused', () => {
    assert.throws(() => currencyDigits('XXX'), RangeError);
    for (const code of ['XXX', 'eur', 'toString', 'KWD', '']) assert.equal(isCurrency(code), false);
  });
});

describe('F7.5 currencies of the form', () => {
  test('F7.5: the form offers every currency of the catalogue, CHF, EUR, GBP and USD first, then by code', () => {
    assert.deepEqual(CURRENCY_CHOICES.slice(0, 4), ['CHF', 'EUR', 'GBP', 'USD']);
    const rest = CURRENCY_CHOICES.slice(4);
    assert.deepEqual(rest, [...rest].sort());
    assert.deepEqual([...CURRENCY_CHOICES].sort(), [...CURRENCY_CODES]);
    // Outside the former fixed list of the form.
    for (const code of ['JPY', 'AED', 'EGP', 'MAD', 'TND', 'AUD']) {
      assert.ok(CURRENCY_CHOICES.includes(code), code);
    }
  });
});
