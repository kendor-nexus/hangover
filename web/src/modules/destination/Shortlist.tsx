import { useState } from 'react';
import {
  can,
  parseShortlist,
  shortlistProblemText,
  shortlistTemplate,
  TEMPLATE_COUNT,
  type Destination,
  type DestinationFinding,
  type WeekendDetail,
} from '@hangover/shared';
import { api, ApiError } from '../../api.ts';
import { copy } from '../../clipboard.ts';
import { useShell } from '../../frame/shell.ts';
import { texts, useT } from '../../i18n/index.tsx';
import { Button, Card, Empty } from '../../ui.tsx';
import { AllDestinations } from './AllDestinations.tsx';
import { EditDialog } from './EditDialog.tsx';
import { costText, DetailsDialog, duration, placeName, refusedText, Thumb } from './parts.tsx';

type Update = (data: DestinationFinding) => void;

/** Short line under the name in lists: flight time and costs. */
const listLine = (d: Destination) =>
  `${duration(d.flight.hours)}${d.flight.direct ? `, ${texts().destination.shortlist.direct}` : ''} · ${costText(d)}`;

/** Template for the AI and the field for its answer (F4.9, F4.10, F4.11). */
export function ShortlistInput({ detail, onUpdate }: { detail: WeekendDetail; onUpdate: Update }) {
  const shell = useShell();
  const t = useT().destination;
  const [count, setCount] = useState(String(TEMPLATE_COUNT));
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const wanted = Number.parseInt(count, 10);
  const template = shortlistTemplate({
    count: Number.isInteger(wanted) && wanted > 0 ? wanted : TEMPLATE_COUNT,
    persons: detail.participants.length,
    startsOn: detail.startsOn,
    endsOn: detail.endsOn,
    conditions: null,
  });
  const read = async () => {
    const result = parseShortlist(answer);
    if (!result.ok) return setError(shortlistProblemText(result.problem));
    const fenced = /^\s*```[a-z]*\s*\n([\s\S]*?)\n\s*```\s*$/i.exec(answer);
    setBusy(true);
    try {
      onUpdate(
        await api<DestinationFinding>(
          'PUT',
          `/api/weekends/${detail.id}/shortlist/preview`,
          JSON.parse(fenced ? fenced[1]! : answer),
        ),
      );
      setError('');
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 409
          ? t.shortlist.conflict
          : t.shortlist.previewFailed,
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="columns columns--equal">
      <Card title={t.shortlist.requestTitle}>
        <div className="stack">
          <p className="quiet">{t.shortlist.requestHint}</p>
          <label className="ui-field count">
            {t.shortlist.count}
            <input
              className="ui-input"
              type="number"
              min={1}
              max={100}
              inputMode="numeric"
              value={count}
              onChange={(e) => setCount(e.target.value)}
            />
          </label>
          <div className="code" aria-label={t.shortlist.template}>
            {template}
          </div>
          <div>
            <Button
              icon="copy"
              onClick={() => void copy(template, shell.toast, t.shortlist.copied)}
            >
              {t.shortlist.copy}
            </Button>
          </div>
        </div>
      </Card>
      <Card title={t.shortlist.answerTitle}>
        <div className="stack">
          <label className="ui-field">
            {t.shortlist.answer}
            <textarea
              className="ui-input"
              rows={8}
              placeholder={t.shortlist.answerPlaceholder}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
            />
          </label>
          <p className="ui-field__error hint" role="alert">
            {error}
          </p>
          <div className="row">
            <span className="right">
              <Button kind="primary" onClick={() => void read()} disabled={busy || !answer.trim()}>
                {t.shortlist.preview}
              </Button>
            </span>
          </div>
        </div>
      </Card>
    </div>
  );
}

/** Pasted shortlist before it is taken; every attribute and the picture change here (F4.10). */
export function Preview({
  detail,
  data,
  onUpdate,
}: {
  detail: WeekendDetail;
  data: DestinationFinding;
  onUpdate: Update;
}) {
  const shell = useShell();
  const { common, destination: t } = useT();
  const [error, setError] = useState('');
  const list = data.preview ?? [];
  const base = `/api/weekends/${detail.id}`;
  const call = async (method: string, path: string, body?: unknown) => {
    onUpdate(await api<DestinationFinding>(method, `${base}${path}`, body));
  };
  /** Takes the preview; with `start` the preliminary round begins as well (F4.1). */
  const take = async (start: boolean) => {
    try {
      await call('POST', '/shortlist/take', { start });
      setError('');
      shell.toast(start ? t.shortlist.started : t.shortlist.accepted);
    } catch (e) {
      setError(refusedText(e, t.shortlist.acceptFailed));
    }
  };
  return (
    <Card title={t.shortlist.previewTitle(list.length)}>
      <ul className="list list--destinations">
        {list.map((d) => (
          <li key={d.id}>
            <Thumb weekendId={detail.id} destination={d} />
            <span className="center">
              <b>{placeName(d)}</b>
              <span className="ui-note truncate">
                {d.imagesPending ? t.shortlist.searching : listLine(d)}
              </span>
            </span>
            <Button
              icon="pencil"
              kind="icon ghost"
              label={t.shortlist.editLabel(d.city)}
              onClick={() =>
                shell.openDialog(
                  <EditDialog weekendId={detail.id} destination={d} onUpdate={onUpdate} />,
                )
              }
            />
            <Button
              icon="trash-2"
              kind="icon ghost"
              label={t.shortlist.removeLabel(d.city)}
              onClick={() =>
                void call('DELETE', `/destinations/${d.id}`).then(() =>
                  shell.toast(t.shortlist.removed),
                )
              }
            />
          </li>
        ))}
      </ul>
      <div className="button-pair button-pair--stack gap">
        <Button kind="primary" onClick={() => void take(true)} disabled={!list.length}>
          {t.shortlist.acceptAndStart}
        </Button>
        <Button onClick={() => void take(false)} disabled={!list.length}>
          {t.shortlist.accept}
        </Button>
        <Button onClick={() => void call('DELETE', '/shortlist/preview')}>{common.back}</Button>
        <p className="ui-field__error hint error-row" role="alert">
          {error}
        </p>
      </div>
    </Card>
  );
}

/** Taken shortlist before the first round, for everybody; organizers start or replace (F4.1, F4.2). */
export function ShortlistView({
  detail,
  data,
  onUpdate,
  onReplace,
}: {
  detail: WeekendDetail;
  data: DestinationFinding;
  onUpdate: Update;
  onReplace: () => void;
}) {
  const shell = useShell();
  const manager = can(shell.actor, 'destination.manage', detail.role, false);
  const t = useT().destination;
  const [error, setError] = useState('');
  const start = async () => {
    try {
      onUpdate(await api<DestinationFinding>('POST', `/api/weekends/${detail.id}/rounds`));
      shell.toast(t.shortlist.started);
    } catch (e) {
      setError(refusedText(e, t.shortlist.startFailed));
    }
  };
  return (
    <div className="stack">
      {manager && (
        <fieldset className="offline-disabled" disabled={!shell.online}>
          <Card title={t.shortlist.roundTitle}>
            <div className="stack">
              <p className="quiet">{t.shortlist.taken}</p>
              <div className="button-pair">
                <Button kind="primary" onClick={() => void start()}>
                  {t.shortlist.start}
                </Button>
                <Button onClick={onReplace}>{t.shortlist.replace}</Button>
                <p className="ui-field__error hint error-row" role="alert">
                  {error}
                </p>
              </div>
            </div>
          </Card>
        </fieldset>
      )}
      <AllDestinations detail={detail} list={data.shortlist} onUpdate={onUpdate} />
    </div>
  );
}

/** All destinations of the shortlist with their profile (F4.2). */
export function DestinationList({
  detail,
  list,
  onUpdate,
  title,
  className = 'list list--destinations',
}: {
  detail: WeekendDetail;
  list: readonly Destination[];
  /** Without it the list has no pencil, as in a round. */
  onUpdate?: Update;
  title?: string;
  className?: string;
}) {
  const shell = useShell();
  const t = useT().destination;
  const manager = can(shell.actor, 'destination.manage', detail.role, false);
  return (
    <Card title={title ?? t.shortlist.title(list.length)}>
      <ul className={className}>
        {list.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              className="button-row"
              onClick={() =>
                shell.openDialog(<DetailsDialog weekendId={detail.id} destination={d} />)
              }
            >
              <Thumb weekendId={detail.id} destination={d} />
              <span className="center">
                <b>{placeName(d)}</b>
                <span className="ui-note truncate">{d.character}</span>
              </span>
            </button>
            {manager && onUpdate && (
              <Button
                icon="pencil"
                kind="icon ghost"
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
    </Card>
  );
}

/** For participants while the organizers assemble the shortlist. */
export function ShortlistPending() {
  const t = useT().destination;
  return (
    <Card>
      <Empty icon="sparkles" title={t.shortlist.pendingTitle} text={t.shortlist.pendingText} />
    </Card>
  );
}
