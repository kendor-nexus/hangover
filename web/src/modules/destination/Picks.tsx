import { useState } from 'react';
import { useT } from '../../i18n/index.tsx';
import { Button, Card } from '../../ui.tsx';
import { costText, duration, listText, SameWidth, Thumb } from './parts.tsx';
import { NotVoting, RoundControl, RoundHead, useBallot, type RoundProps } from './RoundParts.tsx';

/** Tiebreak and runoff: pick among the tied (F4.17, F4.18). */
export function Picks({ detail, data, round, byId, onUpdate }: RoundProps) {
  const t = useT().destination;
  const save = useBallot(detail, round, onUpdate);
  const ids = round.entries.map((e) => e.destinationId);
  const n = round.picks ?? 1;
  const [picked, setPicked] = useState<string[]>(() => data.myBallot?.picks ?? []);
  const voted = Boolean(data.myBallot?.picks);
  const names = (list: readonly string[]) => listText(list.map((id) => byId.get(id)?.city ?? ''));
  const text =
    round.kind === 'tiebreak'
      ? t.picks.tiebreak(names(round.seeded), round.seeded.length, ids.length, n)
      : t.picks.runoff(names(ids));
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(-n)));
  return (
    <div className="stack">
      <RoundHead round={round} text={text} />
      {!data.canVote && <NotVoting />}
      <Card title={t.picks.title(n)}>
        <ul className="list">
          {ids.map((id) => {
            const d = byId.get(id)!;
            const on = picked.includes(id);
            return (
              <li key={id}>
                <Thumb weekendId={detail.id} destination={d} />
                <span className="center">
                  <b>{d.city}</b>
                  <span className="ui-note">
                    {duration(d.flight.hours)} · {costText(d)}
                  </span>
                </span>
                <span className="choice-button">
                  <Button
                    icon={on ? 'check' : undefined}
                    kind={`full${on ? ' primary' : ''}`}
                    pressed={on}
                    disabled={!data.canVote}
                    label={t.picks.chooseLabel(d.city)}
                    onClick={() => toggle(id)}
                  >
                    {on ? t.picks.chosen : t.picks.choose}
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
        <div className="row rank-foot">
          <span className="ui-note truncate">{t.picks.progress(picked.length, n)}</span>
          {data.canVote && (
            <span className="right">
              <Button
                kind="primary"
                disabled={picked.length !== n}
                onClick={() => void save({ picks: picked }, voted ? t.round.saved : t.round.voted)}
              >
                <SameWidth shown={voted ? 1 : 0} labels={[t.round.vote, t.round.saveChange]} />
              </Button>
            </span>
          )}
        </div>
      </Card>
      <RoundControl detail={detail} round={round} onUpdate={onUpdate} />
    </div>
  );
}
