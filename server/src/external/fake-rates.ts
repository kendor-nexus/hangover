import type { RateSource } from './index.ts';

/** Rates of the fake in billionths on the first of a month; each further day adds 0.0001. */
const FAKE_RATES: Readonly<Record<string, number>> = {
  EUR: 935_000_000,
  GBP: 1_075_000_000,
  USD: 805_000_000,
};

/** The fake knows the rate of a day: base rate plus 0.0001 francs per day of the month. */
export function fakeRate(currency: string, date: string): number | null {
  const base = FAKE_RATES[currency];
  return base === undefined ? null : base + (Number(date.slice(8, 10)) - 1) * 100_000;
}

/** Fake of Frankfurter without network (docs/04-impl.md, Fakes of external services). */
export function fakeRates(): RateSource {
  return {
    async rate(currency, date) {
      const rate = fakeRate(currency, date);
      return rate === null ? null : { rate, date };
    },
  };
}
