import { daysBetween, formatDate, formatRange, formatTime } from '@hangover/shared';
import { texts } from './i18n/index.tsx';

const pad = (n: number) => String(n).padStart(2, '0');

/** Calendar day of a moment on this device, YYYY-MM-DD. */
export const localDay = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Today on this device, YYYY-MM-DD. */
export const localToday = (): string => localDay(new Date());

/** Moment on this device in its language: Sep 16, 2027 10:31 PM or 16.09.2027 22:31 (F12.3). */
export function momentText(at: string, { weekday = false } = {}): string {
  const d = new Date(at);
  return `${formatDate(localDay(d), { weekday })} ${formatTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`)}`;
}

export function dateLine(w: { startsOn: string | null; endsOn: string | null }): string {
  return w.startsOn && w.endsOn ? formatRange(w.startsOn, w.endsOn) : texts().frame.dateOpen;
}

/** Countdown on the title picture: «12 days to go», «tomorrow», «Day 2 of 4», «over». */
export function countdown(startsOn: string, endsOn: string, today: string): string {
  const t = texts().frame;
  const until = daysBetween(today, startsOn);
  const length = daysBetween(startsOn, endsOn) + 1;
  if (until > 1) return t.daysToGo(until);
  if (until === 1) return t.tomorrow;
  if (until > -length) return t.dayOf(1 - until, length);
  return t.over;
}

/**
 * Shortest distinct start of each name, as in the draft: C, P, Ra, Re, S. Organizers get every
 * person of the server (F2.12), so each name is lowered once: lowering inside the comparison cost
 * a second per call with 900 persons and froze the page.
 */
export function initialsOf(names: readonly string[]): Map<string, string> {
  const lowered = names.map((name) => [name, name.toLocaleLowerCase('de-CH')] as const);
  const result = new Map<string, string>();
  for (const [name, lower] of lowered) {
    let n = 1;
    while (n < Math.min(3, name.length)) {
      const start = lower.slice(0, n);
      if (!lowered.some(([o, other]) => o !== name && other.startsWith(start))) break;
      n++;
    }
    result.set(name, name.slice(0, 1).toLocaleUpperCase('de-CH') + name.slice(1, n));
  }
  return result;
}
