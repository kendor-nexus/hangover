import { currentLang, LOCALES, type Lang } from './i18n.ts';

/**
 * Calendar dates as ISO strings (YYYY-MM-DD), formatted per language (F12.3, docs/02-spec-ui.html,
 * Design rules), and the calendar day and wall clock of a moment in a time zone.
 */

const WEEKDAYS_DE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

const DAY_MS = 86_400_000;
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);

/**
 * English `Sep 16, 2027`, without year `Sep 16`, with weekday `Thu, Sep 16, 2027`; German
 * `16.09.2027`, `16.09.`, `Do 16.09.2027`.
 */
export function formatDate(
  iso: string,
  { year = true, weekday = false } = {},
  lang: Lang = currentLang(),
): string {
  if (lang === 'en') {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
      ...(year ? { year: 'numeric' } : {}),
      ...(weekday ? { weekday: 'short' } : {}),
    }).format(utc(iso));
  }
  const [y, m, d] = iso.split('-');
  const day = `${d}.${m}.${year ? y : ''}`;
  return weekday ? `${WEEKDAYS_DE[utc(iso).getUTCDay()]} ${day}` : day;
}

/**
 * `Thu, Sep 16 – Sun, Sep 19, 2027` or `Do 16.09. bis So 19.09.2027`; without weekdays
 * `Sep 16 – Sep 19, 2027` or `16.09. bis 19.09.2027`.
 */
export function formatRange(
  startsOn: string,
  endsOn: string,
  weekday = true,
  lang: Lang = currentLang(),
): string {
  const from = formatDate(startsOn, { year: false, weekday }, lang);
  const to = formatDate(endsOn, { weekday }, lang);
  return lang === 'en' ? `${from} – ${to}` : `${from} bis ${to}`;
}

/** Days from `from` to `to`, negative if `to` lies before. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utc(to).getTime() - utc(from).getTime()) / DAY_MS);
}

// --- time zones and deadlines ---

/** Name of a time zone that Intl knows, such as Europe/Zurich. */
export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Hour in the time zone TZ at which every deadline ends (F4.7). */
const DEADLINE_HOUR = 20;

/** Calendar day of a moment in a time zone, YYYY-MM-DD. */
export function dayIn(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/** Calendar day of a moment in the time zone, YYYY-MM-DD. */
export const dayOf = (instant: string, timeZone: string): string =>
  dayIn(new Date(instant), timeZone);

/**
 * Time of day HH:mm in the notation of the language (F12.3): English `2:30 PM`, German `14:30`.
 * Intl decides the notation; the separator of the English AM/PM mark differs between ICU
 * versions (space, no-break or narrow no-break space), so it is normalised to a no-break
 * space, which also keeps the time on one line.
 */
export function formatTime(time: string, lang: Lang = currentLang()): string {
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  return new Intl.DateTimeFormat(LOCALES[lang], {
    timeZone: 'UTC',
    hourCycle: lang === 'en' ? 'h12' : 'h23',
    hour: lang === 'en' ? 'numeric' : '2-digit',
    minute: '2-digit',
  })
    .format(Date.UTC(1970, 0, 1, hh, mm))
    .replace(/\s/g, '\u00a0');
}

/** Time of day of a moment in the time zone, in the notation of the language (F12.3). */
export const clockOf = (instant: string, timeZone: string, lang: Lang = currentLang()): string =>
  formatTime(timeOf(instant, timeZone), lang);

/** Time of day of a moment in the time zone, HH:mm, for fields and comparisons. */
export function timeOf(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat('de-CH', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(instant));
}

/** The moment in UTC at which the clock of the time zone shows `time` on `day`. */
export function zonedToUtc(day: string, time: string, timeZone: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  const first = wall - offsetMinutes(wall, timeZone) * 60_000;
  return new Date(wall - offsetMinutes(first, timeZone) * 60_000).toISOString();
}

/** Minutes the time zone is ahead of UTC at a moment. */
function offsetMinutes(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(new Date(at));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
  );
  return Math.round((local - Math.floor(at / 60_000) * 60_000) / 60_000);
}

/** 20:00 in the time zone on a calendar day: the deadline set by an organizer (F4.7). */
export function deadlineOn(day: string, timeZone: string): Date {
  return new Date(zonedToUtc(day, `${DEADLINE_HOUR}:00`, timeZone));
}

/** Calendar day `days` after `day`. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Deadline `days` calendar days after the day of `from` in the time zone, at 20:00 (F4.7). */
export function deadlineAfter(from: Date, days: number, timeZone: string): Date {
  return deadlineOn(addDays(dayIn(from, timeZone), days), timeZone);
}
