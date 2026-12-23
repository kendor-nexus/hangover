import { dayIn, formatMoney, formatRate } from '@hangover/shared';
import type { Context, Env } from '../../core/context.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { recordHistory } from '../../core/history.ts';
import { assertOpen, authorize, bumpVersion } from '../../core/weekends.ts';
import { allRows, getRow, run, transaction, type Database } from '../../db/database.ts';
import type { JobEnv } from '../../jobs/scheduler.ts';

// Rates of the expenses module (F7.6, F7.7): entered by organizers or fetched from the exchange
// service; every change writes the history in its transaction (F7.19).

/** An organizer enters or changes the rate of a currency (F7.6); all its expenses follow (F7.7). */
export function setRate(ctx: Context, weekendId: string, currency: string, rate: number): void {
  transaction(ctx.db, () => {
    authorize(ctx, weekendId, 'rate.manage');
    assertOpen(ctx.db, weekendId);
    if (currency === 'CHF') throw invalid('Francs need no rate');
    const existing = getRow<{ rate: number }>(
      ctx.db,
      `SELECT rate_billionths AS rate FROM expense_rate
       WHERE weekend_id = ? AND currency = ?`,
      weekendId,
      currency,
    );
    if (existing?.rate === rate) return;
    run(
      ctx.db,
      `INSERT INTO expense_rate (weekend_id, currency, rate_billionths, rate_date, updated_at)
       VALUES (?, ?, ?, NULL, ?)
       ON CONFLICT (weekend_id, currency) DO UPDATE SET rate_billionths = excluded.rate_billionths,
         rate_date = NULL, updated_at = excluded.updated_at`,
      weekendId,
      currency,
      rate,
      ctx.now.toISOString(),
    );
    recordHistory(ctx, {
      weekendId,
      action: existing ? 'updated' : 'created',
      subjectType: 'rate',
      subjectId: currency,
      subjectLabel: currency,
      changes: [
        { field: 'rate', old: existing ? formatRate(existing.rate) : null, new: formatRate(rate) },
      ],
    });
    bumpVersion(ctx.db, weekendId);
  });
}

/** A currency an expense uses without a rate of the weekend, with the first such expense. */
type MissingRate = {
  weekendId: string;
  currency: string;
  date: string;
  createdBy: string;
};

/** Currencies without rate in open weekends, all or of one weekend (F7.6, F10.6). */
function missingRates(db: Database, weekendId?: string): MissingRate[] {
  const rows = allRows<{
    weekend_id: string;
    currency: string;
    spent_on: string;
    created_by: string;
  }>(
    db,
    `SELECT e.weekend_id, e.currency, e.spent_on, e.created_by FROM expense e
     JOIN weekend w ON w.id = e.weekend_id
     WHERE w.closed_at IS NULL AND e.currency <> 'CHF' ${weekendId ? 'AND e.weekend_id = ?' : ''}
       AND NOT EXISTS (SELECT 1 FROM expense_rate r
                       WHERE r.weekend_id = e.weekend_id AND r.currency = e.currency)
     ORDER BY e.weekend_id, e.seq`,
    ...(weekendId ? [weekendId] : []),
  );
  const first = new Map<string, MissingRate>();
  for (const row of rows) {
    const key = `${row.weekend_id} ${row.currency}`;
    if (!first.has(key)) {
      first.set(key, {
        weekendId: row.weekend_id,
        currency: row.currency,
        date: row.spent_on,
        createdBy: row.created_by,
      });
    }
  }
  return [...first.values()];
}

/**
 * Stores the rate of the exchange service as rate of the weekend, in the name of the person who
 * entered the first expense in that currency (F7.6); a rate entered meanwhile stays.
 */
function storeFetchedRate(
  ctx: Context,
  weekendId: string,
  currency: string,
  found: { rate: number; date: string },
): boolean {
  return transaction(ctx.db, () => {
    const still = missingRates(ctx.db, weekendId).some((m) => m.currency === currency);
    if (!still) return false;
    run(
      ctx.db,
      `INSERT INTO expense_rate (weekend_id, currency, rate_billionths, rate_date, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
      weekendId,
      currency,
      found.rate,
      found.date,
      ctx.now.toISOString(),
    );
    recordHistory(ctx, {
      weekendId,
      action: 'created',
      subjectType: 'rate',
      subjectId: currency,
      subjectLabel: currency,
      changes: [
        { field: 'rate', old: null, new: formatRate(found.rate) },
        { field: 'rateDate', old: null, new: found.date },
      ],
    });
    bumpVersion(ctx.db, weekendId);
    return true;
  });
}

/**
 * Refuses closing a weekend while an expense has no rate (F7.21): in the archive no rate can follow
 * (D6), and the expense would stay out of the balances for good. The message names the expenses.
 */
export function assertRatesComplete(ctx: Context, weekendId: string): void {
  const rows = allRows<{ title: string; amount: number; currency: string }>(
    ctx.db,
    `SELECT e.title, e.amount, e.currency FROM expense e
     WHERE e.weekend_id = ? AND e.currency <> 'CHF'
       AND NOT EXISTS (SELECT 1 FROM expense_rate r
                       WHERE r.weekend_id = e.weekend_id AND r.currency = e.currency)
     ORDER BY e.seq`,
    weekendId,
  );
  if (rows.length === 0) return;
  const list = rows
    .map((r) => `${r.title} (${formatMoney(r.amount, r.currency, 'en')})`)
    .join(', ');
  throw conflict(`Expenses without rate: ${list}`);
}

/** After a failed or empty answer, the same currency of a weekend waits this long (F7.6). */
const RETRY_MS = 15 * 60_000;

const lastTry = new Map<string, number>();
const asking = new Set<string>();

type RateEnv = Env & Pick<Context, 'now' | 'today'>;

/**
 * Fetches the missing rates of one or all open weekends from the exchange service and stores them
 * as rates of the weekend (F7.6, F10.6), outside of any order's transaction. The rate is the one
 * of the day of the first expense in the currency, today's if that day lies ahead.
 */
export async function fillRates(env: RateEnv, weekendId?: string): Promise<void> {
  for (const missing of missingRates(env.db, weekendId)) {
    const key = `${missing.weekendId} ${missing.currency}`;
    const last = lastTry.get(key);
    if (asking.has(key) || (last !== undefined && Date.now() - last < RETRY_MS)) continue;
    asking.add(key);
    try {
      const day = missing.date > env.today ? env.today : missing.date;
      const found = await env.external.rates.rate(missing.currency, day);
      if (!found) {
        lastTry.set(key, Date.now());
        continue;
      }
      lastTry.delete(key);
      storeFetchedRate(
        { ...env, actor: { personId: missing.createdBy, isAdmin: false }, viaKey: false },
        missing.weekendId,
        missing.currency,
        found,
      );
    } catch (error) {
      lastTry.set(key, Date.now());
      throw error;
    } finally {
      asking.delete(key);
    }
  }
}

/**
 * Rate of the exchange service for `currency` on `date`, today without date or for a day ahead,
 * in billionths of a franc per unit; 404 if the service knows none (F7.6).
 */
export async function suggestRate(
  ctx: Context,
  weekendId: string,
  currency: string,
  date = ctx.today,
): Promise<{ rateBillionths: number; date: string }> {
  authorize(ctx, weekendId, 'weekend.read');
  const found = await ctx.external.rates.rate(currency, date > ctx.today ? ctx.today : date);
  if (!found) throw notFound('Rate');
  return { rateBillionths: found.rate, date: found.date };
}

/** Job of the module: tries the missing rates again, at most every 15 minutes per currency. */
export function retryRates(env: JobEnv): void {
  // A job knows no address; storing a rate needs none and calls no hooks of other modules.
  const ctx: RateEnv = { ...env, baseUrl: '', today: dayIn(env.now, env.timeZone) };
  void fillRates(ctx).catch((error: unknown) =>
    env.log.error({ err: error }, 'rates could not be fetched'),
  );
}
