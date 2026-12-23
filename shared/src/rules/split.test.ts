import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { toChf } from './currency.ts';
import {
  evenShares,
  rescaleShares,
  setShare,
  shareFromPercent,
  splitEvenly,
  type Share,
} from './split.ts';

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

function amounts(shares: readonly Share[]): number[] {
  return shares.map((share) => share.amount);
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

describe('B8 even share', () => {
  test('spec example: 100.00 CHF on three persons gives 33.34, 33.33, 33.33', () => {
    assert.deepEqual(splitEvenly(10_000, 3, 0), [3334, 3333, 3333]);
  });

  test('B8: the rest rappen start at the offset and go around', () => {
    assert.deepEqual(splitEvenly(10_000, 3, 1), [3333, 3334, 3333]);
    assert.deepEqual(splitEvenly(10_000, 3, 2), [3333, 3333, 3334]);
    assert.deepEqual(splitEvenly(10_000, 3, 3), [3334, 3333, 3333]);
    assert.deepEqual(splitEvenly(10_000, 3, -1), [3333, 3333, 3334]);
    assert.deepEqual(splitEvenly(10_001, 3, 2), [3334, 3333, 3334]);
  });

  test('B8: with an offset changing from expense to expense nobody carries the rest more often', () => {
    const totals = [0, 0, 0];
    for (let offset = 0; offset < 6; offset++) {
      splitEvenly(10_000, 3, offset).forEach((share, person) => {
        totals[person] = (totals[person] ?? 0) + share;
      });
    }
    assert.deepEqual(totals, [20_000, 20_000, 20_000]);
  });

  test('B8: without a rest every person gets the same', () => {
    assert.deepEqual(splitEvenly(9000, 3, 1), [3000, 3000, 3000]);
    assert.deepEqual(splitEvenly(4550, 1, 7), [4550]);
  });

  test('B8: zero only as the result of rounding', () => {
    assert.deepEqual(splitEvenly(2, 3, 0), [1, 1, 0]);
  });

  test('rejects no persons and amounts or offsets that are not whole numbers', () => {
    assert.throws(() => splitEvenly(10_000, 0, 0), RangeError);
    assert.throws(() => splitEvenly(0, 3, 0), RangeError);
    assert.throws(() => splitEvenly(100.5, 3, 0), RangeError);
    assert.throws(() => splitEvenly(10_000, 2.5, 0), RangeError);
    assert.throws(() => splitEvenly(10_000, 3, 0.5), RangeError);
  });

  test('B8: property: shares add up to the amount and differ by at most one rappen', () => {
    const random = prng(8);
    for (let run = 0; run < 500; run++) {
      const amount = between(random, 1, 5_000_000);
      const count = between(random, 1, 12);
      const shares = splitEvenly(amount, count, between(random, 0, 50));
      assert.equal(shares.length, count);
      assert.equal(sum(shares), amount);
      assert.ok(Math.max(...shares) - Math.min(...shares) <= 1);
    }
  });

  test('B8: evenShares returns the split as shares, none set by hand', () => {
    assert.deepEqual(evenShares(10_000, ['a', 'b', 'c'], 0), [
      { person: 'a', amount: 3334, manual: false, changed: 0 },
      { person: 'b', amount: 3333, manual: false, changed: 0 },
      { person: 'c', amount: 3333, manual: false, changed: 0 },
    ]);
  });
});

describe('B11 uneven split', () => {
  const start = (): Share[] => evenShares(10_000, ['a', 'b', 'c'], 0);

  test('B11: spec examples for 100 CHF on three persons, changed one after the other', () => {
    const first = setShare(start(), 'a', 6000, 0);
    assert.deepEqual(first, [
      { person: 'a', amount: 6000, manual: true, changed: 1 },
      { person: 'b', amount: 2000, manual: false, changed: 0 },
      { person: 'c', amount: 2000, manual: false, changed: 0 },
    ]);
    const second = setShare(first, 'b', 3000, 0);
    assert.deepEqual(amounts(second), [6000, 3000, 1000]);
    const third = setShare(second, 'c', 5000, 0);
    assert.deepEqual(amounts(third), [2000, 3000, 5000]);
    const fourth = setShare(third, 'b', 15_000, 0);
    assert.deepEqual(fourth, [
      { person: 'a', amount: 100, manual: true, changed: 1 },
      { person: 'b', amount: 9800, manual: true, changed: 4 },
      { person: 'c', amount: 100, manual: true, changed: 3 },
    ]);
  });

  test('B11: a value below 1 % is raised to 1 %', () => {
    assert.deepEqual(amounts(setShare(start(), 'a', 0, 0)), [100, 4950, 4950]);
    assert.deepEqual(amounts(setShare(start(), 'a', -500, 0)), [100, 4950, 4950]);
  });

  test('B11: a value above the amount less 1 % for each other person is lowered to it', () => {
    assert.deepEqual(amounts(setShare(start(), 'a', 10_000, 0)), [9800, 100, 100]);
  });

  test('the rest is split evenly with the offset of the expense (B8)', () => {
    assert.deepEqual(amounts(setShare(start(), 'a', 5000, 0)), [5000, 2500, 2500]);
    assert.deepEqual(amounts(setShare(start(), 'a', 4999, 0)), [4999, 2501, 2500]);
    assert.deepEqual(amounts(setShare(start(), 'a', 4999, 1)), [4999, 2500, 2501]);
  });

  test('B11: if all others are set by hand, the one changed the longest ago adjusts', () => {
    const third = setShare(setShare(setShare(start(), 'a', 6000, 0), 'b', 3000, 0), 'c', 5000, 0);
    const next = setShare(third, 'c', 4000, 0);
    assert.deepEqual(amounts(next), [3000, 3000, 4000]);
    assert.deepEqual(
      next.map((share) => share.changed),
      [1, 2, 4],
    );
  });

  test('B11: equally old changes: the first in the list adjusts', () => {
    const shares: Share[] = [
      { person: 'a', amount: 5000, manual: true, changed: 1 },
      { person: 'b', amount: 3000, manual: true, changed: 1 },
      { person: 'c', amount: 2000, manual: true, changed: 2 },
    ];
    assert.deepEqual(amounts(setShare(shares, 'c', 1000, 0)), [6000, 3000, 1000]);
  });

  test('B11: rest too small for the oldest: the others share it in proportion, each with 1 %', () => {
    const shares: Share[] = [
      { person: 'a', amount: 2000, manual: true, changed: 1 },
      { person: 'b', amount: 3000, manual: true, changed: 2 },
      { person: 'c', amount: 5000, manual: true, changed: 3 },
    ];
    assert.deepEqual(amounts(setShare(shares, 'c', 7900, 0)), [840, 1260, 7900]);
  });

  test('B11: rest too small for the persons without a value: all others share it in proportion', () => {
    const second = setShare(setShare(start(), 'a', 6000, 0), 'b', 3000, 0);
    const next = setShare(second, 'b', 3950, 0);
    assert.deepEqual(amounts(next), [5186, 3950, 864]);
    assert.deepEqual(
      next.map((share) => share.manual),
      [true, true, false],
    );
  });

  test('B11: one person always carries the whole amount', () => {
    assert.deepEqual(setShare(evenShares(5000, ['a'], 0), 'a', 100, 0), [
      { person: 'a', amount: 5000, manual: true, changed: 1 },
    ]);
  });

  test('B11: 1 % of an amount that is no whole rappen is rounded up', () => {
    const shares = evenShares(250, ['a', 'b', 'c'], 0);
    assert.deepEqual(amounts(setShare(shares, 'a', 0, 0)), [3, 124, 123]);
    assert.deepEqual(amounts(setShare(shares, 'a', 250, 0)), [244, 3, 3]);
  });

  test('rejects unknown persons, values that are not whole rappen and too small amounts', () => {
    assert.throws(() => setShare(start(), 'x', 5000, 0), RangeError);
    assert.throws(() => setShare(start(), 'a', 50.5, 0), RangeError);
    assert.throws(() => setShare([], 'a', 50, 0), RangeError);
    assert.throws(() => setShare(evenShares(2, ['a', 'b', 'c'], 0), 'a', 1, 0), RangeError);
  });

  test('B11: percent is an input aid, rounded half up to rappen', () => {
    assert.equal(shareFromPercent(10_000, 60), 6000);
    assert.equal(shareFromPercent(3333, 15), 500);
    assert.equal(shareFromPercent(3333, 33.33), 1111);
    assert.equal(shareFromPercent(10_000, 0), 0);
    assert.deepEqual(
      amounts(setShare(start(), 'a', shareFromPercent(10_000, 60), 0)),
      [6000, 2000, 2000],
    );
    assert.throws(() => shareFromPercent(10_000, -1), RangeError);
    assert.throws(() => shareFromPercent(10_000, Number.NaN), RangeError);
  });

  test('B11: property: shares add up to the amount and none falls below 1 %', () => {
    const random = prng(11);
    for (let run = 0; run < 300; run++) {
      const total = between(random, 1000, 2_000_000);
      const persons = Array.from({ length: between(random, 1, 8) }, (_, i) => `p${i}`);
      const minimum = Math.ceil(total / 100);
      let shares = evenShares(total, persons, run);
      for (let change = 0; change < 12; change++) {
        const person = persons[between(random, 0, persons.length - 1)] ?? 'p0';
        const value = between(random, -1000, Math.floor(total * 1.2));
        shares = setShare(shares, person, value, run);
        assert.deepEqual(
          shares.map((share) => share.person),
          persons,
        );
        assert.equal(sum(amounts(shares)), total);
        assert.ok(shares.every((share) => share.amount >= minimum || persons.length === 1));
        const limit = total - (persons.length - 1) * minimum;
        const expected = persons.length === 1 ? total : Math.min(Math.max(value, minimum), limit);
        assert.equal(shares.find((share) => share.person === person)?.amount, expected);
      }
    }
  });

  test('B11: when the amount changes, the values set by hand scale by the same ratio', () => {
    const shares = setShare(setShare(start(), 'a', 6000, 0), 'b', 3000, 0);
    const doubled = rescaleShares(shares, 20_000, 0);
    assert.deepEqual(amounts(doubled), [12_000, 6000, 2000]);
    assert.deepEqual(
      doubled.map((share) => [share.manual, share.changed]),
      [
        [true, 1],
        [true, 2],
        [false, 0],
      ],
    );
  });

  test('when the rate changes, the values set by hand scale by the same ratio (F7.7)', () => {
    const before = toChf(10_000, 'EUR', 950_000_000);
    const after = toChf(10_000, 'EUR', 900_000_000);
    const shares: Share[] = [
      { person: 'a', amount: 5700, manual: true, changed: 1 },
      { person: 'b', amount: 2850, manual: true, changed: 2 },
      { person: 'c', amount: 950, manual: false, changed: 0 },
    ];
    assert.equal(sum(amounts(shares)), before);
    assert.deepEqual(amounts(rescaleShares(shares, after, 0)), [5400, 2700, 900]);
  });

  test('B11: scaling rounds so that the shares add up to the new amount', () => {
    const shares: Share[] = [
      { person: 'a', amount: 6000, manual: true, changed: 1 },
      { person: 'b', amount: 4000, manual: true, changed: 2 },
    ];
    assert.deepEqual(amounts(rescaleShares(shares, 3333, 0)), [2000, 1333]);
    const mixed: Share[] = [
      { person: 'a', amount: 6000, manual: true, changed: 1 },
      { person: 'b', amount: 2000, manual: false, changed: 0 },
      { person: 'c', amount: 2000, manual: false, changed: 0 },
    ];
    assert.deepEqual(amounts(rescaleShares(mixed, 10_001, 0)), [6001, 2000, 2000]);
  });

  test('without values set by hand the new amount is split evenly (B8)', () => {
    assert.deepEqual(amounts(rescaleShares(start(), 20_000, 0)), [6667, 6667, 6666]);
    assert.deepEqual(amounts(rescaleShares(start(), 20_000, 2)), [6667, 6666, 6667]);
  });

  test('B11: scaled values keep at least 1 %', () => {
    const shares: Share[] = [
      { person: 'a', amount: 9800, manual: true, changed: 1 },
      { person: 'b', amount: 100, manual: true, changed: 2 },
      { person: 'c', amount: 100, manual: true, changed: 3 },
    ];
    assert.deepEqual(amounts(rescaleShares(shares, 150, 0)), [146, 2, 2]);
  });

  test('B11: property: scaled shares add up to the new amount', () => {
    const random = prng(5);
    for (let run = 0; run < 300; run++) {
      const total = between(random, 1000, 2_000_000);
      const persons = Array.from({ length: between(random, 1, 8) }, (_, i) => `p${i}`);
      let shares = evenShares(total, persons, run);
      for (let change = 0; change < 3; change++) {
        const person = persons[between(random, 0, persons.length - 1)] ?? 'p0';
        shares = setShare(shares, person, between(random, 0, total), run);
      }
      const next = between(random, 1, 4_000_000);
      const scaled = rescaleShares(shares, next, run);
      assert.equal(sum(amounts(scaled)), next);
      assert.deepEqual(
        scaled.map((share) => [share.person, share.manual, share.changed]),
        shares.map((share) => [share.person, share.manual, share.changed]),
      );
    }
  });

  test('rejects a new amount that is not a positive whole number', () => {
    assert.throws(() => rescaleShares(start(), 0, 0), RangeError);
    assert.throws(() => rescaleShares(start(), 99.5, 0), RangeError);
  });
});
