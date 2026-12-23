import { createContext, useContext, useState, type ReactNode } from 'react';
import { currentLang, isLang, langOf, LOCALES, setCurrentLang, type Lang } from '@hangover/shared';
import { commonDe } from './common.de.ts';
import { commonEn } from './common.en.ts';
import { datesDe } from './dates.de.ts';
import { datesEn } from './dates.en.ts';
import { destinationDe } from './destination.de.ts';
import { destinationEn } from './destination.en.ts';
import { expensesDe } from './expenses.de.ts';
import { expensesEn } from './expenses.en.ts';
import { frameDe } from './frame.de.ts';
import { frameEn } from './frame.en.ts';
import { photosDe } from './photos.de.ts';
import { photosEn } from './photos.en.ts';
import { programDe } from './program.de.ts';
import { programEn } from './program.en.ts';
import { responsesDe } from './responses.de.ts';
import { responsesEn } from './responses.en.ts';
import { syncDe } from './sync.de.ts';
import { syncEn } from './sync.en.ts';

// Texts of the UI per language (docs/03-arch.md, Languages). Every area has one file per language;
// the German one carries the type of the English one, so the type check reports a missing text.

const EN = {
  common: commonEn,
  frame: frameEn,
  dates: datesEn,
  responses: responsesEn,
  destination: destinationEn,
  program: programEn,
  expenses: expensesEn,
  photos: photosEn,
  sync: syncEn,
};

export type Texts = typeof EN;

const TEXTS: Record<Lang, Texts> = {
  en: EN,
  de: {
    common: commonDe,
    frame: frameDe,
    dates: datesDe,
    responses: responsesDe,
    destination: destinationDe,
    program: programDe,
    expenses: expensesDe,
    photos: photosDe,
    sync: syncDe,
  },
};

/** Key of the chosen language on the device, beside the color scheme (F12.2). */
const STORED = 'hangover.language';

/** The chosen language, otherwise the one of the browser (F12.1). */
export function startLang(): Lang {
  const stored = localStorage.getItem(STORED);
  return isLang(stored) ? stored : langOf(navigator.languages);
}

function apply(lang: Lang): void {
  setCurrentLang(lang);
  document.documentElement.lang = LOCALES[lang];
}

/** Texts of the language of the device, for code outside of components such as a toast. */
export const texts = (): Texts => TEXTS[currentLang()];

type Language = { lang: Lang; toggle: () => void };

const LanguageContext = createContext<Language>({ lang: 'en', toggle: () => undefined });

/**
 * Holds the language of the device. Switching renders the whole tree again with the other texts,
 * without reloading and without losing what is open (F12.2).
 */
export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(() => {
    const start = startLang();
    apply(start);
    return start;
  });
  const toggle = () => {
    const next: Lang = lang === 'en' ? 'de' : 'en';
    localStorage.setItem(STORED, next);
    apply(next);
    setLang(next);
  };
  return <LanguageContext.Provider value={{ lang, toggle }}>{children}</LanguageContext.Provider>;
}

export const useLanguage = (): Language => useContext(LanguageContext);

/** Texts of the current language; a component that calls it renders again on switching. */
export function useT(): Texts {
  return TEXTS[useContext(LanguageContext).lang];
}
