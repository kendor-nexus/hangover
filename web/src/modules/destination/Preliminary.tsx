import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import type { Destination } from '@hangover/shared';
import { useShell } from '../../frame/shell.ts';
import { useT } from '../../i18n/index.tsx';
import { Button, Card, Choice, Icon } from '../../ui.tsx';
import { DetailsDialog, Facts, Picture, Thumb } from './parts.tsx';
import { NotVoting, RoundControl, RoundHead, useBallot, type RoundProps } from './RoundParts.tsx';
import { DestinationList } from './Shortlist.tsx';

/** Swipe distance that counts as a vote, as in the draft. */
const SWIPE = 90;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * F4.27: on the phone the card is as high as the window less what stands above and below it. What
 * stands above (title bar, tabs, head, ...) depends on the font: where its glyphs are wider, a tab
 * wraps to a second row and the card would reach under the buttons. So the card measures where it
 * really starts and the CSS takes its height from `--above`; the sum of fixed heights in the style
 * sheet only holds until this has run. The value only changes when something above the card
 * changes its size, so nothing shifts while voting (N8).
 */
function useSpaceAbove(field: RefObject<HTMLElement | null>) {
  // After every render: the card and the elements above it are replaced when a view changes.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    const measure = () => {
      // Hidden while all destinations are open (F4.24): keep the last value.
      if (el.getClientRects().length === 0) return;
      const above = `${Math.round((el.getBoundingClientRect().top + window.scrollY) * 100) / 100}px`;
      if (el.style.getPropertyValue('--above') !== above) el.style.setProperty('--above', above);
    };
    measure();
    const observer = new ResizeObserver(measure);
    // The card moves when one of the elements above it, in the field or around it, changes its size.
    for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
      for (let e = node.previousElementSibling; e; e = e.previousElementSibling)
        observer.observe(e);
    }
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  });
}

/** Card of one destination to swipe (F4.2, F4.3). */
function SwipeCard({
  weekendId,
  destination,
  top,
  onDetails,
}: {
  weekendId: string;
  destination: Destination;
  top: boolean;
  onDetails?: () => void;
}) {
  const { common, destination: t } = useT();
  return (
    <article
      className={`destination-card ${top ? 'destination-card--top' : 'destination-card--bottom'}`}
      aria-label={destination.city}
      aria-hidden={!top}
    >
      <Picture weekendId={weekendId} destination={destination}>
        <div className="destination-picture__name">
          <b>{destination.city}</b>
          {destination.country} · {destination.character}
        </div>
        {top && (
          <button type="button" className="destination-card__more" onClick={onDetails}>
            <Icon name="info" size={14} />
            {t.facts.allDetails}
          </button>
        )}
      </Picture>
      <div className="destination-card__text">
        <p>{destination.summary}</p>
        <Facts destination={destination} />
      </div>
      <span className="stamp stamp--yes">{common.yes}</span>
      <span className="stamp stamp--no">{common.no}</span>
    </article>
  );
}

/** Preliminary round: one destination after the other, swipe or arrow keys (F4.3). */
export function Preliminary({ detail, data, round, byId, onUpdate }: RoundProps) {
  const shell = useShell();
  const { common, destination: t } = useT();
  const save = useBallot(detail, round, onUpdate);
  const ids = round.entries.map((e) => e.destinationId);
  const answers = data.myBallot?.answers ?? {};
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const merged = { ...answers, ...local };
  const firstOpen = ids.findIndex((id) => merged[id] === undefined);
  const [back, setBack] = useState<number | null>(null);
  const index = back ?? firstOpen;
  const done = index === -1;
  const card = useRef<HTMLDivElement>(null);
  useSpaceAbove(card);
  const drag = useRef<{ x: number; d: number } | null>(null);
  // Counts the answers given here; a card is busy from its answer until the next one shows.
  const [step, setStep] = useState(0);
  const busy = useRef<number | null>(null);
  const queued = useRef<boolean[]>([]);

  const vote = (yes: boolean) => {
    // Without connection a vote is not available (F10.4).
    if (!shell.online) return;
    if (done) {
      queued.current = [];
      return;
    }
    // A key or tap during the animation rates the next card as soon as it shows (F4.3).
    if (busy.current !== null) {
      queued.current.push(yes);
      return;
    }
    const id = ids[index]!;
    busy.current = step;
    const next = () => {
      setLocal((l) => ({ ...l, [id]: yes }));
      // After a card shown again the next one is the first without an answer.
      setBack(null);
      setStep((s) => s + 1);
      const last = ids.every((x) => x === id || merged[x] !== undefined);
      void save({ answers: { [id]: yes } }, last ? t.round.voted : undefined);
    };
    const el = card.current?.querySelector<HTMLElement>('.destination-card--top');
    if (!el || reducedMotion()) return next();
    el.style.transition = 'transform 0.18s ease-in, opacity 0.18s';
    el.style.transform = `translateX(${yes ? 130 : -130}%) rotate(${yes ? 14 : -14}deg)`;
    el.style.opacity = '0';
    setTimeout(next, 180);
  };

  const voteRef = useRef(vote);
  // Before the browser handles the next key, the handler knows the card now shown.
  useLayoutEffect(() => {
    voteRef.current = vote;
    if (busy.current === null || busy.current === step) return;
    // The next card shows: a remembered key or tap rates it before any new input can.
    busy.current = null;
    const yes = queued.current.shift();
    if (yes !== undefined) vote(yes);
  });
  useEffect(() => {
    if (done || !data.canVote) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      // Hidden while all destinations are open (F4.24).
      if (card.current?.getClientRects().length === 0) return;
      if (e.key === 'ArrowRight') voteRef.current(true);
      if (e.key === 'ArrowLeft') voteRef.current(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [done, data.canVote]);

  const stamp = (el: HTMLElement, d: number) => {
    el.style.transform = `translateX(${d}px) rotate(${d / 22}deg)`;
    el.querySelector<HTMLElement>('.stamp--yes')!.style.opacity = String(
      Math.min(1, Math.max(0, d / SWIPE)),
    );
    el.querySelector<HTMLElement>('.stamp--no')!.style.opacity = String(
      Math.min(1, Math.max(0, -d / SWIPE)),
    );
  };
  const onPointerDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('button') || busy.current !== null) return;
    drag.current = { x: e.clientX, d: 0 };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const el = card.current?.querySelector<HTMLElement>('.destination-card--top');
    if (!drag.current || !el) return;
    drag.current.d = e.clientX - drag.current.x;
    el.style.transition = '';
    stamp(el, drag.current.d);
  };
  const onPointerUp = () => {
    const el = card.current?.querySelector<HTMLElement>('.destination-card--top');
    const d = drag.current?.d ?? 0;
    drag.current = null;
    if (!el) return;
    if (Math.abs(d) > SWIPE) return vote(d > 0);
    el.style.transition = 'transform 0.15s';
    stamp(el, 0);
  };

  const head = (
    <RoundHead round={round} text={t.preliminary.rule} hideOnPhone={!done && data.canVote} />
  );
  if (!data.canVote) {
    return (
      <div className="stack">
        {head}
        <NotVoting />
        <DestinationList
          detail={detail}
          list={ids.map((id) => byId.get(id)!)}
          title={t.round.destinations}
          className="list"
        />
        <RoundControl detail={detail} round={round} onUpdate={onUpdate} />
      </div>
    );
  }
  if (done) {
    return (
      <div className="stack">
        {head}
        <Card
          title={t.preliminary.myRating}
          right={<span className="ui-note">{t.preliminary.changeable}</span>}
        >
          <ul className="list">
            {ids.map((id) => {
              const d = byId.get(id)!;
              return (
                <li key={id}>
                  <Thumb weekendId={detail.id} destination={d} />
                  <span className="center">
                    <b>{d.city}</b>
                    <span className="ui-note">{d.country}</span>
                  </span>
                  <span className="rating">
                    <Choice
                      name={d.city}
                      options={[
                        ['yes', common.yes],
                        ['no', common.no],
                      ]}
                      value={merged[id] ? 'yes' : 'no'}
                      onChange={(v) => {
                        setLocal((l) => ({ ...l, [id]: v === 'yes' }));
                        void save({ answers: { [id]: v === 'yes' } });
                      }}
                    />
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
        <RoundControl detail={detail} round={round} onUpdate={onUpdate} />
      </div>
    );
  }
  const current = byId.get(ids[index]!)!;
  const following = ids[index + 1] ? byId.get(ids[index + 1]!) : undefined;
  return (
    <div className="stack">
      {head}
      <div className="swipe">
        <div className="swipe-head">
          <div className="row">
            <span className="ui-note">{t.preliminary.progress(index + 1, ids.length)}</span>
            <span className="ui-note right">{t.preliminary.swipeHint}</span>
          </div>
          <div className="progress">
            <span style={{ width: `${(index / ids.length) * 100}%` }} />
          </div>
        </div>
        <div
          className="card-field"
          ref={card}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {following && (
            <SwipeCard
              key={following.id}
              weekendId={detail.id}
              destination={following}
              top={false}
            />
          )}
          <SwipeCard
            key={current.id}
            weekendId={detail.id}
            destination={current}
            top
            onDetails={() =>
              shell.openDialog(<DetailsDialog weekendId={detail.id} destination={current} />)
            }
          />
        </div>
        <div className="swipe-buttons">
          <Button icon="x" kind="no" onClick={() => vote(false)}>
            {common.no}
          </Button>
          <Button icon="check" kind="yes" onClick={() => vote(true)}>
            {common.yes}
          </Button>
        </div>
        <Button kind="ghost sm" disabled={index === 0} onClick={() => setBack(index - 1)}>
          {t.preliminary.lastAgain}
        </Button>
      </div>
      <RoundControl detail={detail} round={round} onUpdate={onUpdate} />
    </div>
  );
}
