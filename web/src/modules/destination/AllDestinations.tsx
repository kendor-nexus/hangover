import { useEffect, useMemo, useState } from 'react';
import {
  airportsOf,
  BROWSE_ORDERS,
  browseDestinations,
  can,
  costLimitSteps,
  DEFAULT_BROWSE_CHOICE,
  groupThousands,
  timeLimitSteps,
  type BrowseChoice,
  type Destination,
  type DestinationFinding,
  type WeekendDetail,
} from '@hangover/shared';
import { useShell } from '../../frame/shell.ts';
import { useT } from '../../i18n/index.tsx';
import { Button, Card, Empty } from '../../ui.tsx';
import { EditDialog } from './EditDialog.tsx';
import { costText, DetailsDialog, duration, Picture } from './parts.tsx';

/** All destinations of the shortlist as cards with filter and order (F4.24, F4.25, F4.26, B12). */

/** Key of the choice on the device, beside the color scheme: one for all weekends. */
const STORED = 'hangover.browse';

const orNull = (value: unknown) => (typeof value === 'number' && value > 0 ? value : null);

/** The stored choice; anything unreadable falls back to the default. */
function readChoice(): BrowseChoice {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORED) ?? 'null');
    if (raw === null || typeof raw !== 'object') return DEFAULT_BROWSE_CHOICE;
    const stored = raw as Record<string, unknown>;
    const order = BROWSE_ORDERS.find((o) => o === stored.order);
    return {
      search: typeof stored.search === 'string' ? stored.search : '',
      airports: Array.isArray(stored.airports)
        ? stored.airports.filter((a): a is string => typeof a === 'string')
        : [],
      costLimit: orNull(stored.costLimit),
      timeLimit: orNull(stored.timeLimit),
      directOnly: stored.directOnly === true,
      order: order ?? DEFAULT_BROWSE_CHOICE.order,
    };
  } catch {
    return DEFAULT_BROWSE_CHOICE;
  }
}

function useChoice(): [BrowseChoice, (change: Partial<BrowseChoice>) => void, () => void] {
  const [choice, setChoice] = useState(readChoice);
  useEffect(() => {
    try {
      localStorage.setItem(STORED, JSON.stringify(choice));
    } catch {
      // Storage full or blocked: the choice then only lasts as long as the page.
    }
  }, [choice]);
  return [
    choice,
    (change) => setChoice((before) => ({ ...before, ...change })),
    () => setChoice(DEFAULT_BROWSE_CHOICE),
  ];
}

/** Steps of a limit plus the stored value, if the shortlist no longer has it as a step. */
const withValue = (steps: number[], value: number | null) =>
  value === null || steps.includes(value) ? steps : [...steps, value].sort((a, b) => a - b);

const limit = (value: string) => (value === '' ? null : Number(value));

export function AllDestinations({
  detail,
  list,
  onUpdate,
}: {
  detail: WeekendDetail;
  list: readonly Destination[];
  /** Without it the cards have no pencil, as during a round. */
  onUpdate?: (data: DestinationFinding) => void;
}) {
  const shell = useShell();
  const t = useT().destination;
  const b = t.browse;
  const manager = can(shell.actor, 'destination.manage', detail.role, false);
  const [choice, change, reset] = useChoice();
  const shown = useMemo(() => browseDestinations(list, choice), [list, choice]);
  const offered = useMemo(() => airportsOf(list), [list]);
  const costSteps = withValue(costLimitSteps(list), choice.costLimit);
  const timeSteps = withValue(timeLimitSteps(list), choice.timeLimit);
  const chosen = choice.airports.filter((code) => offered.includes(code));
  const isDefault =
    JSON.stringify({ ...choice, airports: chosen }) === JSON.stringify(DEFAULT_BROWSE_CHOICE);
  const toggle = (code: string) =>
    change({
      airports: chosen.includes(code) ? chosen.filter((c) => c !== code) : [...chosen, code],
    });
  return (
    <div className="stack">
      <Card title={t.allDestinations}>
        <div className="stack">
          <label className="ui-field">
            {b.search}
            <input
              className="ui-input"
              type="search"
              value={choice.search}
              placeholder={b.searchPlaceholder}
              onChange={(e) => change({ search: e.target.value })}
            />
          </label>
          <div className="browse-airports" role="group" aria-label={b.airports}>
            <span className="ui-note">{b.airports}</span>
            {offered.map((code) => (
              <button
                key={code}
                type="button"
                className="ui-chip"
                aria-pressed={chosen.includes(code)}
                onClick={() => toggle(code)}
              >
                {code}
              </button>
            ))}
          </div>
          <div className="browse-selects">
            <label className="ui-field">
              {b.costLimit}
              <select
                className="ui-input"
                value={choice.costLimit ?? ''}
                onChange={(e) => change({ costLimit: limit(e.target.value) })}
              >
                <option value="">{b.any}</option>
                {costSteps.map((chf) => (
                  <option key={chf} value={chf}>
                    {b.costUpTo(groupThousands(String(chf)))}
                  </option>
                ))}
              </select>
            </label>
            <label className="ui-field">
              {b.timeLimit}
              <select
                className="ui-input"
                value={choice.timeLimit ?? ''}
                onChange={(e) => change({ timeLimit: limit(e.target.value) })}
              >
                <option value="">{b.any}</option>
                {timeSteps.map((hours) => (
                  <option key={hours} value={hours}>
                    {b.timeUpTo(duration(hours))}
                  </option>
                ))}
              </select>
            </label>
            <label className="ui-field">
              {b.order}
              <select
                className="ui-input"
                value={choice.order}
                onChange={(e) => change({ order: e.target.value as BrowseChoice['order'] })}
              >
                {BROWSE_ORDERS.map((order) => (
                  <option key={order} value={order}>
                    {b.orders[order]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="browse-foot">
            <label className="ui-check">
              <input
                type="checkbox"
                checked={choice.directOnly}
                onChange={(e) => change({ directOnly: e.target.checked })}
              />
              {b.direct}
            </label>
            <span className="ui-note browse-count" aria-live="polite" aria-atomic="true">
              {b.count(shown.length, list.length)}
            </span>
            <Button kind="ghost" disabled={isDefault} onClick={reset}>
              {b.reset}
            </Button>
          </div>
        </div>
      </Card>
      {shown.length ? (
        <ul className="browse-grid">
          {shown.map((d) => (
            <li key={d.id} className="browse-card">
              <button
                type="button"
                className="browse-card__open"
                onClick={() =>
                  shell.openDialog(
                    <DetailsDialog weekendId={detail.id} destination={d} browse={shown} />,
                  )
                }
              >
                <Picture weekendId={detail.id} destination={d} className="browse-card__picture" />
                <span className="browse-card__text">
                  <b>{d.city}</b>
                  <span>{d.country}</span>
                  <span className="ui-note">{d.character}</span>
                  <span className="browse-card__summary">{d.summary}</span>
                </span>
                <span className="browse-card__facts">
                  <span>{costText(d)}</span>
                  <span>
                    {duration(d.flight.hours)}
                    {d.flight.direct && `, ${t.shortlist.direct}`}
                  </span>
                </span>
              </button>
              {manager && onUpdate && (
                <Button
                  icon="pencil"
                  kind="icon"
                  disabled={!shell.online}
                  label={t.shortlist.editLabel(d.city)}
                  onClick={() =>
                    shell.openDialog(
                      <EditDialog weekendId={detail.id} destination={d} onUpdate={onUpdate} />,
                    )
                  }
                />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Card>
          <Empty icon="search" title={b.emptyTitle} text={b.emptyText}>
            <Button onClick={reset}>{b.reset}</Button>
          </Empty>
        </Card>
      )}
    </div>
  );
}
