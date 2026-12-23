import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  destinationRefusalOf,
  groupThousands,
  listOf,
  type Destination,
  type DestinationFinding,
  type DestinationImage,
  type Round,
} from '@hangover/shared';
import { ApiError } from '../../api.ts';
import { useShell } from '../../frame/shell.ts';
import { LEGACY_OWN_IMAGE } from '../../i18n/destination.de.ts';
import { texts, useT } from '../../i18n/index.tsx';
import { WeekendPicture } from '../../picture.tsx';
import { Button, Dialog } from '../../ui.tsx';

/** Pieces of the destination finding shared by its views (docs/02-spec-ui.html, Destination). */

/** Name of a round kind, in the head of the round and in the result. */
export const roundName = (kind: Round['kind']) => texts().destination.roundName[kind];

/** Message of a refused take or start by its actual cause (F4.1); `fallback` for any other error. */
export function refusedText(error: unknown, fallback: string): string {
  const key =
    error instanceof ApiError && error.status === 409
      ? destinationRefusalOf(error.serverMessage)
      : undefined;
  return key ? texts().destination.refused[key] : fallback;
}

/** Names as an enumeration: «Riga, Oslo, and Bern». */
export const listText = (names: readonly string[]) => listOf(names);

/** Flight time in hours and minutes: 1.7 → «1 h 42». */
export function duration(hours: number): string {
  const minutes = Math.round(hours * 60);
  const rest = minutes % 60;
  return rest
    ? `${Math.floor(minutes / 60)} h ${String(rest).padStart(2, '0')}`
    : `${minutes / 60} h`;
}

/** Whole francs with the thousands separator of the expenses: 1’250. */
const francs = (n: number) => groupThousands(String(n));

const flightText = (d: Destination) =>
  texts().destination.facts.flight(
    duration(d.flight.hours),
    d.flight.direct,
    listOf(d.flight.airports),
  );
export const costText = (d: Destination) =>
  texts().destination.facts.costRange(francs(d.costs.totalMin), francs(d.costs.totalMax));
const weatherText = (d: Destination) =>
  texts().destination.facts.weather(d.weather.minC, d.weather.maxC, d.weather.description);
export const placeName = (d: Destination) => `${d.city}, ${d.country}`;

export const chosenImage = (d: Destination) => d.images.find((i) => i.chosen) ?? null;

/**
 * Title of a picture for display; an own picture is named in the language of the UI, also with
 * the German title of before migration 0081 that an older backup may still hold (N4).
 */
export const imageTitle = (image: Pick<DestinationImage, 'source' | 'title'>) =>
  image.source === 'own' || !image.title || image.title === LEGACY_OWN_IMAGE
    ? texts().destination.edit.ownImage
    : image.title;
export const imageUrl = (weekendId: string, d: Destination, imageId: string) =>
  `/api/weekends/${weekendId}/destinations/${d.id}/images/${imageId}`;

/** All destinations the finding knows, taken and in the preview. */
export const destinationIndex = (data: DestinationFinding) =>
  new Map([...data.shortlist, ...(data.preview ?? [])].map((d) => [d.id, d]));

/** Picture with credit; without one the drawn city of the draft stands in (F4.12, F4.13). */
export function Picture({
  weekendId,
  destination,
  className = '',
  children,
}: {
  weekendId: string;
  destination: Destination;
  className?: string;
  children?: ReactNode;
}) {
  const t = useT().destination;
  const image = chosenImage(destination);
  return (
    <div className={`destination-picture ${className}`}>
      {image ? (
        <img src={imageUrl(weekendId, destination, image.id)} alt="" draggable={false} />
      ) : (
        <WeekendPicture id={destination.id} className="destination-picture__drawing" />
      )}
      {image && (
        <span className="destination-picture__credit truncate">
          {t.facts.credit(image.license ? `${image.author}, ${image.license}` : image.author)}
        </span>
      )}
      {children}
    </div>
  );
}

/** Small picture in lists, as large as its placeholder (N8). */
export function Thumb({ weekendId, destination }: { weekendId: string; destination: Destination }) {
  const image = chosenImage(destination);
  return image ? (
    <span className="thumbnail">
      <img src={imageUrl(weekendId, destination, image.id)} alt="" draggable={false} />
    </span>
  ) : (
    <WeekendPicture id={destination.id} className="thumbnail" />
  );
}

/**
 * Profile of a destination (F4.2): six rows on the card, fewer on the smaller card of a phone in
 * the preliminary round (F4.27, styles.css), everything in «All details».
 */
export function Facts({
  destination: d,
  full = false,
}: {
  destination: Destination;
  full?: boolean;
}) {
  const f = useT().destination.facts;
  const trips = d.dayTrips.map((x) => x.destination).join(', ');
  const rows: [string, ReactNode][] = full
    ? [
        [f.character, d.character],
        [f.flightRow, `${flightText(d)}; ${d.flight.airlines.join(', ')}`],
        [
          f.costs,
          f.breakdown(
            costText(d),
            francs(d.costs.flight),
            francs(d.costs.lodging),
            francs(d.costs.food),
            francs(d.costs.excursion),
          ),
        ],
        [f.nightlife, d.nightlife],
        [f.foodAndDrink, d.foodAndDrink],
        [
          f.dayTrips,
          d.dayTrips.length ? (
            <ul className="excursions">
              {d.dayTrips.map((x) => (
                <li key={x.destination}>
                  <b>{x.destination}</b>
                  {x.description && `: ${x.description}`}
                  {x.travel && ` (${x.travel})`}
                </li>
              ))}
            </ul>
          ) : (
            f.none
          ),
        ],
        [f.weatherRow, weatherText(d)],
        [f.events, d.events || f.noneKnown],
        [f.notes, d.notes || f.none],
      ]
    : [
        [f.flightRow, flightText(d)],
        [f.costs, costText(d)],
        [f.nightlife, d.nightlife],
        [f.food, d.foodAndDrink],
        [f.dayTrip, trips || f.noDayTrip],
        [f.weatherRow, weatherText(d)],
      ];
  return (
    <dl className={`profile${full ? ' profile--full' : ''}`}>
      {rows.map(([label, value]) => (
        <div key={label} className="profile__row">
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Everything about one destination (F4.2). With `browse`, the list of the moment the dialog was
 * opened, it moves to the previous and the next destination by button and arrow key (F4.26).
 */
export function DetailsDialog({
  weekendId,
  destination,
  browse,
}: {
  weekendId: string;
  destination: Destination;
  browse?: readonly Destination[];
}) {
  const { closeDialog } = useShell();
  const t = useT();
  const [index, setIndex] = useState(() =>
    Math.max(0, browse?.findIndex((d) => d.id === destination.id) ?? 0),
  );
  const body = useRef<HTMLDivElement>(null);
  const shown = browse?.[index] ?? destination;
  const go = (step: number) =>
    setIndex((i) => Math.min(Math.max(i + step, 0), (browse?.length ?? 1) - 1));
  useEffect(() => {
    if (!browse) return;
    const last = browse.length - 1;
    const step = (by: number) => setIndex((i) => Math.min(Math.max(i + by, 0), last));
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
      if (
        event.target instanceof HTMLElement &&
        /^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName)
      ) {
        return;
      }
      if (event.key === 'ArrowLeft') step(-1);
      if (event.key === 'ArrowRight') step(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [browse]);
  useEffect(() => {
    const scroller = body.current?.closest('.ui-dialog__body');
    if (scroller) scroller.scrollTop = 0;
  }, [shown.id]);
  // At an end the button just used is disabled: focus moves to the other arrow, not to nowhere.
  const previousButton = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const moved = useRef(index);
  useEffect(() => {
    if (moved.current === index) return;
    moved.current = index;
    const active = document.activeElement;
    const lost =
      active === document.body ||
      active === previousButton.current ||
      active === nextButton.current;
    if (!lost) return;
    if (index <= 0) nextButton.current?.focus();
    else if (index >= (browse?.length ?? 1) - 1) previousButton.current?.focus();
  }, [index, browse]);
  const image = chosenImage(shown);
  const b = t.destination.browse;
  const footer = browse && (
    <>
      <Button
        ref={previousButton}
        icon="chevron-left"
        kind="ghost"
        label={b.previous}
        disabled={index <= 0}
        onClick={() => go(-1)}
      />
      <span
        className="browse-position"
        style={{ minWidth: `${String(browse.length).length * 2 + 6}ch` }}
      >
        {b.position(index + 1, browse.length)}
      </span>
      <Button
        ref={nextButton}
        icon="chevron-right"
        kind="ghost"
        label={b.next}
        disabled={index >= browse.length - 1}
        onClick={() => go(1)}
      />
      <span className="ui-spacer" />
      <Button kind="primary" onClick={closeDialog}>
        {t.common.close}
      </Button>
    </>
  );
  return (
    <Dialog
      title={placeName(shown)}
      onClose={closeDialog}
      wide
      footer={footer}
      className={browse ? 'dialog--browse' : undefined}
    >
      <div className="stack" ref={body}>
        <Picture
          weekendId={weekendId}
          destination={shown}
          className="destination-picture--detail"
        />
        {image?.sourceUrl && (
          <a className="ui-link ui-note" href={image.sourceUrl} target="_blank" rel="noreferrer">
            {t.destination.facts.credit(imageTitle(image))}
          </a>
        )}
        <p>{shown.summary}</p>
        <Facts destination={shown} full />
      </div>
    </Dialog>
  );
}

/**
 * Label that changes with the state, as wide as its longest variant in every font, so the
 * button keeps its place (N8). Hidden variants count for the width only, not for the name.
 */
export function SameWidth({ shown, labels }: { shown: number; labels: readonly string[] }) {
  return (
    <span className="equal-width">
      {labels.map((label, i) => (
        <span key={label} aria-hidden={i !== shown}>
          {label}
        </span>
      ))}
    </span>
  );
}
