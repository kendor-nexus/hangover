import { useState } from 'react';
import { can, type ResponseAnswer, type ResponseEntry, type WeekendDetail } from '@hangover/shared';
import { initialsFor, useShell } from '../../frame/shell.ts';
import { useT } from '../../i18n/index.tsx';
import type { Queued } from '../../sync/local.ts';
import {
  Button,
  Card,
  Choice,
  Empty,
  ExternalNote,
  FormDialog,
  Icon,
  Initials,
} from '../../ui.tsx';

/** The three answers with their words, in the order of the choice. */
const answersOf = (t: ReturnType<typeof useT>): readonly (readonly [ResponseAnswer, string])[] => [
  ['yes', t.responses.answers.yes],
  ['maybe', t.responses.answers.maybe],
  ['no', t.responses.answers.no],
];

/** Answer of this person still in the queue of the device (F10.3). */
const waiting = (pending: readonly Queued[], personId: string) =>
  pending.some((q) => q.type === 'responses.response' && q.payload.personId === personId);

/**
 * Badge of an answer; all have the same width, so a changed answer moves nothing (N8). One still
 * on the device gets a dashed outline, which takes no room.
 */
function Badge({ answer, pending }: { answer: ResponseAnswer | null; pending: boolean }) {
  const t = useT().responses;
  const wait = pending ? ' response-badge--pending' : '';
  const title = pending ? t.notSent : undefined;
  if (answer === 'yes') {
    return (
      <span className={`ui-badge ui-badge--ok response-badge${wait}`} title={title}>
        <Icon name="check" />
        {t.badge.yes}
      </span>
    );
  }
  if (answer === 'no') {
    return (
      <span className={`ui-badge ui-badge--crit response-badge${wait}`} title={title}>
        <Icon name="x" />
        {t.badge.no}
      </span>
    );
  }
  return (
    <span
      className={`ui-badge${answer ? ' ui-badge--warn' : ''} response-badge${wait}`}
      title={title}
    >
      {answer ? t.badge.maybe : t.badge.open}
    </span>
  );
}

/** Answer of another person, entered by an organizer (F5.1). */
function ProxyDialog({ entry }: { entry: ResponseEntry }) {
  const shell = useShell();
  const tt = useT();
  const t = tt.responses;
  const [answer, setAnswer] = useState<ResponseAnswer | ''>(entry.answer ?? '');
  const [note, setNote] = useState(entry.note ?? '');
  const save = () => {
    shell.save('responses.response', { personId: entry.personId, answer: answer || null, note });
    shell.closeDialog();
  };
  return (
    <FormDialog
      title={t.proxy.title(entry.name)}
      onClose={shell.closeDialog}
      submitLabel={tt.common.save}
      errorLine={false}
      onSubmit={save}
    >
      <p className="quiet">{t.proxy.hint}</p>
      <Choice name={t.proxy.choice} options={answersOf(tt)} value={answer} onChange={setAnswer} />
      <label className="ui-field">
        {t.note}
        <textarea
          className="ui-input"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
    </FormDialog>
  );
}

/** Responses: own answer with note, answers of all, entry on behalf of others (F5, F2.4). */
export function ResponsesTab({ detail }: { detail: WeekendDetail }) {
  const shell = useShell();
  const tt = useT();
  const t = tt.responses;
  const data = shell.modules?.responses;
  const [note, setNote] = useState<string | null>(null);

  if (!detail.startsOn) {
    return (
      <Card>
        <Empty icon="user-check" title={t.noDate.title} text={t.noDate.text} />
      </Card>
    );
  }
  if (!data) return null;
  const external = detail.settings.responsesMode === 'external';
  const organizer = can(shell.actor, 'response.proxy', detail.role, false);
  const mine = data.responses.find((r) => r.personId === shell.me.id);
  const locked = detail.state === 'archive';

  const save = (
    personId: string,
    patch: { answer?: ResponseAnswer | null; note?: string | null },
  ) => shell.save('responses.response', { personId, ...patch });

  const ownCard = mine && (!external || organizer) && (
    <Card
      title={t.mine}
      right={waiting(shell.pending, mine.personId) && <span className="ui-note">{t.notSent}</span>}
    >
      <div className="stack">
        <Choice
          name={t.choice}
          options={answersOf(tt)}
          value={mine.answer ?? ('' as ResponseAnswer)}
          disabled={locked}
          onChange={(answer) => save(mine.personId, { answer })}
        />
        <label className="ui-field">
          {t.note}
          <textarea
            className="ui-input"
            rows={2}
            maxLength={500}
            disabled={locked}
            value={note ?? mine.note ?? ''}
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => {
              if (note !== null && note !== (mine.note ?? '')) {
                save(mine.personId, { note });
              }
              setNote(null);
            }}
          />
        </label>
      </div>
    </Card>
  );
  const { counts } = data;
  return (
    <div className="stack">
      {external && <ExternalNote step={t.step} />}
      <div className="columns columns--equal">
        {ownCard}
        <Card
          title={t.all}
          right={<span className="ui-note">{t.counts(counts.yes, counts.maybe, counts.no)}</span>}
        >
          <ul className="list list--responses">
            {data.responses.map((r) => (
              <li key={r.personId}>
                <Initials name={r.name} initials={initialsFor(shell, r.name)} />
                <span className="center">
                  <b>{r.name}</b>
                  <span className="ui-note truncate">{r.note ?? '\u00a0'}</span>
                </span>
                <Badge answer={r.answer} pending={waiting(shell.pending, r.personId)} />
                {/* The column of the pencil keeps its room without a pencil (F5.2, N8). */}
                <span className="pencil">
                  {organizer && r.personId !== shell.me.id && !locked && (
                    <Button
                      icon="pencil"
                      kind="icon ghost"
                      label={t.enterFor(r.name)}
                      onClick={() => shell.openDialog(<ProxyDialog entry={r} />)}
                    />
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
