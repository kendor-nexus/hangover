import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  dayIn as localDate,
  deletedPaymentIds,
  MAX_RECEIPT_BYTES,
  settlementPaymentId,
  toChf,
  uuidv7,
  type ExpensePayment,
} from '@hangover/shared';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { TOOLS } from '../../mcp/tools.ts';
import { addPerson, callerOf, signInAdmin, testApp } from '../../test-app.ts';
import { fakeRate } from '../../external/fake-rates.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');

/** Expenses through the API: store, rights, rates, settlement, export (F7, F11.1). */
async function setup(t: TestContext, dates = { startsOn: '2027-09-16', endsOn: '2027-09-19' }) {
  const { app, db } = await testApp(t, { files: true });
  const call = callerOf(app, { files: true });
  const admin = await signInAdmin(app, db);
  const person = (name: string) => addPerson(app, admin, name);
  // Created in this order, so B8 hands out the rest rappen in this order too.
  const orga = await person('Renzo');
  const anna = await person('Anna');
  const ben = await person('Ben');
  const carl = await person('Carl');
  const outside = await person('Sandor');
  const weekend = (
    await call(admin, 'POST', '/api/weekends', {
      title: 'Weekend 2027',
      ...dates,
      destination: 'Porto',
      participants: [
        { personId: orga.id, role: 'organizer' },
        { personId: anna.id, role: 'participant' },
        { personId: ben.id, role: 'participant' },
        { personId: carl.id, role: 'participant' },
      ],
    })
  ).body;
  const base = `/api/weekends/${weekend.id}`;
  const expense = (over: Json = {}) => ({
    title: 'Nachtessen',
    date: '2026-11-05',
    amount: 30_000,
    currency: 'CHF',
    category: 'Restaurants',
    payers: [{ personId: anna.id }],
    shares: [{ personId: orga.id }, { personId: anna.id }, { personId: ben.id }],
    ...over,
  });
  const order = async (cookie: string, type: string, payload: Json, id = uuidv7()) => {
    const baseVersion = (await call(cookie, 'GET', `${base}/snapshot?since=-1`)).body
      .version as number;
    return { id, type, baseVersion, payload };
  };
  return { app, db, call, admin, orga, anna, ben, carl, outside, base, weekend, expense, order };
}

const send = (s: Awaited<ReturnType<typeof setup>>, cookie: string, mutation: Json) =>
  s.call(cookie, 'POST', `${s.base}/mutations`, mutation);

test('F7.1, F7.11, F7.14, F7.19, F6.5 an expense with payers, shares, category and history', async (t) => {
  const s = await setup(t);
  const { call, anna, ben, orga, base } = s;
  const id = uuidv7();
  const item = uuidv7();
  const saved = await call(
    anna.cookie,
    'PUT',
    `${base}/expenses/items/${id}`,
    s.expense({
      amount: 10_000,
      category: 'Getränke',
      programItemId: item,
      payers: [{ personId: anna.id }, { personId: ben.id, amount: 3_000 }],
    }),
  );
  assert.equal(saved.status, 200);
  const [entry] = saved.body.expenses;
  assert.equal(entry.seq, 1);
  assert.equal(entry.createdBy, anna.id);
  assert.equal(entry.programItemId, item);
  assert.deepEqual(entry.payers, [
    { personId: anna.id, amount: 7_000 },
    { personId: ben.id, amount: 3_000 },
  ]);
  // B8: the first expense starts at the first of the persons, in the order they were created.
  assert.deepEqual(
    entry.shares.map((x: Json) => [x.personId, x.amount, x.manual]),
    [
      [orga.id, 3_334, false],
      [anna.id, 3_333, false],
      [ben.id, 3_333, false],
    ],
  );
  assert.ok(saved.body.categories.includes('Lodging'));
  assert.ok(saved.body.categories.includes('Getränke'), 'a new category joins the weekend');

  const changed = await call(
    ben.cookie,
    'PUT',
    `${base}/expenses/items/${id}`,
    s.expense({
      amount: 12_000,
      category: 'Getränke',
      payers: [{ personId: anna.id }, { personId: ben.id, amount: 3_000 }],
      shares: [{ personId: anna.id, amount: 6_000, changed: 1 }, { personId: ben.id }],
    }),
  );
  assert.equal(changed.status, 200, 'a payer may change the expense');
  const history = changed.body.history.filter((h: Json) => h.subjectId === id);
  assert.deepEqual(
    history.map((h: Json) => [h.action, h.personName]),
    [
      ['updated', 'Ben'],
      ['created', 'Anna'],
    ],
  );
  const fields = Object.fromEntries(history[0].changes.map((c: Json) => [c.field, c]));
  assert.deepEqual(fields.amount, { field: 'amount', old: '100.00 CHF', new: '120.00 CHF' });
  assert.deepEqual(fields.payers, {
    field: 'payers',
    old: 'Anna 70.00, Ben 30.00',
    new: 'Anna 90.00, Ben 30.00',
  });
  assert.deepEqual(fields.shares, {
    field: 'shares',
    old: 'Anna, Ben, Renzo',
    new: 'Anna 60.00, Ben',
  });
});

test('F7.12 further payers above the amount are refused with the difference', async (t) => {
  const s = await setup(t);
  const response = await s.call(
    s.anna.cookie,
    'PUT',
    `${s.base}/expenses/items/${uuidv7()}`,
    s.expense({
      amount: 10_000,
      payers: [{ personId: s.anna.id }, { personId: s.ben.id, amount: 11_250 }],
    }),
  );
  assert.equal(response.status, 400);
  assert.equal(response.body.error, 'validation');
  assert.equal(response.body.reason, 'payers_exceed');
  assert.match(response.body.message, /12\.50 CHF/);
  assert.deepEqual((await s.call(s.anna.cookie, 'GET', `${s.base}/expenses`)).body.expenses, []);
});

test('Users and access: own expenses and payments are entered or paid ones, organizers change all', async (t) => {
  const s = await setup(t);
  const { call, base, anna, ben, carl, orga, outside } = s;
  const id = uuidv7();
  const url = `${base}/expenses/items/${id}`;
  const data = s.expense({ payers: [{ personId: ben.id }] });
  assert.equal((await call(anna.cookie, 'PUT', url, data)).status, 200, 'entered by Anna');
  assert.equal((await call(outside.cookie, 'GET', `${base}/expenses`)).status, 404);
  assert.equal((await call(outside.cookie, 'PUT', url, data)).status, 404);
  assert.equal((await call(carl.cookie, 'PUT', url, data)).status, 403, 'neither entered nor paid');
  assert.equal((await call(carl.cookie, 'DELETE', url)).status, 403);
  assert.equal((await call(ben.cookie, 'PUT', url, data)).status, 200, 'Ben paid');
  assert.equal((await call(orga.cookie, 'DELETE', url)).status, 200, 'organizers delete all');
  assert.deepEqual((await call(anna.cookie, 'GET', `${base}/expenses`)).body.expenses, []);

  const payment = `${base}/expenses/payments/${uuidv7()}`;
  const paid = { fromId: ben.id, toId: anna.id, amount: 5_000 };
  assert.equal((await call(carl.cookie, 'PUT', payment, paid)).status, 200, 'anyone enters');
  assert.equal(
    (await call(anna.cookie, 'DELETE', payment)).status,
    403,
    'neither entered nor made',
  );
  assert.equal((await call(ben.cookie, 'PUT', payment, { ...paid, amount: 4_000 })).status, 200);
  assert.equal((await call(carl.cookie, 'DELETE', payment)).status, 200);

  const rate = `${base}/expenses/rates/RSD`;
  assert.equal((await call(anna.cookie, 'PUT', rate, { rate: '0.007901' })).status, 403);
  assert.equal((await call(orga.cookie, 'PUT', rate, { rate: '0.007901' })).status, 200);
});

test('F7.5, F7.6, F7.7, F10.6 rate of the first day, Rate missing, organizers set and change it', async (t) => {
  const s = await setup(t);
  const { call, base, anna, orga } = s;
  const eur = uuidv7();
  const saved = await call(
    anna.cookie,
    'PUT',
    `${base}/expenses/items/${eur}`,
    s.expense({ amount: 18_650, currency: 'EUR', date: '2026-11-05' }),
  );
  // The fake: 0.9350 on the first of a month, 0.0001 more each day; here the 5th.
  assert.deepEqual(saved.body.rates, [
    { currency: 'EUR', rateBillionths: 935_400_000, date: '2026-11-05' },
  ]);
  const created = saved.body.history.find((h: Json) => h.subjectType === 'rate');
  assert.equal(created.personName, 'Anna');
  assert.deepEqual(created.changes, [
    { field: 'rate', old: null, new: '0.9354' },
    { field: 'rateDate', old: null, new: '2026-11-05' },
  ]);

  // A day ahead takes today's rate; a currency the service does not know stays without one.
  const today = localDate(new Date(), 'Europe/Zurich');
  await call(
    anna.cookie,
    'PUT',
    `${base}/expenses/items/${uuidv7()}`,
    s.expense({ currency: 'GBP', date: '2030-01-30' }),
  );
  const rsd = uuidv7();
  const missing = await call(
    anna.cookie,
    'PUT',
    `${base}/expenses/items/${rsd}`,
    s.expense({ amount: 10_000, currency: 'RSD' }),
  );
  assert.deepEqual(
    missing.body.rates.map((r: Json) => [r.currency, r.rateBillionths, r.date]),
    [
      ['EUR', 935_400_000, '2026-11-05'],
      ['GBP', fakeRate('GBP', today), today],
    ],
  );
  let settlement = (await call(anna.cookie, 'GET', `${base}/expenses/settlement`)).body;
  assert.deepEqual(settlement.missingRate, [rsd]);
  const eurChf = toChf(18_650, 'EUR', 935_400_000);
  const gbpChf = toChf(30_000, 'GBP', fakeRate('GBP', today)!);
  assert.equal(settlement.total, eurChf + gbpChf, 'without rate not in the totals (F7.5)');

  assert.equal(
    (await call(orga.cookie, 'PUT', `${base}/expenses/rates/RSD`, { rate: '0.0085' })).status,
    200,
  );
  assert.equal(
    (await call(orga.cookie, 'PUT', `${base}/expenses/rates/EUR`, { rate: '1' })).status,
    200,
  );
  settlement = (await call(anna.cookie, 'GET', `${base}/expenses/settlement`)).body;
  assert.deepEqual(settlement.missingRate, []);
  assert.equal(
    settlement.total,
    18_650 + gbpChf + toChf(10_000, 'RSD', 8_500_000),
    'all of the currency converted anew',
  );
  const view = (await call(anna.cookie, 'GET', `${base}/expenses`)).body;
  const changes = view.history
    .filter((h: Json) => h.subjectType === 'rate')
    .map((h: Json) => [h.subjectLabel, h.action, h.personName, h.changes[0].old, h.changes[0].new]);
  assert.deepEqual(changes.slice(0, 2), [
    ['EUR', 'updated', 'Renzo', '0.9354', '1.0000'],
    ['RSD', 'created', 'Renzo', null, '0.0085'],
  ]);

  const suggestion = await call(
    anna.cookie,
    'GET',
    `${base}/expenses/rates/USD/suggestion?date=2026-12-02`,
  );
  assert.deepEqual(suggestion.body, {
    rateBillionths: 805_100_000,
    date: '2026-12-02',
  });
  assert.equal(
    (await call(anna.cookie, 'GET', `${base}/expenses/rates/RSD/suggestion`)).status,
    404,
  );
});

test('F7.6, F7.7, B7: a rate with nine decimals stays exact, a rate as a number is refused', async (t) => {
  const s = await setup(t);
  const { call, base, anna, orga } = s;
  const idr = uuidv7();
  await call(
    anna.cookie,
    'PUT',
    `${base}/expenses/items/${idr}`,
    s.expense({ amount: 500_000_000, currency: 'IDR' }),
  );
  const url = `${base}/expenses/rates/IDR`;
  // An old client sends millionths as a number: refused, nothing stored.
  const old = await call(orga.cookie, 'PUT', url, { rate: 47 });
  assert.equal(old.status, 400);
  assert.match(old.body.message, /decimal number of francs per unit as text/);
  for (const wrong of ['0.0000468051234', '1000.5', '0', '4.7e-5']) {
    assert.equal((await call(orga.cookie, 'PUT', url, { rate: wrong })).status, 400, wrong);
  }
  assert.deepEqual((await call(anna.cookie, 'GET', `${base}/expenses`)).body.rates, []);

  const saved = await call(orga.cookie, 'PUT', url, { rate: '0.000046805' });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.rates, [{ currency: 'IDR', rateBillionths: 46_805, date: null }]);
  const entry = saved.body.history.find((h: Json) => h.subjectType === 'rate');
  assert.deepEqual(entry.changes, [{ field: 'rate', old: null, new: '0.000046805' }]);
  // 5'000'000.00 IDR at 0.000046805 are 234.03 CHF, not 235.00 as with millionths.
  const settlement = (await call(anna.cookie, 'GET', `${base}/expenses/settlement`)).body;
  assert.equal(settlement.total, 23_403);
  // Only billionths are stored.
  assert.deepEqual(
    s.db
      .prepare('SELECT * FROM expense_rate')
      .all()
      .map(({ currency, rate_billionths }) => ({ currency, rate_billionths })),
    [{ currency: 'IDR', rate_billionths: 46_805 }],
  );
  assert.equal(
    s.db
      .prepare(`SELECT count(*) AS n FROM pragma_table_info('expense_rate') WHERE name = 'rate'`)
      .get()!.n,
    0,
    'no column in millionths',
  );
});

test('F7.13, F7.8, F7.2, B9, B10 payments and the fewest payments that settle all', async (t) => {
  const s = await setup(t);
  const { call, base, anna, ben, orga, outside } = s;
  await call(anna.cookie, 'PUT', `${base}/expenses/items/${uuidv7()}`, s.expense());
  let settlement = (await call(ben.cookie, 'GET', `${base}/expenses/settlement`)).body;
  const balance = (id: string) =>
    settlement.balances.find((b: Json) => b.personId === id).balance as number;
  assert.equal(balance(anna.id), 20_000);
  assert.equal(balance(ben.id), -10_000);
  assert.deepEqual(settlement.transfers, [
    { fromId: ben.id, toId: anna.id, amount: 10_000 },
    { fromId: orga.id, toId: anna.id, amount: 10_000 },
  ]);

  // Ticking off books the payment (F7.8).
  const paid = await call(ben.cookie, 'PUT', `${base}/expenses/payments/${uuidv7()}`, {
    fromId: ben.id,
    toId: anna.id,
    amount: 10_000,
  });
  assert.equal(paid.status, 200);
  assert.equal(paid.body.payments[0].date, localDate(new Date(), 'Europe/Zurich'));
  settlement = (await call(ben.cookie, 'GET', `${base}/expenses/settlement`)).body;
  assert.equal(balance(ben.id), 0);
  assert.deepEqual(settlement.transfers, [{ fromId: orga.id, toId: anna.id, amount: 10_000 }]);

  const same = { fromId: ben.id, toId: ben.id, amount: 100 };
  assert.equal(
    (await call(ben.cookie, 'PUT', `${base}/expenses/payments/${uuidv7()}`, same)).status,
    400,
  );
  const foreign = { fromId: outside.id, toId: ben.id, amount: 100 };
  const refused = await call(ben.cookie, 'PUT', `${base}/expenses/payments/${uuidv7()}`, foreign);
  assert.equal(refused.status, 400);
  assert.equal(refused.body.reason, 'not_a_participant', 'a device names it (F10.8)');
});

test('D5 a person with an expense or payment stays in the weekend, the expense stays changeable', async (t) => {
  const s = await setup(t);
  const { call, base, anna, ben, carl, admin, orga } = s;
  const id = uuidv7();
  await call(anna.cookie, 'PUT', `${base}/expenses/items/${id}`, s.expense());
  assert.equal((await call(admin, 'DELETE', `${base}/participants/${ben.id}`)).status, 409);
  await call(carl.cookie, 'PUT', `${base}/expenses/payments/${uuidv7()}`, {
    fromId: carl.id,
    toId: anna.id,
    amount: 100,
  });
  assert.equal((await call(admin, 'DELETE', `${base}/participants/${carl.id}`)).status, 409);
  const changed = s.expense({ shares: [{ personId: orga.id }, { personId: anna.id }] });
  assert.equal(
    (await call(orga.cookie, 'PUT', `${base}/expenses/items/${id}`, changed)).status,
    200,
  );
  assert.equal((await call(admin, 'DELETE', `${base}/participants/${ben.id}`)).status, 200);
});

test('D6, F2.6 expenses from the start of a weekend; in the archive expenses, rates and payments are locked', async (t) => {
  const s = await setup(t, { startsOn: '2025-09-18', endsOn: '2025-09-21' });
  const { call, base, anna, orga, ben } = s;
  const id = uuidv7();
  assert.equal(
    (await call(anna.cookie, 'PUT', `${base}/expenses/items/${id}`, s.expense())).status,
    200,
  );
  assert.equal((await call(orga.cookie, 'POST', `${base}/close`)).status, 200);
  const locked = [
    await call(anna.cookie, 'PUT', `${base}/expenses/items/${id}`, s.expense({ amount: 1 })),
    await call(anna.cookie, 'PUT', `${base}/expenses/items/${uuidv7()}`, s.expense()),
    await call(orga.cookie, 'DELETE', `${base}/expenses/items/${id}`),
    await call(orga.cookie, 'PUT', `${base}/expenses/rates/EUR`, { rate: '0.935' }),
    await call(ben.cookie, 'PUT', `${base}/expenses/payments/${uuidv7()}`, {
      fromId: ben.id,
      toId: anna.id,
      amount: 100,
    }),
    await s.app.inject({
      method: 'POST',
      url: `${base}/expenses/items/${id}/receipts`,
      headers: { cookie: anna.cookie, 'content-type': 'image/png' },
      payload: PNG,
    }),
  ];
  assert.deepEqual(
    locked.map((r) => ('status' in r ? r.status : r.statusCode)),
    [409, 409, 409, 409, 409, 409],
  );
  assert.equal((await call(anna.cookie, 'GET', `${base}/expenses`)).body.expenses.length, 1);
});

test('F7.18 receipts are pictures, every participant sees them, nobody else', async (t) => {
  const s = await setup(t);
  const { app, call, base, anna, ben, outside } = s;
  const id = uuidv7();
  await call(anna.cookie, 'PUT', `${base}/expenses/items/${id}`, s.expense());
  const upload = (body: Buffer, type: string) =>
    app.inject({
      method: 'POST',
      url: `${base}/expenses/items/${id}/receipts`,
      headers: { cookie: anna.cookie, 'content-type': type },
      payload: body,
    });
  assert.equal((await upload(PDF, 'image/png')).statusCode, 400, 'decided by the first bytes');
  for (const payload of [undefined, { a: 1 }]) {
    const wrong = await app.inject({
      method: 'POST',
      url: `${base}/expenses/items/${id}/receipts`,
      headers: { cookie: anna.cookie },
      ...(payload ? { payload } : {}),
    });
    assert.deepEqual([wrong.statusCode, wrong.json().reason], [400, 'wrong_content_type']);
  }
  const added = await upload(PNG, 'image/jpeg');
  assert.equal(added.statusCode, 201);
  const [receipt] = added.json().expenses[0].receipts;
  const file = await call(ben.cookie, 'GET', `${base}/expenses/receipts/${receipt.id}/file`);
  assert.equal(file.status, 200);
  assert.equal(file.headers['content-type'], 'image/png');
  assert.deepEqual(file.raw, PNG);
  assert.equal(
    (await call(outside.cookie, 'GET', `${base}/expenses/receipts/${receipt.id}/file`)).status,
    404,
  );
  const removed = await call(anna.cookie, 'DELETE', `${base}/expenses/receipts/${receipt.id}`);
  assert.deepEqual(removed.body.expenses[0].receipts, []);
  const history = removed.body.history.filter((h: Json) => h.subjectId === id);
  assert.deepEqual(
    history.slice(0, 2).map((h: Json) => [h.changes[0].old, h.changes[0].new]),
    [
      ['1', '0'],
      ['0', '1'],
    ],
  );
});

test('F10.2, F10.3 an expense and its receipt as orders: sent twice, carried out once', async (t) => {
  const s = await setup(t);
  const { call, base, anna } = s;
  const expenseId = uuidv7();
  const first = await s.order(anna.cookie, 'expenses.expense', { id: expenseId, ...s.expense() });
  const receipt = await s.order(anna.cookie, 'expenses.receipt', {
    id: uuidv7(),
    expenseId,
    type: 'image/png',
    data: PNG.toString('base64'),
  });
  for (const mutation of [first, first, receipt, receipt]) {
    assert.equal((await send(s, anna.cookie, mutation)).status, 200);
  }
  const repeat = await send(s, anna.cookie, first);
  assert.equal(repeat.body.duplicate, true);
  const view = (await call(anna.cookie, 'GET', `${base}/expenses`)).body;
  assert.equal(view.expenses.length, 1);
  assert.equal(view.expenses[0].receipts.length, 1);
  assert.equal(view.history.filter((h: Json) => h.action === 'created').length, 1);
});

test('F10.5 the change transferred last wins, the other person gets a notice, history keeps both', async (t) => {
  const s = await setup(t);
  const { call, base, anna, orga } = s;
  const id = uuidv7();
  await send(
    s,
    anna.cookie,
    await s.order(anna.cookie, 'expenses.expense', { id, ...s.expense() }),
  );
  // Anna changes the amount offline on the state she has; the organizer changes the title meanwhile.
  const offline = await s.order(anna.cookie, 'expenses.expense', {
    id,
    ...s.expense({ amount: 36_000 }),
  });
  const other = await send(
    s,
    orga.cookie,
    await s.order(orga.cookie, 'expenses.expense', { id, ...s.expense({ title: 'Znacht' }) }),
  );
  assert.equal(other.status, 200);
  assert.equal((await send(s, anna.cookie, offline)).status, 200);

  const forOrga = (await call(orga.cookie, 'GET', `${base}/expenses`)).body;
  assert.equal(forOrga.expenses[0].title, 'Nachtessen', 'the change transferred last wins');
  assert.equal(forOrga.expenses[0].amount, 36_000);
  assert.deepEqual(
    forOrga.notices.map((n: Json) => [n.expenseId, n.byName, n.title]),
    [[id, 'Anna', 'Nachtessen']],
  );
  const last = forOrga.history.find((h: Json) => h.subjectId === id);
  assert.deepEqual(
    last.changes.find((c: Json) => c.field === 'title'),
    { field: 'title', old: 'Znacht', new: 'Nachtessen' },
    'the overwritten state stays in the history',
  );
  assert.deepEqual((await call(anna.cookie, 'GET', `${base}/expenses`)).body.notices, []);
  const closed = await call(
    orga.cookie,
    'DELETE',
    `${base}/expenses/notices/${forOrga.notices[0].id}`,
  );
  assert.deepEqual(closed.body.notices, []);
});

test('F7.17 settlement as PDF and as Excel file with amounts, shares, balances and payments', async (t) => {
  const s = await setup(t);
  const { call, base, anna, ben } = s;
  await call(
    anna.cookie,
    'PUT',
    `${base}/expenses/items/${uuidv7()}`,
    s.expense({ amount: 123_456_00 }),
  );
  await call(
    anna.cookie,
    'PUT',
    `${base}/expenses/items/${uuidv7()}`,
    s.expense({ currency: 'RSD' }),
  );
  await call(ben.cookie, 'PUT', `${base}/expenses/payments/${uuidv7()}`, {
    fromId: ben.id,
    toId: anna.id,
    amount: 5_000,
  });
  const pdf = await call(ben.cookie, 'GET', `${base}/expenses/export.pdf?lang=de`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers['content-type'], 'application/pdf');
  assert.match(
    String(pdf.headers['content-disposition']),
    /filename="Abrechnung-Weekend-2027\.pdf"/,
  );
  assert.equal(pdf.raw.subarray(0, 5).toString(), '%PDF-');

  const xlsx = await call(ben.cookie, 'GET', `${base}/expenses/export.xlsx?lang=de`);
  assert.equal(xlsx.status, 200);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(xlsx.raw as unknown as ArrayBuffer);
  assert.deepEqual(
    book.worksheets.map((w) => w.name),
    ['Ausgaben', 'Zahlungen', 'Salden', 'Ausgleich'],
  );
  const expenses = book.getWorksheet('Ausgaben')!;
  assert.deepEqual((expenses.getRow(1).values as unknown[]).slice(1, 10), [
    'Datum',
    'Titel',
    'Kategorie',
    'Betrag',
    'Währung',
    'Kurs',
    'Betrag CHF',
    'Anna bezahlt',
    'Anna Anteil',
  ]);
  const row = expenses.getRow(2);
  assert.equal(row.getCell(7).value, 123_456);
  assert.equal(row.getCell(7).numFmt, '#,##0.00');
  assert.equal(row.getCell(8).value, 123_456, 'Anna paid');
  assert.equal(row.getCell(9).value, 41_152, 'Anna’s share');
  assert.equal(expenses.getRow(3).getCell(7).value, 'Kurs fehlt');
  const balances = book.getWorksheet('Salden')!;
  const annaRow = balances.getRow(2).values as unknown[];
  assert.deepEqual(annaRow.slice(1), ['Anna', 123_456, 41_152, 0, 50, 123_456 - 41_152 - 50]);
  const settlement = book.getWorksheet('Ausgleich')!;
  assert.equal(settlement.rowCount, 3, 'Ben and Renzo pay Anna');
  assert.equal(book.getWorksheet('Zahlungen')!.getRow(2).getCell(4).value, 50);
});

test('F7.8, F7.20 a settlement payment ticked on two devices counts once, an outdated or differing one is refused', async (t) => {
  const s = await setup(t);
  const { call, base, anna, ben, orga } = s;
  await call(anna.cookie, 'PUT', `${base}/expenses/items/${uuidv7()}`, s.expense());
  const read = async () => (await call(anna.cookie, 'GET', `${base}/expenses`)).body;
  const settlement = async () =>
    (await call(anna.cookie, 'GET', `${base}/expenses/settlement`)).body;
  const tick = (tr: Json, payments: ExpensePayment[]) => ({
    id: settlementPaymentId(
      s.weekend.id,
      { from: tr.fromId, to: tr.toId, amount: tr.amount },
      payments,
      [],
    ),
    fromId: tr.fromId,
    toId: tr.toId,
    amount: tr.amount,
  });
  const settle = async (cookie: string, payload: Json) =>
    send(s, cookie, await s.order(cookie, 'expenses.settle', payload));

  // Ben and Anna tick the same line, each on a device that has not seen the other one's tick.
  const payments = (await read()).payments;
  const [benToAnna, orgaToAnna] = (await settlement()).transfers;
  assert.deepEqual([benToAnna.fromId, orgaToAnna.fromId], [ben.id, orga.id]);
  assert.equal((await settle(ben.cookie, tick(benToAnna, payments))).status, 200);
  assert.equal((await settle(anna.cookie, tick(benToAnna, payments))).status, 200);
  // The other line of the same plan keeps its id and books as well.
  assert.equal((await settle(orga.cookie, tick(orgaToAnna, payments))).status, 200);
  assert.equal((await read()).payments.length, 2);
  let after = await settlement();
  assert.deepEqual(after.transfers, []);
  assert.deepEqual(
    after.balances.map((b: Json) => b.balance),
    [0, 0, 0, 0],
  );

  // A plan from before a payment of the pair, or above the debt, is outdated; so is a made-up id.
  await call(
    anna.cookie,
    'PUT',
    `${base}/expenses/items/${uuidv7()}`,
    s.expense({ title: 'Bar', amount: 6_000 }),
  );
  const older = (await read()).payments;
  const [next] = (await settlement()).transfers;
  assert.deepEqual([next.fromId, next.toId, next.amount], [ben.id, anna.id, 2_000]);
  await call(ben.cookie, 'PUT', `${base}/expenses/payments/${uuidv7()}`, {
    fromId: ben.id,
    toId: anna.id,
    amount: 500,
  });
  const late = await settle(anna.cookie, tick(next, older));
  assert.equal(late.status, 409);
  assert.equal(late.body.message, 'The settlement has changed');
  const current = (await read()).payments;
  assert.equal((await settle(anna.cookie, tick({ ...next, amount: 1_501 }, current))).status, 409);
  // A smaller amount below the debt, with the id its sender calculates for it, is refused as well (F7.8).
  const small = await settle(anna.cookie, tick({ ...next, amount: 1_400 }, current));
  assert.equal(small.status, 409);
  assert.equal(small.body.message, 'The settlement has changed');
  const madeUp = { id: uuidv7(), fromId: ben.id, toId: anna.id, amount: 1_500 };
  assert.equal((await settle(anna.cookie, madeUp)).status, 409);
  assert.equal((await read()).payments.length, 3);
  assert.equal((await settle(anna.cookie, tick({ ...next, amount: 1_500 }, current))).status, 200);
  after = await settlement();
  assert.equal(after.balances.find((b: Json) => b.personId === ben.id).balance, 0);
});

test('F10.9 a change made before another person deleted the expense does not bring it back', async (t) => {
  const s = await setup(t);
  const { call, base, anna, orga } = s;
  const id = uuidv7();
  await send(
    s,
    anna.cookie,
    await s.order(anna.cookie, 'expenses.expense', { id, ...s.expense() }),
  );
  const stale = await s.order(anna.cookie, 'expenses.expense', {
    id,
    ...s.expense({ title: 'Nachtessen korrigiert' }),
  });
  const deleted = await send(
    s,
    orga.cookie,
    await s.order(orga.cookie, 'expenses.expense.delete', { id }),
  );
  assert.equal(deleted.status, 200);
  const refused = await send(s, anna.cookie, stale);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.message, 'The expense was deleted');
  assert.equal(
    (await call(anna.cookie, 'PUT', `${base}/expenses/items/${id}`, s.expense())).status,
    409,
  );
  const view = (await call(orga.cookie, 'GET', `${base}/expenses`)).body;
  assert.deepEqual(view.expenses, []);
  assert.deepEqual(
    view.history.filter((h: Json) => h.subjectId === id).map((h: Json) => h.action),
    ['deleted', 'created'],
  );
});

test('F7.21, Data catalog: closing is refused while an expense has no rate; currencies of the catalogue', async (t) => {
  const s = await setup(t, { startsOn: '2025-09-18', endsOn: '2025-09-21' });
  const { call, base, anna, orga } = s;
  const burek = s.expense({ title: 'Burek', amount: 1_200_000, currency: 'RSD' });
  assert.equal(
    (await call(anna.cookie, 'PUT', `${base}/expenses/items/${uuidv7()}`, burek)).status,
    200,
  );
  const refused = await call(orga.cookie, 'POST', `${base}/close`);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.message, 'Expenses without rate: Burek (12,000.00 RSD)');
  // RSD has two decimals on the server as in every browser: 12'000.00 RSD at 0.007809.
  assert.equal(
    (await call(orga.cookie, 'PUT', `${base}/expenses/rates/RSD`, { rate: '0.007809' })).status,
    200,
  );
  assert.equal((await call(anna.cookie, 'GET', `${base}/expenses/settlement`)).body.total, 9_371);
  assert.equal((await call(orga.cookie, 'POST', `${base}/close`)).status, 200);

  const other = await setup(t);
  const unknown = other.expense({ currency: 'XXX' });
  const put = (body: Json) =>
    other.call(other.anna.cookie, 'PUT', `${other.base}/expenses/items/${uuidv7()}`, body);
  assert.equal((await put(unknown)).status, 400);
  assert.equal((await put(other.expense({ currency: 'JPY', amount: 1e10 + 1 }))).status, 400);
  assert.equal(
    (await other.call(other.orga.cookie, 'PUT', `${other.base}/expenses/rates/XXX`, { rate: '1' }))
      .status,
    400,
  );
  assert.equal(
    (
      await other.call(other.orga.cookie, 'PUT', `${other.base}/expenses/rates/EUR`, {
        rate: '1000.000000001',
      })
    ).status,
    400,
  );
});

test('F11.1, D7 the endpoints are described; none changes or deletes the history', async (t) => {
  const s = await setup(t);
  const docs = (
    await s.app.inject({ method: 'GET', url: '/api/docs', headers: { cookie: s.admin } })
  ).json();
  for (const path of [
    '/api/weekends/{weekendId}/expenses',
    '/api/weekends/{weekendId}/expenses/items/{expenseId}',
    '/api/weekends/{weekendId}/expenses/items/{expenseId}/receipts',
    '/api/weekends/{weekendId}/expenses/receipts/{receiptId}',
    '/api/weekends/{weekendId}/expenses/receipts/{receiptId}/file',
    '/api/weekends/{weekendId}/expenses/payments/{paymentId}',
    '/api/weekends/{weekendId}/expenses/rates/{currency}',
    '/api/weekends/{weekendId}/expenses/rates/{currency}/suggestion',
    '/api/weekends/{weekendId}/expenses/categories',
    '/api/weekends/{weekendId}/expenses/notices/{noticeId}',
    '/api/weekends/{weekendId}/expenses/settlement',
    '/api/weekends/{weekendId}/expenses/export.pdf',
    '/api/weekends/{weekendId}/expenses/export.xlsx',
  ]) {
    assert.ok(docs.paths[path], path);
  }
  assert.deepEqual(
    Object.keys(docs.paths).filter((p) => /histor/i.test(p)),
    [],
    'the history is only read with the expenses',
  );
  const categories = await s.call(s.carl.cookie, 'POST', `${s.base}/expenses/categories`, {
    name: 'Mitbringsel',
  });
  assert.ok(categories.body.categories.includes('Mitbringsel'));
  const snapshot = (await s.call(s.anna.cookie, 'GET', `${s.base}/snapshot`)).body;
  assert.ok(snapshot.modules.expenses.categories.includes('Mitbringsel'));
});

/** Runs an MCP tool's call of the API as the person of the cookie, as the MCP server does (F11.2). */
async function viaTool(
  s: Awaited<ReturnType<typeof setup>>,
  cookie: string,
  name: string,
  args: Json,
) {
  const tool = TOOLS.find((t) => t.name === name)!;
  const request = tool.request(z.object(tool.input).parse(args));
  return s.call(cookie, request.method, request.url, request.body);
}

test('B11, F11.1: a new amount through the API scales the shares set by hand that come back unchanged: 100 → 200 gives 120, 40, 40', async (t) => {
  const s = await setup(t);
  const { call, base, anna, ben, orga } = s;
  const id = uuidv7();
  const url = `${base}/expenses/items/${id}`;
  const shares = (body: Json) =>
    body.expenses
      .find((e: Json) => e.id === id)
      .shares.map((x: Json) => [x.personId, x.amount, x.manual]);
  const created = await call(
    anna.cookie,
    'PUT',
    url,
    s.expense({
      amount: 10_000,
      shares: [
        { personId: orga.id },
        { personId: anna.id, amount: 6_000, changed: 1 },
        { personId: ben.id },
      ],
    }),
  );
  assert.equal(created.status, 200);
  const stored = created.body.expenses.find((e: Json) => e.id === id);
  // Passed back as get_expenses returns them, with the amounts of the even split.
  const doubled = await call(
    anna.cookie,
    'PUT',
    url,
    s.expense({ amount: 20_000, shares: stored.shares }),
  );
  assert.equal(doubled.status, 200);
  assert.deepEqual(shares(doubled.body), [
    [orga.id, 4_000, false],
    [anna.id, 12_000, true],
    [ben.id, 4_000, false],
  ]);
  // Through MCP without shares: they stay and scale down instead of failing with share_minimum.
  const { shares: _left, ...rest } = s.expense({ amount: 5_000 });
  assert.ok(_left);
  const lower = await viaTool(s, anna.cookie, 'update_expense', {
    weekendId: s.weekend.id,
    expenseId: id,
    expense: rest,
  });
  assert.equal(lower.status, 200);
  assert.deepEqual(shares(lower.body), [
    [orga.id, 1_000, false],
    [anna.id, 3_000, true],
    [ben.id, 1_000, false],
  ]);
  // Changed shares stay as given; a new expense without shares is refused.
  const even = await call(anna.cookie, 'PUT', url, s.expense({ amount: 6_000 }));
  assert.deepEqual(shares(even.body), [
    [orga.id, 2_000, false],
    [anna.id, 2_000, false],
    [ben.id, 2_000, false],
  ]);
  const missing = await call(anna.cookie, 'PUT', `${base}/expenses/items/${uuidv7()}`, rest);
  assert.deepEqual([missing.status, missing.body.reason], [400, 'incomplete']);
});

test('F6.5, F11.1: null for the program item unlinks the expense through API and MCP, left out the link stays', async (t) => {
  const s = await setup(t);
  const { call, base, anna } = s;
  const item = uuidv7();
  const link = async (body: Json, id: string) =>
    body.expenses.find((e: Json) => e.id === id).programItemId;
  const first = uuidv7();
  await call(
    anna.cookie,
    'PUT',
    `${base}/expenses/items/${first}`,
    s.expense({ programItemId: item }),
  );
  const kept = await call(
    anna.cookie,
    'PUT',
    `${base}/expenses/items/${first}`,
    s.expense({ title: 'Znacht' }),
  );
  assert.equal(await link(kept.body, first), item);
  const unlinked = await call(
    anna.cookie,
    'PUT',
    `${base}/expenses/items/${first}`,
    s.expense({ programItemId: null }),
  );
  assert.equal(unlinked.status, 200);
  assert.equal(await link(unlinked.body, first), null);

  const second = uuidv7();
  await call(
    anna.cookie,
    'PUT',
    `${base}/expenses/items/${second}`,
    s.expense({ programItemId: item }),
  );
  const args = (over: Json) => ({
    weekendId: s.weekend.id,
    expenseId: second,
    expense: s.expense(over),
  });
  const keptByTool = await viaTool(s, anna.cookie, 'update_expense', args({ title: 'Znacht' }));
  assert.equal(await link(keptByTool.body, second), item);
  const byTool = await viaTool(s, anna.cookie, 'update_expense', args({ programItemId: null }));
  assert.equal(byTool.status, 200);
  assert.equal(await link(byTool.body, second), null);
});

test('F10.9: a change made before another person deleted the payment does not bring it back', async (t) => {
  const s = await setup(t);
  const { call, base, anna, ben, orga } = s;
  const id = uuidv7();
  const payment = { id, fromId: anna.id, toId: ben.id, amount: 2_000 };
  // Device A of Anna enters it; device B of Anna keeps the state from before the deletion.
  assert.equal(
    (await send(s, anna.cookie, await s.order(anna.cookie, 'expenses.payment', payment))).status,
    200,
  );
  const stale = await s.order(anna.cookie, 'expenses.payment', { ...payment, amount: 2_500 });
  const deleted = await send(
    s,
    orga.cookie,
    await s.order(orga.cookie, 'expenses.payment.delete', { id }),
  );
  assert.equal(deleted.status, 200);
  const refused = await send(s, anna.cookie, stale);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.message, 'The payment was deleted');
  const { id: _id, ...fields } = payment;
  assert.ok(_id);
  assert.equal(
    (await call(anna.cookie, 'PUT', `${base}/expenses/payments/${id}`, fields)).status,
    409,
  );
  const view = (await call(orga.cookie, 'GET', `${base}/expenses`)).body;
  assert.deepEqual(view.payments, []);
  assert.deepEqual(
    view.history.filter((h: Json) => h.subjectId === id).map((h: Json) => h.action),
    ['deleted', 'created'],
  );
});

test('F7.8, F7.20: a settlement payment is still ticked off after an earlier payment of the pair was deleted, and books once', async (t) => {
  const s = await setup(t);
  const { call, base, anna, ben } = s;
  await call(anna.cookie, 'PUT', `${base}/expenses/items/${uuidv7()}`, s.expense());
  const read = async () => (await call(anna.cookie, 'GET', `${base}/expenses`)).body;
  const benOwes = async () =>
    (await call(anna.cookie, 'GET', `${base}/expenses/settlement`)).body.transfers.find(
      (tr: Json) => tr.fromId === ben.id,
    );
  const tick = async (cookie: string) => {
    const tr = await benOwes();
    const part = await read();
    const id = settlementPaymentId(
      s.weekend.id,
      { from: tr.fromId, to: tr.toId, amount: tr.amount },
      part.payments,
      deletedPaymentIds(part.history),
    );
    const payload = { id, fromId: tr.fromId, toId: tr.toId, amount: tr.amount };
    return { id, res: await send(s, cookie, await s.order(cookie, 'expenses.settle', payload)) };
  };
  // Ben owes Anna 100; he pays 50 by hand and ticks off the remaining 50.
  const byHand = uuidv7();
  await call(ben.cookie, 'PUT', `${base}/expenses/payments/${byHand}`, {
    fromId: ben.id,
    toId: anna.id,
    amount: 5_000,
  });
  assert.equal((await benOwes()).amount, 5_000);
  const first = await tick(ben.cookie);
  assert.equal(first.res.status, 200);
  assert.equal(await benOwes(), undefined);
  // The payment by hand is deleted: the settlement asks for 50 again, the pair has one payment as before.
  await call(ben.cookie, 'DELETE', `${base}/expenses/payments/${byHand}`);
  assert.equal((await benOwes()).amount, 5_000);
  const second = await tick(ben.cookie);
  assert.equal(second.res.status, 200);
  assert.notEqual(second.id, first.id);
  assert.equal(await benOwes(), undefined);
  assert.equal((await read()).payments.length, 2);
  // A ticked settlement payment deleted by mistake is ticked off again, under a new id (F10.9).
  await call(ben.cookie, 'DELETE', `${base}/expenses/payments/${second.id}`);
  const third = await tick(anna.cookie);
  assert.equal(third.res.status, 200);
  assert.notEqual(third.id, second.id);
  assert.equal(await benOwes(), undefined);
  // Ticked again on a device that has not seen it: booked at most once.
  const repeated = await send(
    s,
    ben.cookie,
    await s.order(ben.cookie, 'expenses.settle', {
      id: third.id,
      fromId: ben.id,
      toId: anna.id,
      amount: 5_000,
    }),
  );
  assert.equal(repeated.status, 200);
  const payments = (await read()).payments;
  assert.equal(payments.length, 2);
  assert.equal(
    payments.reduce((sum: number, p: Json) => sum + p.amount, 0),
    10_000,
  );
});

/** What a device with the current state sends when it ticks off Ben's settlement payment (F7.8). */
async function benTicks(s: Awaited<ReturnType<typeof setup>>, cookie: string) {
  const { call, base, ben } = s;
  const tr = (await call(cookie, 'GET', `${base}/expenses/settlement`)).body.transfers.find(
    (t: Json) => t.fromId === ben.id,
  );
  const part = (await call(cookie, 'GET', `${base}/expenses`)).body;
  const id = settlementPaymentId(
    s.weekend.id,
    { from: tr.fromId, to: tr.toId, amount: tr.amount },
    part.payments,
    deletedPaymentIds(part.history),
  );
  return s.order(cookie, 'expenses.settle', {
    id,
    fromId: tr.fromId,
    toId: tr.toId,
    amount: tr.amount,
  });
}

test('F10.9, F7.20: a tick made before an organizer deleted the booked settlement payment does not book it again, a later tick does', async (t) => {
  const s = await setup(t);
  const { call, base, anna, ben, orga } = s;
  await call(anna.cookie, 'PUT', `${base}/expenses/items/${uuidv7()}`, s.expense());
  const read = async () => (await call(anna.cookie, 'GET', `${base}/expenses`)).body;
  const benOwes = async () =>
    (await call(anna.cookie, 'GET', `${base}/expenses/settlement`)).body.transfers.find(
      (tr: Json) => tr.fromId === ben.id,
    );
  // Ben's device ticks the line without reception and keeps the order; Anna ticks it online.
  const offline = await benTicks(s, ben.cookie);
  const online = await benTicks(s, anna.cookie);
  assert.equal(online.payload.id, offline.payload.id);
  assert.equal((await send(s, anna.cookie, online)).status, 200);
  // The organizer deletes it: the pair has the same payments as before the tick.
  const deleted = await call(
    orga.cookie,
    'DELETE',
    `${base}/expenses/payments/${online.payload.id}`,
  );
  assert.equal(deleted.status, 200);
  assert.equal((await benOwes()).amount, 10_000);
  // Ben comes online: his order from before the deletion does not bring the payment back.
  const late = await send(s, ben.cookie, offline);
  assert.equal(late.status, 409);
  assert.equal(late.body.message, 'The payment was deleted');
  assert.deepEqual((await read()).payments, []);
  // Ticked again from the state after the deletion: booked once, under a new id.
  const again = await benTicks(s, ben.cookie);
  assert.notEqual(again.payload.id, offline.payload.id);
  assert.equal((await send(s, ben.cookie, again)).status, 200);
  assert.equal(await benOwes(), undefined);
  assert.equal((await read()).payments.length, 1);
});

test('F7.8: after a booked settlement payment went to another payee, the same settlement of the pair is ticked off under a new id', async (t) => {
  const s = await setup(t);
  const { call, base, anna, ben, orga } = s;
  await call(anna.cookie, 'PUT', `${base}/expenses/items/${uuidv7()}`, s.expense());
  const read = async () => (await call(anna.cookie, 'GET', `${base}/expenses`)).body;
  const benOwes = async () =>
    (await call(anna.cookie, 'GET', `${base}/expenses/settlement`)).body.transfers.find(
      (tr: Json) => tr.fromId === ben.id,
    );
  const first = await benTicks(s, ben.cookie);
  assert.equal((await send(s, ben.cookie, first)).status, 200);
  // Ben paid Renzo instead: the pair Ben → Anna has no payment, as before the tick.
  const changed = await call(orga.cookie, 'PUT', `${base}/expenses/payments/${first.payload.id}`, {
    fromId: ben.id,
    toId: orga.id,
    amount: 10_000,
  });
  assert.equal(changed.status, 200);
  await call(
    orga.cookie,
    'PUT',
    `${base}/expenses/items/${uuidv7()}`,
    s.expense({
      title: 'Taxi',
      amount: 10_000,
      payers: [{ personId: orga.id }],
      shares: [{ personId: ben.id }],
    }),
  );
  const owed = await benOwes();
  assert.deepEqual([owed.toId, owed.amount], [anna.id, 10_000]);
  const second = await benTicks(s, ben.cookie);
  assert.notEqual(second.payload.id, first.payload.id);
  assert.equal((await send(s, ben.cookie, second)).status, 200);
  assert.equal(await benOwes(), undefined);
  assert.equal((await read()).payments.length, 2);
});

test('F7.8, F7.20: a tick from an old state whose id now belongs to a payment moved to another payee is refused, not taken as booked', async (t) => {
  const s = await setup(t);
  const { call, base, anna, ben, orga } = s;
  await call(anna.cookie, 'PUT', `${base}/expenses/items/${uuidv7()}`, s.expense());
  const read = async () => (await call(anna.cookie, 'GET', `${base}/expenses`)).body;
  const benOwes = async () =>
    (await call(anna.cookie, 'GET', `${base}/expenses/settlement`)).body.transfers.find(
      (tr: Json) => tr.fromId === ben.id,
    );
  // A device without reception ticks Ben → Anna from the state before anything was booked.
  const offline = await benTicks(s, anna.cookie);
  const first = await benTicks(s, ben.cookie);
  assert.equal(first.payload.id, offline.payload.id);
  assert.equal((await send(s, ben.cookie, first)).status, 200);
  // The organizer moves the booked payment to Ben → Renzo; Ben → Anna is open again.
  const moved = await call(orga.cookie, 'PUT', `${base}/expenses/payments/${first.payload.id}`, {
    fromId: ben.id,
    toId: orga.id,
    amount: 10_000,
  });
  assert.equal(moved.status, 200);
  await call(
    orga.cookie,
    'PUT',
    `${base}/expenses/items/${uuidv7()}`,
    s.expense({
      title: 'Taxi',
      amount: 10_000,
      payers: [{ personId: orga.id }],
      shares: [{ personId: ben.id }],
    }),
  );
  assert.deepEqual([(await benOwes()).toId, (await benOwes()).amount], [anna.id, 10_000]);
  // The old tick names the id of the moved payment with another payee: refused, nothing booked.
  const late = await send(s, anna.cookie, offline);
  assert.equal(late.status, 409);
  assert.equal(late.body.message, 'The settlement has changed');
  const payments = (await read()).payments as Json[];
  assert.deepEqual(
    payments.map((p) => [p.id, p.toId, p.amount]),
    [[first.payload.id, orga.id, 10_000]],
  );
  assert.equal((await benOwes()).amount, 10_000);
});

test('F7.18: a receipt over 2.5 MB is refused, one of exactly 2.5 MB taken', async (t) => {
  const s = await setup(t);
  const { app, call, base, anna } = s;
  const id = uuidv7();
  await call(anna.cookie, 'PUT', `${base}/expenses/items/${id}`, s.expense());
  const picture = (size: number) => {
    const bytes = Buffer.alloc(size);
    PNG.copy(bytes);
    return bytes;
  };
  const upload = (body: Buffer) =>
    app.inject({
      method: 'POST',
      url: `${base}/expenses/items/${id}/receipts`,
      headers: { cookie: anna.cookie, 'content-type': 'image/png' },
      payload: body,
    });
  const tooLarge = await upload(picture(MAX_RECEIPT_BYTES + 1));
  assert.equal(tooLarge.statusCode, 400);
  assert.equal(tooLarge.json().reason, 'too_large');
  // Far larger, beyond what the server reads: the same answer instead of a bare 413.
  const huge = await upload(picture(MAX_RECEIPT_BYTES + 1024 * 1024));
  assert.deepEqual([huge.statusCode, huge.json().reason], [400, 'too_large']);
  const view = (await call(anna.cookie, 'GET', `${base}/expenses`)).body;
  assert.deepEqual(view.expenses[0].receipts, []);
  assert.equal((await upload(picture(MAX_RECEIPT_BYTES))).statusCode, 201);
});
