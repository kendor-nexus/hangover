import { fakeImages } from './fake-images.ts';
import { fakeRates } from './fake-rates.ts';
import { frankfurterRates } from './frankfurter.ts';
import { wikimediaImages } from './wikimedia.ts';

/** Picture suggested for a destination, with the credit shown next to it (F4.12). */
export type ImageCandidate = {
  /** Address of the picture in 1280 px. */
  url: string;
  title: string;
  author: string;
  license: string;
  /** Page of the picture at its source. */
  sourceUrl: string | null;
};

export type FetchedImage = { bytes: Uint8Array; type: string };

/** Pictures of a city (docs/03-arch.md, External services): Wikimedia, in tests a fake. */
export type ImageSource = {
  /** Suggestions, best first, at most `limit`; none when nothing fits (F4.13). */
  suggest(city: string, country: string, limit: number): Promise<ImageCandidate[]>;
  /** One file of Wikimedia Commons by its name without «File:»; null if unknown or no picture (F4.23). */
  file(name: string): Promise<ImageCandidate | null>;
  fetch(candidate: ImageCandidate): Promise<FetchedImage>;
};

/** Rate of a day in billionths of a franc per unit, and the day it is from. */
export type DayRate = { rate: number; date: string };

/** Exchange rates (docs/03-arch.md, External services): Frankfurter, in tests a fake (F7.6). */
export type RateSource = {
  /** Rate of `currency` on `date` (YYYY-MM-DD); null if the service knows none. */
  rate(currency: string, date: string): Promise<DayRate | null>;
};

/** External services the server calls; `EXTERNAL_SERVICES=fake` swaps all of them (docs/06-cicd.md). */
export type External = { images: ImageSource; rates: RateSource };

export type ExternalMode = 'live' | 'fake';

export function fakeExternal(): External {
  return { images: fakeImages(), rates: fakeRates() };
}

/** User-Agent with name, version and address of the app, as Wikimedia asks for. */
export function externalServices(
  mode: ExternalMode,
  app: { version: string; baseUrl: string },
): External {
  if (mode === 'fake') return fakeExternal();
  const userAgent = `hangover/${app.version} (${app.baseUrl})`;
  return { images: wikimediaImages(userAgent), rates: frankfurterRates(userAgent) };
}
