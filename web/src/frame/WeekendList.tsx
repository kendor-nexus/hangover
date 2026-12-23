import type { WeekendSummary } from '@hangover/shared';
import { dateLine } from '../format.ts';
import { useT } from '../i18n/index.tsx';
import { WeekendPicture } from '../picture.tsx';
import { Icon } from '../ui.tsx';
import { useShell } from './shell.ts';

/** Current weekends by start, undated last; then the archive, youngest first (F2.8). */
export function ordered(weekends: readonly WeekendSummary[]) {
  const current = weekends
    .filter((w) => w.state !== 'archive')
    .sort(
      (a, b) =>
        (a.startsOn ?? '9999').localeCompare(b.startsOn ?? '9999') ||
        a.createdAt.localeCompare(b.createdAt),
    );
  const archive = weekends
    .filter((w) => w.state === 'archive')
    .sort(
      (a, b) =>
        (b.endsOn ?? '').localeCompare(a.endsOn ?? '') || b.createdAt.localeCompare(a.createdAt),
    );
  return { current, archive };
}

/** Weekends with picture, date, destination and state; a tap chooses one (F2.8, F2.9). */
export function WeekendList({ weekends }: { weekends: readonly WeekendSummary[] }) {
  const t = useT();
  const shell = useShell();
  return (
    <ul className="list">
      {weekends.map((w) => (
        <li key={w.id}>
          <button type="button" className="button-row" onClick={() => shell.select(w.id)}>
            <WeekendPicture id={w.id} className="thumbnail" />
            <span className="center">
              <b>{w.title}</b>
              <span className="ui-note truncate">
                {dateLine(w)}
                {w.destination && ` · ${w.destination}`}
              </span>
            </span>
            <span className={`ui-badge${w.state === 'archive' ? '' : ' ui-badge--accent'}`}>
              {t.frame.state[w.state]}
            </span>
            <span className="selection">{w.id === shell.current?.id && <Icon name="check" />}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
