import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  buildExpense,
  categoryKey,
  categoryLines,
  defaultCategoryId,
  deletedPaymentIds,
  excursionExpense,
  ExpenseError,
  inChf,
  keepStoredShares,
  MAX_RATE,
  ledger,
  rateInputSchema,
  expenseInputSchema,
  expenseUpdateSchema,
  settlementPaymentId,
  type Expense,
  type ExpenseInput,
  type ExpensesOverview,
} from './expense.ts';
import {
  formatAmount,
  formatRate,
  parseAmount,
  parseRate,
  rateFromNumber,
  roundRate,
} from './money.ts';
import { CURRENCIES, currencyDigits, toChf } from './rules/currency.ts';
import { evenShares, setShare, type Share } from './rules/split.ts';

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

const between = (random: () => number, low: number, high: number) =>
  low + Math.floor(random() * (high - low + 1));
const sum = (values: readonly { amount: number }[]) =>
  values.reduce((total, value) => total + value.amount, 0);

// Person ids sort like UUIDv7, in the order the persons were created.
const A = 'p1-anna';
const B = 'p2-beat';
const C = 'p3-carl';
const NAMES = [
  { personId: A, name: 'Anna' },
  { personId: B, name: 'Beat' },
  { personId: C, name: 'Carl' },
];

function input(over: Partial<ExpenseInput> = {}): ExpenseInput {
  return {
    title: 'Nachtessen',
    date: '2027-09-16',
    amount: 10_000,
    currency: 'CHF',
    category: 'Restaurants',
    programItemId: null,
    payers: [{ personId: A }],
    shares: [{ personId: A }, { personId: B }, { personId: C }],
    ...over,
  };
}

function expense(over: Partial<ExpenseInput> & { id?: string; seq?: number } = {}): Expense {
  const { id = 'e1', seq = 1, ...rest } = over;
  const data = input(rest);
  const built = buildExpense(data, seq);
  return {
    id,
    seq,
    title: data.title,
    date: data.date,
    amount: data.amount,
    currency: data.currency,
    category: data.category ?? null,
    programItemId: null,
    createdBy: A,
    updatedAt: '2027-09-16T20:00:00.000Z',
    payers: built.payers,
    shares: built.shares,
    receipts: [],
  };
}

function overview(over: Partial<ExpensesOverview> = {}): ExpensesOverview {
  return {
    categories: [],
    rates: [],
    expenses: [],
    payments: [],
    history: [],
    notices: [],
    ...over,
  };
}

describe('F7.11, F7.12 payers', () => {
  test('the first payer carries the rest of the further payers', () => {
    const built = buildExpense(
      input({ payers: [{ personId: A }, { personId: B, amount: 2_500 }] }),
      1,
    );
    assert.deepEqual(built.payers, [
      { personId: A, amount: 7_500 },
      { personId: B, amount: 2_500 },
    ]);
  });

  test('F7.12: further payers above the expense are refused with the difference', () => {
    assert.throws(
      () =>
        buildExpense(
          input({
            payers: [
              { personId: A },
              { personId: B, amount: 6_000 },
              { personId: C, amount: 5_250 },
            ],
          }),
          1,
        ),
      (error: unknown) =>
        error instanceof ExpenseError &&
        error.code === 'payers_exceed' &&
        error.difference === 1_250,
    );
  });

  test('F7.11: a payer with nothing left falls away, a person pays only once', () => {
    const built = buildExpense(
      input({ payers: [{ personId: A }, { personId: B, amount: 10_000 }, { personId: C }] }),
      1,
    );
    assert.deepEqual(built.payers, [{ personId: B, amount: 10_000 }]);
    assert.throws(
      () => buildExpense(input({ payers: [{ personId: A }, { personId: A, amount: 1 }] }), 1),
      ExpenseError,
    );
  });
});

describe('F7.3, B8 even split with the running number', () => {
  test('first expense: 33.34, 33.33, 33.33; second: 33.33, 33.34, 33.33', () => {
    assert.deepEqual(
      buildExpense(input(), 1).shares.map((s) => s.amount),
      [3_334, 3_333, 3_333],
    );
    assert.deepEqual(
      buildExpense(input(), 2).shares.map((s) => s.amount),
      [3_333, 3_334, 3_333],
    );
    assert.deepEqual(
      buildExpense(input(), 4).shares.map((s) => s.amount),
      [3_334, 3_333, 3_333],
    );
  });

  test('B8: persons stand in the order of their ids, whatever the order of the input', () => {
    const built = buildExpense(
      input({ shares: [{ personId: C }, { personId: A }, { personId: B }] }),
      1,
    );
    assert.deepEqual(
      built.shares.map((s) => s.personId),
      [A, B, C],
    );
  });

  test('a share of 0 only as the result of rounding', () => {
    assert.deepEqual(
      buildExpense(input({ amount: 1 }), 2).shares.map((s) => s.amount),
      [0, 1, 0],
    );
  });
});

describe('F7.3, F7.10, B11 shares set by hand', () => {
  test('a share by hand stays, the rest is split evenly among the others', () => {
    const built = buildExpense(
      input({
        shares: [{ personId: A, amount: 6_000, changed: 1 }, { personId: B }, { personId: C }],
      }),
      1,
    );
    assert.deepEqual(built.shares, [
      { personId: A, amount: 6_000, manual: true, changed: 1 },
      { personId: B, amount: 2_000, manual: false, changed: 0 },
      { personId: C, amount: 2_000, manual: false, changed: 0 },
    ]);
  });

  test('D3 B11: shares by hand must add up to the amount when nobody adjusts', () => {
    assert.throws(
      () =>
        buildExpense(
          input({
            shares: [
              { personId: A, amount: 6_000, changed: 1 },
              { personId: B, amount: 3_000, changed: 2 },
              { personId: C, amount: 500, changed: 3 },
            ],
          }),
          1,
        ),
      (error: unknown) => error instanceof ExpenseError && error.code === 'shares_sum',
    );
  });

  test('B11: a share by hand is at least 1 %, the others keep 1 % each', () => {
    assert.throws(
      () =>
        buildExpense(
          input({ shares: [{ personId: A, amount: 99, changed: 1 }, { personId: B }] }),
          1,
        ),
      (error: unknown) => error instanceof ExpenseError && error.code === 'share_minimum',
    );
    assert.throws(
      () =>
        buildExpense(
          input({ shares: [{ personId: A, amount: 9_950, changed: 1 }, { personId: B }] }),
          1,
        ),
      (error: unknown) => error instanceof ExpenseError && error.code === 'share_minimum',
    );
  });

  test('the four examples of B11 survive saving and reading back', () => {
    let shares: Share[] = buildExpense(input(), 1).shares.map((s) => ({
      person: s.personId,
      amount: s.amount,
      manual: s.manual,
      changed: s.changed,
    }));
    const steps: [string, number, number[]][] = [
      [A, 6_000, [6_000, 2_000, 2_000]],
      [B, 3_000, [6_000, 3_000, 1_000]],
      [C, 5_000, [2_000, 3_000, 5_000]],
      [B, 15_000, [100, 9_800, 100]],
    ];
    for (const [person, amount, expected] of steps) {
      shares = setShare(shares, person, amount, 0);
      const saved = buildExpense(
        input({
          shares: shares.map((s) =>
            s.manual
              ? { personId: s.person, amount: s.amount, changed: s.changed }
              : { personId: s.person },
          ),
        }),
        1,
      ).shares;
      assert.deepEqual(
        saved.map((s) => s.amount),
        expected,
      );
      shares = saved.map((s) => ({
        person: s.personId,
        amount: s.amount,
        manual: s.manual,
        changed: s.changed,
      }));
    }
  });
});

describe('F7.5, F7.7, B7 amounts in francs', () => {
  test('spec example: 45.50 EUR at 0.9350 gives 42.54 CHF, shares split the francs', () => {
    const chf = inChf(expense({ amount: 4_550, currency: 'EUR' }), 935_000_000)!;
    assert.equal(chf.total, 4_254);
    assert.deepEqual(chf.payers, [{ personId: A, amount: 4_254 }]);
    assert.deepEqual(
      chf.shares.map((s) => s.amount),
      [1_418, 1_418, 1_418],
    );
  });

  test('F7.5: without a rate there are no francs (Rate missing)', () => {
    assert.equal(inChf(expense({ currency: 'EUR' }), undefined), null);
  });

  test('F7.5: francs need no rate and keep the stored amounts', () => {
    const e = expense({ payers: [{ personId: A }, { personId: B, amount: 3_000 }] });
    assert.deepEqual(inChf(e, undefined), {
      total: 10_000,
      payers: e.payers,
      shares: e.shares.map(({ personId, amount }) => ({ personId, amount })),
    });
  });

  test('F7.7 B11: a new rate converts again and scales shares by hand in proportion', () => {
    const e = expense({
      currency: 'EUR',
      shares: [{ personId: A, amount: 6_000, changed: 1 }, { personId: B }, { personId: C }],
    });
    assert.deepEqual(
      inChf(e, 1_000_000_000)!.shares.map((s) => s.amount),
      [6_000, 2_000, 2_000],
    );
    assert.deepEqual(
      inChf(e, 900_000_000)!.shares.map((s) => s.amount),
      [5_400, 1_800, 1_800],
    );
  });

  test('F7.11 B7: several payers in a foreign currency are rounded one by one, the first takes the rest', () => {
    const e = expense({
      amount: 10_001,
      currency: 'EUR',
      payers: [{ personId: A }, { personId: B, amount: 3_333 }, { personId: C, amount: 3_333 }],
    });
    const chf = inChf(e, 935_000_000)!;
    assert.deepEqual(
      chf.payers.map((p) => p.amount),
      [3_119, 3_116, 3_116],
    );
    assert.equal(chf.total, 9_351);
  });
});

describe('D3 property: payers and shares add up to the amount, in the currency and in francs', () => {
  test('random amounts, persons, payers, shares by hand and rates', () => {
    const random = prng(20_270_916);
    const people = Array.from({ length: 8 }, (_, i) => `p${i}`);
    for (let round = 0; round < 2_000; round++) {
      const amount = between(random, 1, 5_000_000);
      const count = between(random, 1, 8);
      const persons = people.slice(0, count);
      const payerCount = between(random, 1, Math.min(4, count));
      const payers = persons
        .slice(0, payerCount)
        .map((personId, i) =>
          i === 0 ? { personId } : { personId, amount: between(random, 0, Math.floor(amount / 8)) },
        );
      const seq = between(random, 1, 50);
      let shares: Share[] = buildExpense(
        input({ amount, payers, shares: persons.map((personId) => ({ personId })) }),
        seq,
      ).shares.map((s) => ({ person: s.personId, amount: s.amount, manual: false, changed: 0 }));
      if (count > 1 && count * Math.ceil(amount / 100) <= amount) {
        for (let k = between(random, 0, 3); k > 0; k--) {
          const person = persons[between(random, 0, count - 1)]!;
          shares = setShare(shares, person, between(random, 0, amount), seq - 1);
        }
      }
      const data = input({
        amount,
        currency: random() < 0.5 ? 'CHF' : 'EUR',
        payers,
        shares: shares.map((s) =>
          s.manual
            ? { personId: s.person, amount: s.amount, changed: s.changed }
            : { personId: s.person },
        ),
      });
      const built = buildExpense(data, seq);
      assert.equal(sum(built.payers), amount, 'payers in the currency');
      assert.equal(sum(built.shares), amount, 'shares in the currency');
      const e = expense({ ...data, seq });
      const chf = inChf(e, between(random, 1, 3_000_000_000))!;
      assert.equal(sum(chf.payers), chf.total, 'payers in francs');
      assert.equal(sum(chf.shares), chf.total, 'shares in francs');
    }
  });
});

describe('F7.2, F7.9, D4 ledger', () => {
  test('balances add up to zero, settlement in francs only, expenses without rate left out', () => {
    const view = overview({
      rates: [{ currency: 'EUR', rateBillionths: 935_000_000, date: '2027-09-16' }],
      expenses: [
        expense({ id: 'e1', seq: 1, amount: 30_000, payers: [{ personId: A }] }),
        expense({
          id: 'e2',
          seq: 2,
          amount: 18_650,
          currency: 'EUR',
          category: 'Unterhaltung',
          payers: [{ personId: B }],
          shares: [{ personId: B }, { personId: C }],
        }),
        expense({ id: 'e3', seq: 3, amount: 5_000, currency: 'GBP', payers: [{ personId: C }] }),
      ],
      payments: [{ id: 'z1', fromId: C, toId: A, amount: 5_000, date: '2027-09-17', createdBy: C }],
    });
    const result = ledger(view, NAMES);
    // e1: A paid 300, each 100. e2: 186.50 EUR → 174.38 CHF, B and C 87.19 each (start at B).
    assert.equal(result.chf.get('e2')!.total, 17_438);
    assert.equal(result.chf.get('e3'), null);
    assert.deepEqual(result.missingRate, ['e3']);
    assert.deepEqual(Object.fromEntries(result.balances), {
      [A]: 30_000 - 10_000 - 5_000,
      [B]: 17_438 - 10_000 - 8_719,
      [C]: -10_000 - 8_719 + 5_000,
    });
    assert.equal(
      [...result.balances.values()].reduce((a, b) => a + b, 0),
      0,
    );
    assert.deepEqual(result.transfers, [
      { from: C, to: A, amount: 13_719 },
      { from: B, to: A, amount: 1_281 },
    ]);
    assert.equal(result.total, 47_438);
    assert.deepEqual(categoryLines({ ...view, categories: ['Restaurants'] }, result.chf), [
      { name: 'Restaurants', amount: 30_000 },
      { name: 'Unterhaltung', amount: 17_438 },
    ]);
    assert.deepEqual(Object.fromEntries(result.byPerson), {
      [A]: 10_000,
      [B]: 18_719,
      [C]: 18_719,
    });
  });
});

describe('F7.9 totals by category', () => {
  test('F7.9: totals by category include a line without category and group spellings, adding up to the total', () => {
    const view = overview({
      categories: ['Restaurants', 'Äpfel', 'Lodging'],
      rates: [{ currency: 'EUR', rateBillionths: 935_000_000, date: '2027-09-16' }],
      expenses: [
        expense({ id: 'e1', seq: 1, amount: 3_000, category: 'restaurants' }),
        expense({ id: 'e2', seq: 2, amount: 2_000, category: 'Restaurants' }),
        expense({ id: 'e3', seq: 3, amount: 1_000, category: 'äpfel' }),
        expense({ id: 'e4', seq: 4, amount: 500, category: 'ÄPFEL' }),
        expense({ id: 'e5', seq: 5, amount: 700, category: null }),
        expense({ id: 'e6', seq: 6, amount: 1_000, currency: 'EUR', category: null }),
        expense({ id: 'e7', seq: 7, amount: 400, category: 'Mitbringsel' }),
        // Without a rate it stays out of the total and out of every line (F7.5).
        expense({ id: 'e8', seq: 8, amount: 900, currency: 'GBP', category: null }),
      ],
    });
    const result = ledger(view, NAMES);
    const lines = categoryLines(view, result.chf);
    assert.deepEqual(lines, [
      { name: 'Restaurants', amount: 5_000 },
      { name: 'Äpfel', amount: 1_500 },
      { name: 'Lodging', amount: 0 },
      { name: 'Mitbringsel', amount: 400 },
      { name: null, amount: 700 + 935 },
    ]);
    assert.equal(sum(lines), result.total);
    assert.equal(categoryKey('Äpfel'), categoryKey('äPFEL'));
  });

  test('F7.9: without expenses lacking a category there is no line for them', () => {
    const view = overview({ categories: ['Restaurants'], expenses: [expense()] });
    assert.deepEqual(categoryLines(view, ledger(view, NAMES).chf), [
      { name: 'Restaurants', amount: 10_000 },
    ]);
  });
});

describe('B11, F11.1 shares a change keeps', () => {
  const stored = () =>
    expense({
      amount: 10_000,
      shares: [{ personId: A, amount: 6_000, changed: 1 }, { personId: B }, { personId: C }],
    });
  const amounts = (shares: ReturnType<typeof keepStoredShares>, amount: number, seq = 1) =>
    buildExpense(input({ amount, shares }), seq).shares.map((s) => [s.amount, s.manual]);

  test('B11, F11.1: shares passed back as stored scale with a new amount: 100 → 200 gives 120, 40, 40', () => {
    const e = stored();
    const returned = e.shares.map(({ personId, amount, changed }) => ({
      personId,
      amount,
      changed,
    }));
    assert.deepEqual(amounts(keepStoredShares({ amount: 20_000, shares: returned }, e), 20_000), [
      [12_000, true],
      [4_000, false],
      [4_000, false],
    ]);
    // The form's way, the even ones without amount, and left out: the same.
    const form = [{ personId: A, amount: 6_000, changed: 1 }, { personId: B }, { personId: C }];
    assert.deepEqual(
      keepStoredShares({ amount: 20_000, shares: form }, e),
      keepStoredShares({ amount: 20_000, shares: returned }, e),
    );
    assert.deepEqual(
      keepStoredShares({ amount: 20_000 }, e),
      keepStoredShares({ amount: 20_000, shares: returned }, e),
    );
    // A lower amount scales down instead of failing with share_minimum.
    assert.deepEqual(amounts(keepStoredShares({ amount: 5_000 }, e), 5_000), [
      [3_000, true],
      [1_000, false],
      [1_000, false],
    ]);
  });

  test('B11, F11.1: the same amount keeps the shares, which stay set by hand or even as stored', () => {
    const e = stored();
    const returned = e.shares.map(({ personId, amount }) => ({ personId, amount }));
    assert.deepEqual(keepStoredShares({ amount: 10_000, shares: returned }, e), [
      { personId: A, amount: 6_000, changed: 1 },
      { personId: B },
      { personId: C },
    ]);
  });

  test('B11, F11.1: changed shares stay as given', () => {
    const e = stored();
    const changed = [{ personId: A, amount: 5_000, changed: 2 }, { personId: B }, { personId: C }];
    assert.deepEqual(keepStoredShares({ amount: 20_000, shares: changed }, e), changed);
    const fewer = [{ personId: A }, { personId: B }];
    assert.deepEqual(keepStoredShares({ amount: 20_000, shares: fewer }, e), fewer);
    const even = [{ personId: A }, { personId: B }, { personId: C }];
    assert.deepEqual(keepStoredShares({ amount: 20_000, shares: even }, e), even);
  });

  test('F11.1: only a change may leave the shares out; null unlinks the excursion, left out it is kept', () => {
    const { shares, ...rest } = input();
    assert.ok(shares.length > 0);
    assert.equal(expenseInputSchema.safeParse(rest).success, false);
    assert.equal(expenseUpdateSchema.safeParse(rest).success, true);
    assert.equal(expenseUpdateSchema.parse({ ...rest, programItemId: null }).programItemId, null);
    assert.equal(
      expenseUpdateSchema.parse({ ...rest, programItemId: undefined }).programItemId,
      undefined,
    );
  });
});

describe('F6.5 expense of an excursion', () => {
  test('F6.5: suggests the persons signed up, all participants if nobody has signed up', () => {
    assert.deepEqual(
      excursionExpense({ id: 'x1', title: 'Surfkurs', attendees: [C, B] }, [A, B, C]),
      { title: 'Surfkurs', programItemId: 'x1', personIds: [B, C] },
    );
    assert.deepEqual(
      excursionExpense({ id: 'x1', title: 'Surfkurs', attendees: [] }, [A, B, C]).personIds,
      [A, B, C],
    );
  });
});

describe('amounts per language', () => {
  test('F12.3 decimal point, thousands per language, minus sign', () => {
    assert.equal(formatAmount(123_456_789, 'CHF', 'de'), '1’234’567.89');
    assert.equal(formatAmount(123_456_789, 'CHF', 'en'), '1,234,567.89');
    assert.equal(formatAmount(123_456_789, 'CHF', 'plain'), '1234567.89');
    assert.equal(formatAmount(-4_254, 'CHF', 'de'), '−42.54');
    assert.equal(formatAmount(1_500, 'JPY', 'de'), '1’500');
    assert.equal(formatAmount(0, 'CHF', 'en'), '0.00');
  });

  test('F12.3 reads typed amounts in the smallest unit of the currency', () => {
    assert.equal(parseAmount('1’234.50', 'CHF', 'de'), 123_450);
    assert.equal(parseAmount("1'234,5", 'EUR', 'de'), 123_450);
    assert.equal(parseAmount('1,234.50', 'EUR', 'en'), 123_450);
    // F12.3: a comma groups in English, so 1,500 is fifteen hundred, never 1.50.
    assert.equal(parseAmount('1,500', 'CHF', 'en'), 150_000);
    assert.equal(parseAmount('1,234,567.00', 'CHF', 'en'), 123_456_700);
    // F12.3: any other comma is a decimal point in English too, never a silent 1250.
    assert.equal(parseAmount('12,50', 'CHF', 'en'), 1_250);
    assert.equal(parseAmount('0,5', 'CHF', 'en'), 50);
    assert.equal(parseRate('0,935', 'en'), 935_000_000);
    for (const lang of ['en', 'de'] as const) {
      for (const [minor, currency] of [
        [123_456_789, 'CHF'],
        [1_200_000, 'JPY'],
        [4_254, 'ISK'],
      ] as const) {
        assert.equal(parseAmount(formatAmount(minor, currency, lang), currency, lang), minor);
      }
    }
    assert.equal(parseAmount(' 12 ', 'CHF'), 1_200);
    assert.equal(parseAmount('1500', 'JPY'), 1_500);
    assert.equal(parseAmount('abc', 'CHF'), null);
    assert.equal(parseAmount('', 'CHF'), null);
  });

  test('refuses more decimals than the currency has instead of rounding them away', () => {
    for (const text of ['12.345', '0.285', '1.005', '0.001', '1.2.3', '.5']) {
      assert.equal(parseAmount(text, 'CHF'), null, text);
    }
    assert.equal(parseAmount('45.50', 'JPY'), null);
    assert.equal(parseAmount('45.00', 'JPY'), 45);
    assert.equal(parseAmount('12.340', 'CHF'), 1_234);
    assert.equal(parseAmount('0.29', 'CHF'), 29);
    assert.equal(parseAmount('1.005', 'TND'), 1_005);
    assert.equal(parseAmount('9’999’999’999.99', 'CHF'), 999_999_999_999);
  });

  test('rates with four to nine decimals, exact', () => {
    assert.equal(formatRate(935_000_000), '0.9350');
    assert.equal(formatRate(929_540_000), '0.92954');
    assert.equal(formatRate(7_901_000), '0.007901');
    assert.equal(formatRate(46_805), '0.000046805');
    assert.equal(formatRate(1_000_000_000_000), '1000.0000');
    assert.equal(parseRate('0.9350'), 935_000_000);
    assert.equal(parseRate('0,007901', 'de'), 7_901_000);
    assert.equal(parseRate('0.000046805'), 46_805);
    assert.equal(parseRate('0.0000468054'), null, 'more than nine decimals');
    assert.equal(roundRate('0.0000468054'), 46_805);
    assert.equal(roundRate('0.0000468055'), 46_806);
    assert.equal(parseRate('1’000'), 1_000_000_000_000);
    assert.equal(parseRate('0'), null);
    assert.equal(roundRate('0.0000000004'), null);
    assert.equal(parseRate('1e-5'), null);
    for (const rate of [1, 46_805, 935_000_000, 1_000_000_000_000]) {
      assert.equal(parseRate(formatRate(rate)), rate);
    }
  });

  test('rates of an exchange service rounded over their decimal text (F7.6)', () => {
    assert.equal(rateFromNumber(0.000046805), 46_805);
    assert.equal(rateFromNumber(0.92946), 929_460_000);
    assert.equal(rateFromNumber(1e-7), 100);
    assert.equal(rateFromNumber(0.1 + 0.2), 300_000_000);
    assert.equal(rateFromNumber(0), null);
    assert.equal(rateFromNumber(Number.NaN), null);
  });
});

describe('Data catalog: limits of an expense and a rate', () => {
  const base = {
    title: 'Hotel',
    date: '2027-09-16',
    currency: 'CHF',
    payers: [{ personId: A }],
    shares: [{ personId: A }],
  };
  const ok = (over: Record<string, unknown>) =>
    expenseInputSchema.safeParse({ ...base, ...over }).success;

  test('at most 10 billion units of a currency of the catalogue', () => {
    assert.equal(ok({ amount: 1e12 }), true);
    assert.equal(ok({ amount: 1e12 + 1 }), false);
    assert.equal(ok({ amount: 1e10, currency: 'JPY' }), true);
    assert.equal(ok({ amount: 1e10 + 1, currency: 'JPY' }), false);
    assert.equal(ok({ amount: 1e13, currency: 'TND' }), true);
    assert.equal(ok({ amount: 100, currency: 'XXX' }), false);
  });

  test('a rate is decimal text above 0, at most 1000 francs per unit, at most nine decimals', () => {
    const ok = (rate: unknown) => rateInputSchema.safeParse({ rate }).success;
    assert.equal(ok('1000'), true);
    assert.equal(ok('1000.000000001'), false);
    assert.equal(ok('0.000000001'), true);
    assert.equal(ok('0.0000000001'), false);
    assert.equal(ok('0'), false);
    assert.equal(ok('0.000046805'), true);
    assert.equal(ok('-1'), false);
    assert.equal(ok('1e-5'), false);
  });

  test('a rate as a number, as an old client sends millionths, is refused', () => {
    const result = rateInputSchema.safeParse({ rate: 935_000 });
    assert.equal(result.success, false);
    assert.match(result.error!.issues[0]!.message, /decimal number of francs per unit as text/);
  });

  test('the largest expense at the largest rate still gives balances ', () => {
    const expense = {
      ...input({ amount: 1e10, currency: 'JPY' }),
      id: 'e1',
      seq: 1,
      createdBy: A,
      updatedAt: '',
      programItemId: null,
      category: null,
      receipts: [],
      ...buildExpense(input({ amount: 1e10, currency: 'JPY' }), 1),
    } as Expense;
    const result = ledger(
      {
        expenses: [expense],
        payments: [],
        rates: [{ currency: 'JPY', rateBillionths: MAX_RATE, date: null }],
      },
      NAMES,
    );
    assert.equal(result.total, 1e15);
    assert.equal(
      [...result.balances.values()].reduce((a, b) => a + b, 0),
      0,
    );
  });
});

describe('F7.20 settlement payment id', () => {
  const transfer = { from: B, to: A, amount: 10_000 };
  const payment = (fromId: string, toId: string, id = 'x') => ({
    id,
    fromId,
    toId,
    amount: 500,
    date: '2027-09-17',
    createdBy: A,
  });

  test('F7.20: two devices with the same state make the same id, a UUID', () => {
    const one = settlementPaymentId('w1', transfer, [], []);
    assert.equal(settlementPaymentId('w1', { ...transfer }, [], []), one);
    assert.match(one, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    // Payments of other pairs leave it as it is: ticking one line keeps the ids of the others.
    assert.equal(settlementPaymentId('w1', transfer, [payment(C, A), payment(A, B)], []), one);
  });

  test('F7.20: another weekend, pair, amount or an earlier payment of the pair makes another id', () => {
    const one = settlementPaymentId('w1', transfer, [], []);
    const others = [
      settlementPaymentId('w2', transfer, [], []),
      settlementPaymentId('w1', { ...transfer, from: C }, [], []),
      settlementPaymentId('w1', { ...transfer, to: C }, [], []),
      settlementPaymentId('w1', { ...transfer, amount: 10_001 }, [], []),
      settlementPaymentId('w1', transfer, [payment(B, A)], []),
    ];
    assert.equal(new Set([one, ...others]).size, 6);
  });

  test('F7.8, F7.20: after an earlier payment of the pair is deleted, the same settlement gets a new id', () => {
    // B pays A by hand (m1), ticks the settlement (its id), then m1 is deleted: the settlement asks
    // for the same amount again, while the pair has as many payments as before.
    const ticked = settlementPaymentId('w1', transfer, [payment(B, A, 'm1')], []);
    const again = settlementPaymentId('w1', transfer, [payment(B, A, ticked)], []);
    assert.notEqual(again, ticked);
    // The order of the payments does not matter.
    assert.equal(
      settlementPaymentId('w1', transfer, [payment(B, A, 'm1'), payment(B, A, 'm2')], []),
      settlementPaymentId('w1', transfer, [payment(B, A, 'm2'), payment(B, A, 'm1')], []),
    );
  });
  test('F7.8, F10.9: an id an existing or deleted payment has is not given again, on every device alike', () => {
    const plain = settlementPaymentId('w1', transfer, [], []);
    // The booked payment went to another payee: the pair B → A has no payment, as before the tick.
    const moved = [payment(B, C, plain)];
    const next = settlementPaymentId('w1', transfer, moved, []);
    assert.notEqual(next, plain);
    assert.match(next, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(settlementPaymentId('w1', { ...transfer }, [...moved], []), next);
    // A deleted one is taken just the same, and a taken next one leads one further.
    assert.equal(settlementPaymentId('w1', transfer, [], [plain]), next);
    const third = settlementPaymentId('w1', transfer, moved, [next]);
    assert.equal(new Set([plain, next, third]).size, 3);
    // Ids of other payments that no candidate meets change nothing.
    assert.equal(settlementPaymentId('w1', transfer, [], ['other']), plain);
  });

  test('F10.9: the deleted payments are the payments with an entry «deleted» in the history', () => {
    const entry = (
      action: 'created' | 'updated' | 'deleted',
      subjectType: string,
      subjectId: string,
    ) => ({
      action,
      subjectType,
      subjectId,
    });
    assert.deepEqual(
      deletedPaymentIds([
        entry('deleted', 'payment', 'p1'),
        entry('created', 'payment', 'p2'),
        entry('deleted', 'expense', 'e1'),
        entry('updated', 'payment', 'p1'),
      ]),
      ['p1'],
    );
  });
});

describe('B8, B11 the form and the store split alike', () => {
  test('after a proportional split the persons without a value share the rest by B8', () => {
    // Values by hand one after the other, then saved; random cases.
    const random = prng(9);
    for (let round = 0; round < 3_000; round++) {
      const count = between(random, 3, 10);
      const persons = Array.from({ length: count }, (_, i) => `p${String(i).padStart(2, '0')}`);
      const amount = between(random, count * 2, 50_000);
      const seq = between(random, 1, 30);
      let shares: Share[] = evenShares(amount, persons, seq - 1);
      const steps = between(random, 1, count - 1);
      for (let step = 0; step < steps; step++) {
        const person = persons[between(random, 0, count - 1)]!;
        try {
          shares = setShare(shares, person, between(random, 1, amount), seq - 1);
        } catch {
          break;
        }
      }
      const built = buildExpense(
        input({
          amount,
          payers: [{ personId: persons[0]! }],
          shares: shares.map((s) =>
            s.manual
              ? { personId: s.person, amount: s.amount, changed: s.changed }
              : { personId: s.person },
          ),
        }),
        seq,
      );
      assert.deepEqual(
        built.shares.map((s) => s.amount),
        shares.map((s) => s.amount),
        `round ${round}`,
      );
    }
  });
});

/** Rates of Frankfurter for every currency of the catalogue on 14.12.2026, francs per unit. */
const SOURCE_RATES: Readonly<Record<string, string>> = {
  AED: '0.23454',
  ALL: '0.010375',
  AUD: '0.56122',
  BAM: '0.47523',
  BRL: '0.14973',
  CAD: '0.59946',
  CNY: '0.129',
  CZK: '0.037948',
  DKK: '0.12436',
  EGP: '0.015886',
  EUR: '0.92946',
  GBP: '1.1139',
  GEL: '0.33269',
  HKD: '0.10991',
  HUF: '0.002525',
  IDR: '0.000046805',
  ILS: '0.25963',
  INR: '0.0093378',
  ISK: '0.0067903',
  JPY: '0.0053326',
  KRW: '0.00065036',
  MAD: '0.08435',
  MDL: '0.046375',
  MKD: '0.01507',
  MXN: '0.043275',
  MYR: '0.20645',
  NOK: '0.086504',
  NZD: '0.46379',
  PHP: '0.013443',
  PLN: '0.20805',
  RON: '0.17374',
  RSD: '0.0078991',
  SEK: '0.082424',
  SGD: '0.66431',
  THB: '0.025334',
  TND: '0.27814',
  TRY: '0.016821',
  UAH: '0.019015',
  USD: '0.86135',
  ZAR: '0.049254',
};

/** B7 computed exactly from the decimal text of the rate, rounded half up to rappen. */
function exactChf(amount: number, currency: string, rate: string): number {
  const [whole, fraction = ''] = rate.split('.');
  const numerator = BigInt(amount) * BigInt(whole! + fraction) * 100n;
  const denominator = 10n ** BigInt(currencyDigits(currency) + fraction.length);
  return Number((2n * numerator + denominator) / (2n * denominator));
}

describe('B7 precision: rates of the source exact, below 0.01 CHF up to 20 million units', () => {
  test('the table covers every currency of the catalogue but francs', () => {
    assert.deepEqual(
      Object.keys(SOURCE_RATES).sort(),
      Object.keys(CURRENCIES).filter((c) => c !== 'CHF'),
    );
  });

  for (const [currency, rate] of Object.entries(SOURCE_RATES)) {
    test(`${currency} at ${rate}`, () => {
      const stored = parseRate(rate);
      assert.ok(stored !== null);
      // The way of the exchange service: a JSON number, then rateFromNumber (F7.6).
      assert.equal(rateFromNumber(JSON.parse(rate) as number), stored, 'from the service');
      const unit = 10 ** currencyDigits(currency);
      for (const units of [1, 47, 12_345, 4_270_000, 20_000_000]) {
        const amount = units * unit;
        assert.equal(toChf(amount, currency, stored), exactChf(amount, currency, rate), `${units}`);
      }
    });
  }
});

describe('B7 precision: a rate with more than nine decimals moves an expense by at most 0.01 CHF', () => {
  test('property: rates with 10 to 14 decimals, amounts up to 20 million units', () => {
    const random = prng(18);
    for (let round = 0; round < 5_000; round++) {
      const decimals = between(random, 10, 14);
      const digits = Array.from({ length: decimals }, () => between(random, 0, 9)).join('');
      const rate = `${between(random, 0, 2)}.${digits}`;
      const stored = roundRate(rate);
      if (stored === null) continue;
      const currency = (['EUR', 'JPY', 'TND', 'IDR'] as const)[between(random, 0, 3)]!;
      const units = between(random, 1, 20_000_000);
      const amount = units * 10 ** currencyDigits(currency);
      const error = Math.abs(toChf(amount, currency, stored) - exactChf(amount, currency, rate));
      assert.ok(error <= 1, `${units} ${currency} at ${rate}: ${error} rappen`);
    }
  });

  test('B7: the worst case is exactly 0.01 CHF: half a billionth on 20 million units', () => {
    const rate = '0.0000000005';
    assert.equal(roundRate(rate), 1);
    assert.equal(toChf(2_000_000_000, 'EUR', 1) - exactChf(2_000_000_000, 'EUR', rate), 1);
  });
});

describe('F7.22 icon of a category', () => {
  test('F7.22: a renamed default keeps its fixed id, own categories and unknown names have none', () => {
    const overview = { defaults: { 'default-1': 'Reise', 'default-3': 'Restaurants' } };
    assert.equal(defaultCategoryId(overview, 'Reise'), 'default-1');
    assert.equal(defaultCategoryId(overview, 'reise'), 'default-1');
    assert.equal(defaultCategoryId(overview, 'Restaurants'), 'default-3');
    assert.equal(defaultCategoryId(overview, 'Transport'), null, 'the former name');
    assert.equal(defaultCategoryId(overview, 'Bier'), null);
    assert.equal(defaultCategoryId(overview, null), null);
    assert.equal(defaultCategoryId({}, 'Reise'), null, 'a state stored before v0.8.0');
  });
});
