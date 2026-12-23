import {
  clockOf,
  currentLang,
  dayOf,
  formatDate,
  LOCALES,
  type ProgramEntry,
  type ProgramItem,
  type ProgramKind,
  type ProgramOverview,
  type WeekendState,
} from '@hangover/shared';
import type { IconName } from '../../icons.ts';
import { texts } from '../../i18n/index.tsx';

/** Word of a kind of item in the current language. */
export const kindLabel = (kind: ProgramKind): string => texts().program.kind[kind];
export const KIND_ICON: Record<ProgramKind, IconName> = {
  flight: 'plane',
  hotel: 'bed-double',
  excursion: 'ticket',
};

/** Title of a personal document when the person gives none: what it usually is. */
export const personalTitle = (kind: ProgramKind): string => texts().program.personalTitle[kind];

/** `Thursday`, `Sep 16` (German `Donnerstag`, `16.09.`) for a day YYYY-MM-DD. */
export function dayHeading(day: string): { weekday: string; date: string } {
  const weekday = new Intl.DateTimeFormat(LOCALES[currentLang()], {
    weekday: 'long',
    timeZone: 'UTC',
  });
  return {
    weekday: weekday.format(new Date(`${day}T12:00:00Z`)),
    date: formatDate(day, { year: false }),
  };
}

/** The program is shown from the moment the destination stands (docs/02-spec-ui.html, Program). */
export const programShown = (state: WeekendState | undefined) =>
  state === 'organisation' || state === 'underway' || state === 'settlement' || state === 'archive';

/** Title of an entry; a hotel stay appears twice, as check-in and check-out. */
export function entryTitle(entry: ProgramEntry): string {
  if (entry.item.kind !== 'hotel' || !entry.item.endsAt) return entry.item.title;
  const t = texts().program;
  return `${entry.edge === 'start' ? t.checkIn : t.checkOut} ${entry.item.title}`;
}

/** `Thu, Sep 16, 2027, 10:20 AM to 12:05 PM` (German 10:20 bis 12:05), in the time zone of the place. */
export function whenText(item: ProgramItem): string {
  const to = texts().program.to;
  const from = `${formatDate(dayOf(item.startsAt, item.timeZone), { weekday: true })}, ${clockOf(item.startsAt, item.timeZone)}`;
  if (!item.endsAt) return from;
  const sameDay = dayOf(item.endsAt, item.timeZone) === dayOf(item.startsAt, item.timeZone);
  const until = clockOf(item.endsAt, item.timeZone);
  return sameDay
    ? `${from} ${to} ${until}`
    : `${from} ${to} ${formatDate(dayOf(item.endsAt, item.timeZone), { weekday: true })}, ${until}`;
}

/** `today`, `tomorrow` or the weekday and date, counted in the time zone of the item. */
export function dayWord(item: ProgramItem, now: Date): string {
  const t = texts().program;
  const today = dayOf(now.toISOString(), item.timeZone);
  const day = dayOf(item.startsAt, item.timeZone);
  if (day <= today) return t.today;
  const tomorrow = dayOf(new Date(now.getTime() + 86_400_000).toISOString(), item.timeZone);
  return day === tomorrow ? t.tomorrow : formatDate(day, { year: false, weekday: true });
}

export const programOf = (modules: { program?: ProgramOverview } | null) =>
  modules?.program ?? null;
