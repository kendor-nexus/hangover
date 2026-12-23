import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { balances, settle, type Balance, type ExpenseAmounts, type Payment } from './settlement.ts';
import { splitEvenly } from './split.ts';

/** Reproducible pseudo random numbers in [0, 1) for property tests (mulberry32). */
function prng(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function between(random: () => number, low: number, high: number): number {
  return low + Math.floor(random() * (high - low + 1));
}

/** Balances with the id as name, in the given order. */
function people(entries: Record<string, number>): Balance[] {
  return Object.entries(entries).map(([id, balance]) => ({ id, name: id, balance }));
}

/** Applies the payments as if they were made and returns the balances left. */
function applyPayments(start: readonly Balance[], payments: readonly Payment[]): number[] {
  const left = new Map(start.map((entry) => [entry.id, entry.balance]));
  for (const payment of payments) {
    left.set(payment.from, (left.get(payment.from) ?? Number.NaN) + payment.amount);
    left.set(payment.to, (left.get(payment.to) ?? Number.NaN) - payment.amount);
  }
  return [...left.values()];
}

/** Smallest number of payments by brute force: persons less the most zero-sum groups. */
function minimumPayments(values: readonly number[]): number {
  const maxGroups = (rest: readonly number[]): number => {
    const [first, ...others] = rest;
    if (first === undefined) return 0;
    let best = 0;
    for (let mask = 0; mask < 1 << others.length; mask++) {
      let total = first;
      const remaining: number[] = [];
      others.forEach((value, i) => {
        if (mask & (1 << i)) total += value;
        else remaining.push(value);
      });
      if (total === 0) best = Math.max(best, 1 + maxGroups(remaining));
    }
    return best;
  };
  const nonzero = values.filter((value) => value !== 0);
  return nonzero.length - maxGroups(nonzero);
}

/** Random balances that add up to zero, from a small set of values so that groups occur. */
function randomBalances(random: () => number, count: number, unit: number): Balance[] {
  const values = Array.from({ length: count - 1 }, () => between(random, -4, 4) * unit);
  values.push(-values.reduce((total, value) => total + value, 0));
  return values.map((balance, i) => ({ id: `p${i}`, name: `Person ${i}`, balance }));
}

describe('B9 balance', () => {
  test('paid − own shares + payments made − payments received', () => {
    const expenses: ExpenseAmounts[] = [
      {
        payers: [{ person: 'a', amount: 9000 }],
        shares: [
          { person: 'a', amount: 3000 },
          { person: 'b', amount: 3000 },
          { person: 'c', amount: 3000 },
        ],
      },
      {
        payers: [
          { person: 'b', amount: 3000 },
          { person: 'c', amount: 1500 },
        ],
        shares: [
          { person: 'a', amount: 1500 },
          { person: 'b', amount: 1500 },
          { person: 'c', amount: 1500 },
        ],
      },
    ];
    const payments = [{ from: 'c', to: 'a', amount: 1000 }];
    assert.deepEqual(
      balances(['a', 'b', 'c', 'd'], expenses, payments),
      new Map([
        ['a', 3500],
        ['b', -1500],
        ['c', -2000],
        ['d', 0],
      ]),
    );
  });

  test('B9: no expenses and no payments give zero for everyone', () => {
    assert.deepEqual(
      balances(['a', 'b'], [], []),
      new Map([
        ['a', 0],
        ['b', 0],
      ]),
    );
  });

  test('rejects an expense whose payers and shares differ (D3) and unknown persons', () => {
    const uneven = {
      payers: [{ person: 'a', amount: 100 }],
      shares: [{ person: 'b', amount: 99 }],
    };
    assert.throws(() => balances(['a', 'b'], [uneven], []), RangeError);
    const stranger = {
      payers: [{ person: 'x', amount: 100 }],
      shares: [{ person: 'a', amount: 100 }],
    };
    assert.throws(() => balances(['a', 'b'], [stranger], []), RangeError);
    assert.throws(() => balances(['a'], [], [{ from: 'a', to: 'x', amount: 5 }]), RangeError);
  });

  test('B9: property: all balances add up to zero', () => {
    const random = prng(9);
    for (let run = 0; run < 200; run++) {
      const persons = Array.from({ length: between(random, 2, 9) }, (_, i) => `p${i}`);
      const pick = (): string => persons[between(random, 0, persons.length - 1)] ?? 'p0';
      const expenses = Array.from({ length: between(random, 0, 15) }, (): ExpenseAmounts => {
        const payers = Array.from({ length: between(random, 1, 3) }, () => ({
          person: pick(),
          amount: between(random, 1, 100_000),
        }));
        const amount = payers.reduce((total, payer) => total + payer.amount, 0);
        const sharing = persons.filter(() => random() < 0.7);
        const among = sharing.length > 0 ? sharing : [pick()];
        const split = splitEvenly(amount, among.length, run);
        return { payers, shares: among.map((person, i) => ({ person, amount: split[i] ?? 0 })) };
      });
      const payments = Array.from({ length: between(random, 0, 4) }, () => ({
        from: pick(),
        to: pick(),
        amount: between(random, 1, 50_000),
      }));
      const result = balances(persons, expenses, payments);
      assert.equal(
        [...result.values()].reduce((total, value) => total + value, 0),
        0,
      );
    }
  });
});

describe('B10 settlement', () => {
  test('spec example: balances +200, −100, −100 give two payments of 100', () => {
    assert.deepEqual(settle(people({ anna: 20_000, beat: -10_000, carlo: -10_000 })), [
      { from: 'beat', to: 'anna', amount: 10_000 },
      { from: 'carlo', to: 'anna', amount: 10_000 },
    ]);
  });

  test('B10: all balances zero: no payments', () => {
    assert.deepEqual(settle(people({ anna: 0, beat: 0 })), []);
    assert.deepEqual(settle([]), []);
  });

  test('B10: finds the smallest number where paying the largest creditor first would need more', () => {
    assert.deepEqual(settle(people({ a: 400, b: 300, c: -300, d: -200, e: -200 })), [
      { from: 'c', to: 'b', amount: 300 },
      { from: 'd', to: 'a', amount: 200 },
      { from: 'e', to: 'a', amount: 200 },
    ]);
  });

  test('B10: larger amounts first among equally small solutions', () => {
    assert.deepEqual(settle(people({ a: 10_000, b: 3000, c: -7000, d: -6000 })), [
      { from: 'c', to: 'a', amount: 7000 },
      { from: 'd', to: 'a', amount: 3000 },
      { from: 'd', to: 'b', amount: 3000 },
    ]);
  });

  test('B10: equal amounts go by name, whatever the order of the input', () => {
    const expected = [
      { from: 'carlo', to: 'anna', amount: 100 },
      { from: 'dora', to: 'beat', amount: 100 },
    ];
    assert.deepEqual(settle(people({ anna: 100, beat: 100, carlo: -100, dora: -100 })), expected);
    assert.deepEqual(settle(people({ dora: -100, beat: 100, carlo: -100, anna: 100 })), expected);
  });

  test('B10: names sort as in German, umlauts with their base letter', () => {
    const input = [
      { id: 'z', name: 'Zora', balance: 100 },
      { id: 'ae', name: 'Ärni', balance: 100 },
      { id: 'm', name: 'Max', balance: -200 },
    ];
    assert.deepEqual(settle(input), [
      { from: 'm', to: 'ae', amount: 100 },
      { from: 'm', to: 'z', amount: 100 },
    ]);
  });

  test('rejects balances that do not add up to zero or are not whole rappen', () => {
    assert.throws(() => settle(people({ a: 100, b: -99 })), RangeError);
    assert.throws(() => settle(people({ a: 0.5, b: -0.5 })), RangeError);
    assert.throws(
      () =>
        settle([
          { id: 'a', name: 'A', balance: 1 },
          { id: 'a', name: 'B', balance: -1 },
        ]),
      RangeError,
    );
  });

  test('B10: property: smallest number of payments, debtors pay creditors, all settled', () => {
    const random = prng(10);
    for (let run = 0; run < 300; run++) {
      const input = randomBalances(random, between(random, 2, 8), between(random, 1, 3) * 50);
      const payments = settle(input);
      assert.ok(applyPayments(input, payments).every((value) => value === 0));
      assert.equal(payments.length, minimumPayments(input.map((entry) => entry.balance)));
      const balanceOf = new Map(input.map((entry) => [entry.id, entry.balance]));
      for (const payment of payments) {
        assert.ok(Number.isInteger(payment.amount) && payment.amount > 0);
        assert.ok((balanceOf.get(payment.from) ?? 0) < 0 && (balanceOf.get(payment.to) ?? 0) > 0);
      }
      const reversed = settle([...input].reverse());
      assert.deepEqual(reversed, payments);
    }
  });

  test('property: balances of B9 settled by B10 end at zero', () => {
    const random = prng(12);
    for (let run = 0; run < 100; run++) {
      const persons = Array.from({ length: between(random, 2, 8) }, (_, i) => `p${i}`);
      const expenses = Array.from({ length: between(random, 1, 10) }, (): ExpenseAmounts => {
        const payer = persons[between(random, 0, persons.length - 1)] ?? 'p0';
        const amount = between(random, 1, 100_000);
        const split = splitEvenly(amount, persons.length, run);
        return {
          payers: [{ person: payer, amount }],
          shares: persons.map((person, i) => ({ person, amount: split[i] ?? 0 })),
        };
      });
      const before = balances(persons, expenses, []);
      const payments = settle([...before].map(([id, balance]) => ({ id, name: id, balance })));
      const after = balances(persons, expenses, payments);
      assert.ok([...after.values()].every((value) => value === 0));
    }
  });

  test('B10: a large group is settled too, with at most one payment less than persons', () => {
    const random = prng(13);
    const input = Array.from({ length: 30 }, (_, i) => ({
      id: `p${i}`,
      name: `Person ${i}`,
      balance: between(random, -50_000, 50_000),
    }));
    const last = input[29];
    assert.ok(last !== undefined);
    last.balance -= input.reduce((total, entry) => total + entry.balance, 0);
    const payments = settle(input);
    assert.ok(payments.length <= 29);
    assert.ok(applyPayments(input, payments).every((value) => value === 0));
  });
});
