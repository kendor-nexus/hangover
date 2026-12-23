import { currencyDigits, RATE_SCALE } from './rules/currency.ts';
import { currentLang, type Lang } from './i18n.ts';

// Amounts and rates as text per language (F12.3) and back: amounts in the smallest unit of their currency, rates
// in billionths of a franc per unit (Data catalog, Expense and Rate).

const THOUSANDS: Record<Lang, string> = { en: ',', de: '’' };
const MINUS = '−';

/**
 * Digits of a whole number in groups of three: 1,234 in English, 1’234 in German (docs/02-spec-ui.html,
 * Design rules).
 */
export const groupThousands = (digits: string, lang: Lang = currentLang()) =>
  digits.replace(/\B(?=(\d{3})+(?!\d))/g, THOUSANDS[lang]);

/**
 * Amount in the smallest unit as text: 1,234.50 or 1’234.50, −42.54; JPY without decimals. With
 * `plain` without groups, 1234.50, the same in every language, as the history stores it.
 */
export function formatAmount(
  minor: number,
  currency = 'CHF',
  lang: Lang | 'plain' = currentLang(),
): string {
  const digits = currencyDigits(currency);
  const sign = minor < 0 ? MINUS : '';
  const text = String(Math.abs(minor)).padStart(digits + 1, '0');
  const whole = text.slice(0, text.length - digits);
  const fraction = text.slice(text.length - digits);
  const grouped = lang === 'plain' ? whole : groupThousands(whole, lang);
  return `${sign}${grouped}${digits > 0 ? `.${fraction}` : ''}`;
}

/** Amount with its currency after it, as in the UI draft: 42.54 CHF. */
export const formatMoney = (
  minor: number,
  currency = 'CHF',
  lang: Lang | 'plain' = currentLang(),
) => `${formatAmount(minor, currency, lang)} ${currency}`;

/**
 * Typed number without groups, in the notation of the language (F12.3): apostrophes and spaces go
 * in both; in German a comma counts as point (1’234,50). In English commas group only in threes
 * (1,234.50); any other comma is a decimal point, so 12,50 never becomes 1250.
 */
function cleanNumber(text: string, lang: Lang): string {
  const bare = text.replace(/\s/g, '');
  const ungrouped = bare.replace(/['’]/g, '');
  if (lang === 'en' && /^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(ungrouped)) {
    return ungrouped.replace(/,/g, '');
  }
  return ungrouped.replace(',', '.');
}

/**
 * Reads a typed amount in the notation of the language, see `cleanNumber`. More decimals than the
 * currency has give null instead of a rounded amount; trailing zeros do not count.
 */
export function parseAmount(
  text: string,
  currency = 'CHF',
  lang: Lang = currentLang(),
): number | null {
  const cleaned = cleanNumber(text, lang);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) return null;
  const digits = currencyDigits(currency);
  const fraction = (match[2] ?? '').replace(/0+$/, '');
  if (fraction.length > digits) return null;
  const amount = Number(match[1]! + fraction.padEnd(digits, '0'));
  return Number.isSafeInteger(amount) ? amount : null;
}

/** Rate in billionths as exact decimal text with at least four decimals: 0.9350, 0.000046805. */
export function formatRate(billionths: number): string {
  const scale = BigInt(RATE_SCALE);
  const value = BigInt(billionths);
  const fraction = (value % scale).toString().padStart(9, '0').replace(/0+$/, '').padEnd(4, '0');
  return `${value / scale}.${fraction}`;
}

/**
 * Rate in billionths from decimal text in francs per unit with at most nine decimals; exact,
 * without floating point. Null unless it is a number above 0 (Data catalog, Rate).
 */
export function parseRate(text: string, lang: Lang = currentLang()): number | null {
  const cleaned = cleanNumber(text, lang);
  return /^\d+(\.\d{1,9})?$/.test(cleaned) ? roundRate(cleaned) : null;
}

/**
 * Rate in billionths from decimal text in francs per unit, more than nine decimals rounded half
 * up, as for a rate of the exchange service (B7). Null unless it is a number above 0.
 */
export function roundRate(text: string): number | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const fraction = match[2] ?? '';
  const up = fraction.length > 9 && fraction[9]! >= '5' ? 1n : 0n;
  const rate = BigInt(match[1]! + fraction.slice(0, 9).padEnd(9, '0')) + up;
  return rate > 0n && rate <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rate) : null;
}

/** Rate in billionths from a number of an exchange service, rounded over its decimal text. */
export function rateFromNumber(francs: number): number | null {
  return Number.isFinite(francs) && francs > 0 && francs < 1e15
    ? roundRate(francs.toFixed(12))
    : null;
}
