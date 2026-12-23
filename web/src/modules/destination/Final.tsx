import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useT } from '../../i18n/index.tsx';
import { Button, Card, Icon } from '../../ui.tsx';
import { Facts, SameWidth, Thumb } from './parts.tsx';
import { NotVoting, RoundControl, RoundHead, useBallot, type RoundProps } from './RoundParts.tsx';

/** Height of a row in the ranking plus the gap, for dragging (draft: 64 + 8). */
const ROW = 72;
/** Band at the edge of the visible area in which dragging scrolls the page, and its top speed per frame. */
const EDGE = 48;
const SPEED = 12;

/** Visible area between the title bar and the bottom navigation of the phone (N5). */
function visibleBand() {
  const bar = document.querySelector('.ui-mobilebar')?.getBoundingClientRect();
  const nav = document.querySelector('.ui-bottomnav')?.getBoundingClientRect();
  return {
    top: bar?.height ? bar.bottom : 0,
    bottom: nav?.height ? nav.top : window.innerHeight,
  };
}

/** Final: own ranking of all finalists, at most one veto (F4.5). */
export function Final({ detail, data, round, byId, onUpdate }: RoundProps) {
  const t = useT().destination;
  const save = useBallot(detail, round, onUpdate);
  const ids = round.entries.map((e) => e.destinationId);
  const mine = data.myBallot;
  const [order, setOrder] = useState<string[]>(() =>
    mine?.ranking?.length === ids.length ? [...mine.ranking] : ids,
  );
  const [veto, setVeto] = useState<string | null>(mine?.veto ?? null);
  const list = useRef<HTMLOListElement>(null);
  const drag = useRef<{
    from: number;
    to: number;
    /** Pointer at the start and now, in the coordinates of the viewport. */
    startY: number;
    y: number;
    /** Scroll position at the start. */
    scrollY: number;
    frame: number;
  } | null>(null);
  const voted = Boolean(mine?.ranking);

  const move = (from: number, to: number) =>
    setOrder((o) => {
      const next = [...o];
      const [id] = next.splice(from, 1);
      next.splice(to, 0, id!);
      return next;
    });
  const rows = () => [...(list.current?.children ?? [])] as HTMLElement[];
  const reset = () =>
    rows().forEach((row) => {
      row.style.transform = '';
      row.style.zIndex = '';
      row.classList.remove('dragging');
    });
  // Positions the rows for the pointer; the scrolled distance counts like a moved pointer.
  const moved = (state: NonNullable<typeof drag.current>) =>
    state.y + window.scrollY - (state.startY + state.scrollY);
  const layout = () => {
    const state = drag.current;
    if (!state) return;
    const raw = moved(state);
    // The dragged row stays within the ranking, so scrolling ends at its first or last place.
    const d = Math.min((order.length - 1 - state.from) * ROW, Math.max(-state.from * ROW, raw));
    state.to = Math.min(order.length - 1, Math.max(0, state.from + Math.round(d / ROW)));
    rows().forEach((row, i) => {
      if (i === state.from) row.style.transform = `translateY(${d}px)`;
      else if (i > state.from && i <= state.to) row.style.transform = `translateY(-${ROW}px)`;
      else if (i < state.from && i >= state.to) row.style.transform = `translateY(${ROW}px)`;
      else row.style.transform = '';
    });
  };
  // At the edge of the visible area the page scrolls along, faster the closer to the edge, until
  // the dragged row stands fully visible at the first or last place (F4.5).
  const scrollStep = () => {
    const state = drag.current;
    if (!state) return;
    state.frame = 0;
    const band = visibleBand();
    const row = rows()[state.from]?.getBoundingClientRect();
    if (!row) return;
    const up = state.y < state.startY ? band.top + EDGE - state.y : 0;
    const down = state.y > state.startY ? state.y - (band.bottom - EDGE) : 0;
    // Done only when the row has fully reached its end place, not when it rounds to it.
    const atFirst = moved(state) <= -state.from * ROW;
    const atLast = moved(state) >= (order.length - 1 - state.from) * ROW;
    let speed = 0;
    if (up > 0 && !(atFirst && row.top >= band.top)) speed = -Math.min(SPEED, up / 4 + 1);
    else if (down > 0 && !(atLast && row.bottom <= band.bottom))
      speed = Math.min(SPEED, down / 4 + 1);
    if (!speed) return;
    const was = window.scrollY;
    window.scrollBy({ top: Math.round(speed), behavior: 'instant' });
    if (window.scrollY === was) return;
    layout();
    state.frame = requestAnimationFrame(scrollStep);
  };
  const onGrip = (e: ReactPointerEvent, from: number) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = {
      from,
      to: from,
      startY: e.clientY,
      y: e.clientY,
      scrollY: window.scrollY,
      frame: 0,
    };
    const row = rows()[from];
    row?.classList.add('dragging');
    if (row) row.style.zIndex = '2';
  };
  const onGripMove = (e: ReactPointerEvent) => {
    const state = drag.current;
    if (!state) return;
    state.y = e.clientY;
    layout();
    if (!state.frame) state.frame = requestAnimationFrame(scrollStep);
  };
  const onGripUp = () => {
    const state = drag.current;
    drag.current = null;
    if (state?.frame) cancelAnimationFrame(state.frame);
    reset();
    if (state && state.to !== state.from) move(state.from, state.to);
  };
  useEffect(
    () => () => {
      if (drag.current?.frame) cancelAnimationFrame(drag.current.frame);
    },
    [],
  );

  const first = byId.get(order[0]!)!;
  const points = (i: number) => ids.length - 1 - i;
  return (
    <div className="stack">
      <RoundHead round={round} text={t.final.rule(ids.length - 1)} />
      {!data.canVote && <NotVoting />}
      <div className="columns columns--main">
        <Card
          title={t.final.myRanking}
          right={
            <span className={`ui-badge ui-badge--ok voted${voted ? '' : ' invisible'}`}>
              <Icon name="check" />
              {t.round.voted}
            </span>
          }
        >
          <ol className="rank" ref={list}>
            {order.map((id, i) => {
              const d = byId.get(id)!;
              return (
                <li key={id}>
                  <button
                    type="button"
                    className="handle"
                    aria-label={t.final.move(d.city)}
                    disabled={!data.canVote}
                    onPointerDown={(e) => onGrip(e, i)}
                    onPointerMove={onGripMove}
                    onPointerUp={onGripUp}
                    onPointerCancel={onGripUp}
                  >
                    <Icon name="grip-vertical" size={18} />
                  </button>
                  <span className="place">{i + 1}</span>
                  <Thumb weekendId={detail.id} destination={d} />
                  <span className="center">
                    <b className="truncate">{d.city}</b>
                    <span className="ui-note">{t.final.points(points(i))}</span>
                  </span>
                  <span className="arrows">
                    <Button
                      icon="arrow-up"
                      kind="icon sm"
                      label={t.final.up(d.city)}
                      disabled={i === 0 || !data.canVote}
                      onClick={() => move(i, i - 1)}
                    />
                    <Button
                      icon="arrow-down"
                      kind="icon sm"
                      label={t.final.down(d.city)}
                      disabled={i === order.length - 1 || !data.canVote}
                      onClick={() => move(i, i + 1)}
                    />
                  </span>
                  <Button
                    icon="ban"
                    kind="sm veto"
                    label={t.final.vetoAgainst(d.city)}
                    pressed={veto === id}
                    disabled={!data.canVote}
                    onClick={() => setVeto((v) => (v === id ? null : id))}
                  >
                    {t.final.veto}
                  </Button>
                </li>
              );
            })}
          </ol>
          <div className="row rank-foot">
            <span className="ui-note truncate">
              {veto ? t.final.vetoAgainst(byId.get(veto)?.city ?? '') : t.final.noVeto}
            </span>
            {data.canVote && (
              <span className="right">
                <Button
                  kind="primary"
                  onClick={() =>
                    void save({ ranking: order, veto }, voted ? t.round.saved : t.round.voted)
                  }
                >
                  <SameWidth shown={voted ? 1 : 0} labels={[t.round.vote, t.round.saveChange]} />
                </Button>
              </span>
            )}
          </div>
        </Card>
        <div className="stack wide-only">
          <Card title={t.final.first(first.city)}>
            <p>{first.summary}</p>
            <Facts destination={first} />
          </Card>
        </div>
      </div>
      <RoundControl detail={detail} round={round} onUpdate={onUpdate} />
    </div>
  );
}
