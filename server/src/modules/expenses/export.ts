import {
  currencyDigits,
  formatAmount,
  formatDate,
  formatRate,
  type ExpensesOverview,
  type Lang,
  type Ledger,
} from '@hangover/shared';
import ExcelJS from 'exceljs';
import pdfmake from 'pdfmake';
import vfs from 'pdfmake/build/vfs_fonts.js';
import { exportDe } from './export.de.ts';
import { exportEn } from './export.en.ts';

// Settlement as PDF and Excel file (F7.17): paid amounts and shares per expense and person,
// balances and settlement payments, all in francs (D4), in the language of the request (F12.4).

export type ExportData = {
  title: string;
  /** Language of texts, dates and amounts. */
  lang: Lang;
  /** Day of the export, YYYY-MM-DD. */
  today: string;
  /** Participants by name. */
  persons: { personId: string; name: string }[];
  overview: ExpensesOverview;
  ledger: Ledger;
};

/** Paid, own shares and payments of one person in francs (B9). */
function totalsOf(data: ExportData, personId: string) {
  let paid = 0;
  let shares = 0;
  for (const amounts of data.ledger.chf.values()) {
    if (!amounts) continue;
    paid += amounts.payers.find((p) => p.personId === personId)?.amount ?? 0;
    shares += amounts.shares.find((s) => s.personId === personId)?.amount ?? 0;
  }
  const out = data.overview.payments.filter((p) => p.fromId === personId);
  const into = data.overview.payments.filter((p) => p.toId === personId);
  const sum = (list: { amount: number }[]) => list.reduce((total, p) => total + p.amount, 0);
  return {
    paid,
    shares,
    made: sum(out),
    received: sum(into),
    balance: data.ledger.balances.get(personId) ?? 0,
  };
}

const chronological = (data: ExportData) =>
  [...data.overview.expenses].sort((a, b) =>
    a.date === b.date ? a.seq - b.seq : a.date < b.date ? -1 : 1,
  );

// The fonts of pdfkit load files the bundle of the server lacks; Roboto comes from pdfmake's vfs.
let fontsReady = false;
function fonts(): void {
  if (fontsReady) return;
  for (const [name, data] of Object.entries(vfs)) {
    pdfmake.sharedVirtualfs.writeFileSync(name, data, 'base64');
  }
  pdfmake.setFonts({
    Roboto: {
      normal: 'Roboto-Regular.ttf',
      bold: 'Roboto-Medium.ttf',
      italics: 'Roboto-Italic.ttf',
      bolditalics: 'Roboto-MediumItalic.ttf',
    },
  });
  // The document names no address or file; nothing outside may be read.
  pdfmake.setUrlAccessPolicy(() => false);
  pdfmake.setLocalAccessPolicy(() => false);
  fontsReady = true;
}

const TEXTS = { en: exportEn, de: exportDe };

/** Name of the document in a language, the start of the file name of the download. */
export const documentName = (lang: Lang) => TEXTS[lang].document;

const money = (minor: number, lang: Lang) => formatAmount(minor, 'CHF', lang);
const right = (text: string) => ({ text, alignment: 'right' });

/** At most this many persons share a table of expenses, so that it fits the page (14 and more). */
const PERSONS_PER_TABLE = 7;

export async function exportPdf(data: ExportData): Promise<Buffer> {
  fonts();
  return pdfmake.createPdf(pdfDocument(data)).getBuffer();
}

/** The settlement as document of pdfmake; expenses in tables of up to seven persons each. */
export function pdfDocument(data: ExportData) {
  const { lang } = data;
  const t = TEXTS[lang];
  const blocks: ExportData['persons'][] = [];
  for (let i = 0; i < data.persons.length; i += PERSONS_PER_TABLE) {
    blocks.push(data.persons.slice(i, i + PERSONS_PER_TABLE));
  }
  if (blocks.length === 0) blocks.push([]);
  const expenseRows = (people: string[]) =>
    chronological(data).map((e) => {
      const chf = data.ledger.chf.get(e.id) ?? null;
      const cell = (personId: string) => {
        if (!chf) return right('');
        const paid = chf.payers.find((p) => p.personId === personId)?.amount;
        const share = chf.shares.find((s) => s.personId === personId)?.amount;
        return right(
          `${paid ? money(paid, lang) : '–'}\n${share !== undefined ? money(share, lang) : '–'}`,
        );
      };
      return [
        formatDate(e.date, {}, lang),
        e.title,
        right(`${formatAmount(e.amount, e.currency, lang)} ${e.currency}`),
        right(chf ? money(chf.total, lang) : t.rateMissing),
        ...people.map(cell),
      ];
    });
  const name = (id: string) => data.persons.find((p) => p.personId === id)?.name ?? '?';
  const table = (widths: (string | number)[], header: string[], body: unknown[][]) => ({
    table: {
      headerRows: 1,
      widths,
      body: [header.map((text) => ({ text, bold: true })), ...body],
    },
    layout: 'lightHorizontalLines',
    margin: [0, 4, 0, 14],
  });
  const expenseTables = blocks.flatMap((block, i) => {
    const people = block.map((p) => p.personId);
    const rows = expenseRows(people);
    const first = i * PERSONS_PER_TABLE + 1;
    const part =
      blocks.length > 1 ? t.expensesPart(first, first + block.length - 1, data.persons.length) : '';
    return [
      { text: `${t.expenses}${part}`, fontSize: 11, bold: true },
      table(
        ['auto', '*', 'auto', 'auto', ...people.map(() => 'auto')],
        [t.date, t.title, t.amount, t.inChf, ...block.map((p) => p.name)],
        rows.length ? rows : [['', t.noExpenses, '', '', ...people.map(() => '')]],
      ),
    ];
  });
  return {
    pageSize: 'A4',
    pageOrientation: 'landscape',
    pageMargins: [36, 36, 36, 36],
    defaultStyle: { font: 'Roboto', fontSize: 8 },
    info: { title: `${t.document} ${data.title}` },
    content: [
      { text: `${t.document} ${data.title}`, fontSize: 16, bold: true },
      {
        text: t.asOf(formatDate(data.today, {}, lang)),
        margin: [0, 2, 0, 12],
      },
      ...expenseTables,
      ...(data.ledger.missingRate.length
        ? [
            {
              text: t.missingNote,
              margin: [0, -8, 0, 14],
            },
          ]
        : []),
      { text: t.payments, fontSize: 11, bold: true },
      table(
        ['auto', '*', '*', 'auto'],
        [t.date, t.from, t.to, t.amount],
        data.overview.payments.length
          ? data.overview.payments.map((p) => [
              formatDate(p.date, {}, lang),
              name(p.fromId),
              name(p.toId),
              right(money(p.amount, lang)),
            ])
          : [['', t.noPayments, '', '']],
      ),
      { text: t.balances, fontSize: 11, bold: true },
      table(
        ['*', 'auto', 'auto', 'auto', 'auto', 'auto'],
        [t.person, t.paid, t.shares, t.paymentsMade, t.paymentsReceived, t.balance],
        data.persons.map((p) => {
          const totals = totalsOf(data, p.personId);
          return [
            p.name,
            right(money(totals.paid, lang)),
            right(money(totals.shares, lang)),
            right(money(totals.made, lang)),
            right(money(totals.received, lang)),
            { text: money(totals.balance, lang), alignment: 'right', bold: true },
          ];
        }),
      ),
      { text: t.transfers, fontSize: 11, bold: true },
      table(
        ['*', '*', 'auto'],
        [t.from, t.to, t.amount],
        data.ledger.transfers.length
          ? data.ledger.transfers.map((x) => [
              name(x.from),
              name(x.to),
              right(money(x.amount, lang)),
            ])
          : [[t.noTransfers, '', '']],
      ),
      { text: t.totalExpenses(money(data.ledger.total, lang)), bold: true },
    ],
  };
}

// Separators follow the locale of the reader; a fixed apostrophe would need text instead of numbers.
const FRANCS = '#,##0.00';
const DATE_FORMAT: Record<Lang, string> = { en: 'mmm d, yyyy', de: 'dd.mm.yyyy' };

export async function exportXlsx(data: ExportData): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = 'hangover';
  const t = TEXTS[data.lang];
  const name = (id: string) => data.persons.find((p) => p.personId === id)?.name ?? '?';
  const francs = (minor: number) => minor / 100;
  const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
  const head = (sheet: ExcelJS.Worksheet) => {
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
  };
  const rates = new Map(
    data.overview.rates.map((r) => [r.currency, Number(formatRate(r.rateBillionths))]),
  );
  const rateOf = (currency: string) => rates.get(currency);

  const expenses = book.addWorksheet(t.expenses);
  expenses.columns = [
    { header: t.date, width: 11, style: { numFmt: DATE_FORMAT[data.lang] } },
    { header: t.title, width: 28 },
    { header: t.category, width: 14 },
    { header: t.amount, width: 12 },
    { header: t.currency, width: 9 },
    { header: t.rate, width: 13, style: { numFmt: '0.0000#####' } },
    { header: t.amountChf, width: 12, style: { numFmt: FRANCS } },
    ...data.persons.flatMap((p) => [
      { header: t.paidBy(p.name), width: 14, style: { numFmt: FRANCS } },
      { header: t.shareOf(p.name), width: 14, style: { numFmt: FRANCS } },
    ]),
  ];
  for (const e of chronological(data)) {
    const chf = data.ledger.chf.get(e.id) ?? null;
    const digits = currencyDigits(e.currency);
    const row = expenses.addRow([
      day(e.date),
      e.title,
      e.category ?? '',
      e.amount / 10 ** digits,
      e.currency,
      e.currency === 'CHF' ? null : (rateOf(e.currency) ?? null),
      chf ? francs(chf.total) : t.rateMissing,
      ...data.persons.flatMap((p) =>
        chf
          ? [
              francs(chf.payers.find((x) => x.personId === p.personId)?.amount ?? 0),
              francs(chf.shares.find((x) => x.personId === p.personId)?.amount ?? 0),
            ]
          : [null, null],
      ),
    ]);
    row.getCell(4).numFmt = digits ? `#,##0.${'0'.repeat(digits)}` : '#,##0';
  }
  head(expenses);

  const payments = book.addWorksheet(t.payments);
  payments.columns = [
    { header: t.date, width: 11, style: { numFmt: DATE_FORMAT[data.lang] } },
    { header: t.from, width: 18 },
    { header: t.to, width: 18 },
    { header: t.amountChf, width: 12, style: { numFmt: FRANCS } },
  ];
  for (const p of data.overview.payments) {
    payments.addRow([day(p.date), name(p.fromId), name(p.toId), francs(p.amount)]);
  }
  head(payments);

  const balances = book.addWorksheet(t.balances);
  balances.columns = [
    { header: t.person, width: 18 },
    ...[t.paid, t.shares, t.paymentsMade, t.paymentsReceived, t.balance].map((header) => ({
      header,
      width: 18,
      style: { numFmt: FRANCS },
    })),
  ];
  for (const p of data.persons) {
    const totals = totalsOf(data, p.personId);
    balances.addRow([
      p.name,
      francs(totals.paid),
      francs(totals.shares),
      francs(totals.made),
      francs(totals.received),
      francs(totals.balance),
    ]);
  }
  head(balances);

  const settlement = book.addWorksheet(t.sheetSettlement);
  settlement.columns = [
    { header: t.from, width: 18 },
    { header: t.to, width: 18 },
    { header: t.amountChf, width: 12, style: { numFmt: FRANCS } },
  ];
  for (const x of data.ledger.transfers) {
    settlement.addRow([name(x.from), name(x.to), francs(x.amount)]);
  }
  head(settlement);

  return Buffer.from(await book.xlsx.writeBuffer());
}
