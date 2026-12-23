import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildExpense,
  ledger,
  type Expense,
  type ExpenseInput,
  type ExpensesOverview,
} from '@hangover/shared';
import ExcelJS from 'exceljs';
import { exportPdf, exportXlsx, pdfDocument, type ExportData } from './export.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

test('F7.17 PDF: 14 persons with long names in tables of seven, none outside the page', async () => {
  // One table with a column per person ran out of the page from about ten persons.
  const persons = Array.from({ length: 14 }, (_, i) => ({
    personId: `p${String(i).padStart(2, '0')}`,
    name: `Bartholomäus Teilnehmer ${i + 1}`,
  }));
  const input = {
    title: 'Hotel',
    date: '2027-09-16',
    amount: 123_456_789,
    currency: 'CHF',
    category: null,
    programItemId: null,
    payers: [{ personId: 'p00' }],
    shares: persons.map((p) => ({ personId: p.personId })),
  };
  const expense: Expense = {
    ...input,
    id: 'e1',
    seq: 1,
    createdBy: 'p00',
    updatedAt: '2027-09-16T20:00:00.000Z',
    receipts: [],
    ...buildExpense(input, 1),
  };
  const overview: ExpensesOverview = {
    categories: [],
    rates: [],
    expenses: [expense],
    payments: [],
    history: [],
    notices: [],
  };
  const data: ExportData = {
    title: 'Weekend 2027',
    lang: 'de',
    today: '2027-09-20',
    persons,
    overview,
    ledger: ledger(overview, persons),
  };
  const content = (pdfDocument(data) as Json).content as Json[];
  const tables = content.filter(
    (item) =>
      item.table &&
      item.table.body[0][0].text === 'Datum' &&
      item.table.body[0][1].text === 'Titel',
  );
  assert.equal(tables.length, 2);
  const names = tables.flatMap((item) =>
    (item.table.body[0] as Json[]).slice(4).map((cell) => cell.text as string),
  );
  assert.deepEqual(
    names,
    persons.map((p) => p.name),
  );
  for (const item of tables) assert.ok(item.table.widths.length <= 4 + 7);
  assert.deepEqual(
    content.filter((item) => String(item.text).startsWith('Ausgaben')).map((item) => item.text),
    ['Ausgaben (1 bis 7 von 14 Personen)', 'Ausgaben (8 bis 14 von 14 Personen)'],
  );
  const pdf = await exportPdf(data);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
});

test('F7.17 Excel: the rate column shows rates with up to nine decimals', async () => {
  const persons = [{ personId: 'p1', name: 'Anna' }];
  const expense = (id: string, seq: number, amount: number, currency: string): Expense => {
    const input: ExpenseInput & { category: null; programItemId: null } = {
      title: `Essen ${currency}`,
      date: '2027-09-16',
      amount,
      currency,
      category: null,
      programItemId: null,
      payers: [{ personId: 'p1' }],
      shares: [{ personId: 'p1' }],
    };
    return {
      ...input,
      id,
      seq,
      createdBy: 'p1',
      updatedAt: '2027-09-16T20:00:00.000Z',
      receipts: [],
      ...buildExpense(input, seq),
    } as Expense;
  };
  const overview: ExpensesOverview = {
    categories: [],
    rates: [
      { currency: 'EUR', rateBillionths: 935_000_000, date: null },
      { currency: 'IDR', rateBillionths: 46_805, date: null },
    ],
    expenses: [expense('e1', 1, 500_000_000, 'IDR'), expense('e2', 2, 10_000, 'EUR')],
    payments: [],
    history: [],
    notices: [],
  };
  const data: ExportData = {
    title: 'Weekend 2027',
    lang: 'de',
    today: '2027-09-20',
    persons,
    overview,
    ledger: ledger(overview, persons),
  };
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await exportXlsx(data)) as unknown as ArrayBuffer);
  const sheet = book.getWorksheet('Ausgaben')!;
  const header = (sheet.getRow(1).values as unknown[]).map(String);
  const column = (name: string) => header.indexOf(name);
  const rows = [2, 3].map((n) => sheet.getRow(n));
  const cells = rows.map((row) => [
    row.getCell(column('Währung')).value,
    row.getCell(column('Kurs')).value,
    row.getCell(column('Betrag CHF')).value,
  ]);
  assert.deepEqual(cells.sort(), [
    ['EUR', 0.935, 93.5],
    ['IDR', 0.000046805, 234.03],
  ]);
  assert.equal(sheet.getColumn(column('Kurs')).width, 13);
  assert.equal(sheet.getColumn(column('Kurs')).numFmt, '0.0000#####');
});

test('F12.4 the settlement follows the language: English and German headings and dates', () => {
  const persons = [{ personId: 'p1', name: 'Anna' }];
  const overview: ExpensesOverview = {
    categories: [],
    rates: [],
    expenses: [],
    payments: [],
    history: [],
    notices: [],
  };
  const data = (lang: 'en' | 'de'): ExportData => ({
    lang,
    title: 'Weekend 2027',
    today: '2027-09-20',
    persons,
    overview,
    ledger: ledger(overview, persons),
  });
  const texts = (lang: 'en' | 'de') =>
    ((pdfDocument(data(lang)) as Json).content as Json[]).map((item) => String(item.text));
  assert.ok(texts('en').includes('Settlement Weekend 2027'));
  assert.ok(texts('en').some((text) => text.startsWith('As of Sep 20, 2027')));
  assert.ok(texts('en').includes('Balances'));
  assert.ok(texts('de').includes('Abrechnung Weekend 2027'));
  assert.ok(texts('de').some((text) => text.startsWith('Stand 20.09.2027')));
  assert.ok(texts('de').includes('Salden'));
});
