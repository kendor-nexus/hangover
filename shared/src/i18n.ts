/**
 * Languages of the UI (docs/03-arch.md, Languages): English and German (Switzerland). The browser
 * holds the language of the device here, so that formats and texts outside React follow it; the
 * server never relies on it and passes the language of each request (F12.4).
 */

export type Lang = 'en' | 'de';

export const LANGS: readonly Lang[] = ['en', 'de'];

/** Locale per language for `Intl`. */
export const LOCALES: Record<Lang, string> = { en: 'en-US', de: 'de-CH' };

let current: Lang = 'en';

/** Language of this device; English until the UI sets it. */
export const currentLang = (): Lang => current;

export function setCurrentLang(lang: Lang): void {
  current = lang;
}

/**
 * German for every variant of German as the first preference, otherwise English (F12.1). Takes
 * the list of the browser or the header Accept-Language.
 */
export function langOf(preferred: readonly string[] | string | null | undefined): Lang {
  const first = typeof preferred === 'string' ? preferred.split(',')[0] : preferred?.[0];
  return first?.trim().toLowerCase().startsWith('de') ? 'de' : 'en';
}

export const isLang = (value: unknown): value is Lang => value === 'en' || value === 'de';

/** `one` for exactly one in the language, otherwise `other`: «1 entry», «2 entries». */
export function plural(n: number, one: string, other: string, lang: Lang = current): string {
  return new Intl.PluralRules(LOCALES[lang]).select(n) === 'one' ? one : other;
}

/** «Riga, Oslo, and Bern» or «Riga, Oslo und Bern». */
export function listOf(items: readonly string[], lang: Lang = current): string {
  return new Intl.ListFormat(LOCALES[lang], { type: 'conjunction' }).format(items);
}
