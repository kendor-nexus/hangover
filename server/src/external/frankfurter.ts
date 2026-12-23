import { rateFromNumber } from '@hangover/shared';
import type { DayRate, RateSource } from './index.ts';

const BASE = 'https://api.frankfurter.dev/v2/rate';
const TIMEOUT_MS = 5_000;

/**
 * Rates of Frankfurter (docs/03-arch.md, External services): francs per unit of a currency on a day,
 * the last known rate before it on days without one. An unknown currency or day gives null, a
 * failing service throws, so the job of the module tries again later.
 */
export function frankfurterRates(userAgent: string): RateSource {
  return {
    async rate(currency, date): Promise<DayRate | null> {
      const url = `${BASE}/${encodeURIComponent(currency)}/CHF?date=${encodeURIComponent(date)}`;
      const response = await fetch(url, {
        headers: { 'user-agent': userAgent, accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 404 || response.status === 422) return null;
      if (!response.ok) throw new Error(`Frankfurter answered ${response.status}`);
      const body = (await response.json()) as { date?: unknown; rate?: unknown };
      if (typeof body.rate !== 'number' || !(body.rate > 0) || typeof body.date !== 'string') {
        throw new Error('Frankfurter answered without a rate');
      }
      // Over the decimal text, not a product of floating point numbers.
      const rate = rateFromNumber(body.rate);
      if (rate === null) throw new Error('Frankfurter answered without a rate');
      return { rate, date: body.date };
    },
  };
}
