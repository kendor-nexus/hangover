import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { expenseUpdateSchema, uuidv7 } from '@hangover/shared';
import { listHistory } from '../../core/history.ts';
import { contextFor, NOW, seedPeople, seedWeekend } from '../../core/test-support.ts';
import { testDatabase } from '../../db/test-db.ts';
import { fakeRate } from '../../external/fake-rates.ts';
import { fakeExternal, type RateSource } from '../../external/index.ts';
import type { JobEnv } from '../../jobs/scheduler.ts';
import { saveExpense } from './expenses.ts';
import { readRates, settlementOf } from './overview.ts';
import { retryRates } from './rates.ts';

// The job of every minute that fetches missing rates (F7.6, F10.6), at store level.

type Answer = 'rate' | 'none' | 'fail';

/** Exchange service that answers as `answer.current` says and notes every question. */
function service(answer: { current: Answer }) {
  const asked: string[] = [];
  const rates: RateSource = {
    async rate(currency, date) {
      asked.push(`${currency} ${date}`);
      if (answer.current === 'fail') throw new Error('service unreachable');
      const rate = answer.current === 'rate' ? fakeRate(currency, date) : null;
      return rate === null ? null : { rate, date };
    },
  };
  return { asked, external: { ...fakeExternal(), rates } };
}

/** Weekend of Renzo and Pöl in its own database, the job environment and a way to enter expenses. */
function setup(t: TestContext, rates: RateSource) {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const weekendId = seedWeekend(contextFor(db, people.admin), people);
  const external = { ...fakeExternal(), rates };
  const ctx = contextFor(db, people.participant, { external });
  const errors: object[] = [];
  const job = (now: Date): JobEnv => ({
    db,
    timeZone: 'Europe/Zurich',
    progress: [],
    files: ctx.files,
    external,
    now,
    log: { error: (details) => errors.push(details), info: () => undefined },
  });
  const expense = (currency: string, date: string) =>
    saveExpense(
      ctx,
      weekendId,
      uuidv7(),
      expenseUpdateSchema.parse({
        title: `Znacht in ${currency}`,
        date,
        amount: 18_650,
        currency,
        payers: [{ personId: people.participant.personId }],
        shares: [
          { personId: people.organizer.personId },
          { personId: people.participant.personId },
        ],
      }),
    );
  return { db, ctx, weekendId, job, errors, expense };
}

/** The job does not wait for the service; its answer has arrived after the next turn. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

test('F10.6, F7.6: the job of every minute stores a missing rate, of the expense day or today for a day ahead, and the expenses count', async (t) => {
  const answer = { current: 'rate' as Answer };
  const { asked, external } = service(answer);
  const s = setup(t, external.rates);
  // Entered while the service was away: no rate yet, the expenses stay out of the balances.
  s.expense('EUR', '2027-02-20');
  s.expense('USD', '2027-09-24');
  assert.deepEqual(readRates(s.db, s.weekendId), []);
  assert.equal(settlementOf(s.ctx, s.weekendId).missingRate.length, 2);

  retryRates(s.job(NOW));
  await settled();
  assert.deepEqual(asked.sort(), ['EUR 2027-02-20', 'USD 2027-03-01']);
  assert.deepEqual(readRates(s.db, s.weekendId), [
    { currency: 'EUR', rateBillionths: fakeRate('EUR', '2027-02-20'), date: '2027-02-20' },
    { currency: 'USD', rateBillionths: fakeRate('USD', '2027-03-01'), date: '2027-03-01' },
  ]);
  assert.deepEqual(settlementOf(s.ctx, s.weekendId).missingRate, []);
  const recorded = listHistory(s.ctx, s.weekendId).filter((h) => h.subjectType === 'rate');
  assert.deepEqual(recorded.map((h) => h.subjectId).sort(), ['EUR', 'USD']);
  assert.deepEqual(s.errors, []);

  // With every rate known the job asks nothing.
  retryRates(s.job(new Date(NOW.getTime() + 60_000)));
  await settled();
  assert.equal(asked.length, 2);
});

test('F10.6, F7.6: after a failed or empty answer the job asks again for the currency only after 15 minutes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW.getTime() });
  const answer = { current: 'fail' as Answer };
  const { asked, external } = service(answer);
  const s = setup(t, external.rates);
  s.expense('GBP', '2027-02-26');
  const minute = (n: number) => {
    const at = NOW.getTime() + n * 60_000;
    t.mock.timers.setTime(at);
    retryRates(s.job(new Date(at)));
    return settled();
  };

  // The service fails: the job logs it, and the next minutes leave the currency alone.
  await minute(0);
  assert.equal(asked.length, 1);
  assert.equal(s.errors.length, 1);
  await minute(1);
  await minute(14);
  assert.equal(asked.length, 1);

  // 15 minutes later it asks again; an empty answer waits once more.
  answer.current = 'none';
  await minute(15);
  assert.equal(asked.length, 2);
  assert.deepEqual(readRates(s.db, s.weekendId), []);
  await minute(29);
  assert.equal(asked.length, 2);

  answer.current = 'rate';
  await minute(30);
  assert.equal(asked.length, 3);
  assert.deepEqual(readRates(s.db, s.weekendId), [
    { currency: 'GBP', rateBillionths: fakeRate('GBP', '2027-02-26'), date: '2027-02-26' },
  ]);
  assert.deepEqual(settlementOf(s.ctx, s.weekendId).missingRate, []);
});
