// Currency conversion B7 (docs/02-spec.md, Calculation rules, Expenses).
// Amounts are whole numbers in the smallest unit of their currency, rates whole numbers in
// billionths of a franc per unit (docs/03-arch.md, Data model).

/** Rates are whole numbers in billionths of a franc per unit: 0.9350 CHF per EUR is 935_000_000. */
export const RATE_SCALE = 1_000_000_000;
const BILLIONTHS = BigInt(RATE_SCALE);
const RAPPEN_PER_FRANC = 100n;

/**
 * Currencies the app takes, with the decimals of their smallest unit after ISO 4217 (Data catalog,
 * Expense): francs, the currencies of the ECB, the rest of Europe and AED, EGP, MAD and TND. Not
 * from Intl, whose decimals change with the ICU version of browser and server (docs/03-arch.md).
 */
export const CURRENCIES: Readonly<Record<string, number>> = Object.freeze({
  AED: 2,
  ALL: 2,
  AUD: 2,
  BAM: 2,
  BRL: 2,
  CAD: 2,
  CHF: 2,
  CNY: 2,
  CZK: 2,
  DKK: 2,
  EGP: 2,
  EUR: 2,
  GBP: 2,
  GEL: 2,
  HKD: 2,
  HUF: 2,
  IDR: 2,
  ILS: 2,
  INR: 2,
  ISK: 0,
  JPY: 0,
  KRW: 0,
  MAD: 2,
  MDL: 2,
  MKD: 2,
  MXN: 2,
  MYR: 2,
  NOK: 2,
  NZD: 2,
  PHP: 2,
  PLN: 2,
  RON: 2,
  RSD: 2,
  SEK: 2,
  SGD: 2,
  THB: 2,
  TND: 3,
  TRY: 2,
  UAH: 2,
  USD: 2,
  ZAR: 2,
});

/** Codes of the catalogue in alphabetical order. */
export const CURRENCY_CODES = Object.keys(CURRENCIES).sort() as [string, ...string[]];

/** The four most used currencies, offered first (F7.5, UI draft, Design rules). */
const COMMON_CURRENCIES = ['CHF', 'EUR', 'GBP', 'USD'];

/**
 * Currencies the form offers (F7.5): CHF, EUR, GBP and USD first, then every other currency of the
 * catalogue by code (UI draft, Design rules).
 */
export const CURRENCY_CHOICES: readonly string[] = Object.freeze([
  ...COMMON_CURRENCIES,
  ...CURRENCY_CODES.filter((code) => !COMMON_CURRENCIES.includes(code)),
]);

export const isCurrency = (code: string): boolean => Object.hasOwn(CURRENCIES, code);

/** Number of decimals of the smallest unit of a currency, e.g. 2 for EUR, 0 for JPY. */
export function currencyDigits(currency: string): number {
  if (!isCurrency(currency)) throw new RangeError(`not a currency of the catalogue: ${currency}`);
  return CURRENCIES[currency]!;
}

/**
 * B7: amount in francs = amount in the foreign currency × rate, rounded half up to rappen.
 * `amount` in the smallest unit of `currency`, `rate` in billionths of a franc per unit.
 */
export function toChf(amount: number, currency: string, rate: number): number {
  checkPositive(amount, 'amount');
  checkPositive(rate, 'rate');
  // Exact in BigInt: the product of amount and rate can exceed 2^53.
  const numerator = BigInt(amount) * BigInt(rate) * RAPPEN_PER_FRANC;
  const denominator = 10n ** BigInt(currencyDigits(currency)) * BILLIONTHS;
  return Number((2n * numerator + denominator) / (2n * denominator));
}

/**
 * B7 with several payers (F7.11): each further payer is converted and rounded on its own, the
 * first payer carries the rest, so that the payers add up to the converted total (D3).
 */
export function payersToChf(amounts: readonly number[], currency: string, rate: number): number[] {
  if (amounts.length === 0) throw new RangeError('an expense needs at least one payer');
  for (const amount of amounts) checkPositive(amount, 'amount');
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  const further = amounts.slice(1).map((amount) => toChf(amount, currency, rate));
  const first = toChf(total, currency, rate) - further.reduce((sum, amount) => sum + amount, 0);
  return [first, ...further];
}

function checkPositive(value: number, what: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${what} must be a whole number from 1, got ${value}`);
  }
}
