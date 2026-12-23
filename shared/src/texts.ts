import { currentLang, type Lang } from './i18n.ts';
import { sharedDe } from './texts.de.ts';
import { sharedEn } from './texts.en.ts';

/** Texts of this package in a language, by default the current one. */
export const sharedTexts = (lang: Lang = currentLang()): typeof sharedEn =>
  lang === 'de' ? sharedDe : sharedEn;
