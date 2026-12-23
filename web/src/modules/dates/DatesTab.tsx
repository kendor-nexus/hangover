import { useState } from 'react';
import {
  can,
  formatDate,
  formatRange,
  hasStarted,
  mayUnfixDate,
  type DateOption,
  type PollAnswer,
  type WeekendDetail,
} from '@hangover/shared';
import { api } from '../../api.ts';
import { ConfirmDialog } from '../../frame/dialogs.tsx';
import { useShell } from '../../frame/shell.ts';
import { useT } from '../../i18n/index.tsx';
import {
  Button,
  Card,
  Choice,
  DateRangeFields,
  Empty,
  ExternalNote,
  FormDialog,
  Icon,
} from '../../ui.tsx';

/** The three answers with their words, in the order of the choice. */
const answersOf = (t: ReturnType<typeof useT>): readonly (readonly [PollAnswer, string])[] => [
  ['yes', t.dates.answers.yes],
  ['ifneeded', t.dates.answers.ifneeded],
  ['no', t.dates.answers.no],
];

/**
 * Circle of an answer in the table; «open» has the same size, so an answer moves nothing (N8). An
 * own answer still on the device gets a dashed outline, which takes no room (F10.3).
 */
function Mark({ answer, pending }: { answer: PollAnswer | undefined; pending?: boolean }) {
  const t = useT().dates;
  if (!answer) {
    return (
      <span className="answer answer--open" title={t.open}>
        ?
      </span>
    );
  }
  const label = t.answers[answer];
  return (
    <span
      className={`answer answer--${answer}${pending ? ' answer--pending' : ''}`}
      title={pending ? `${label}, ${t.notSent}` : label}
    >
      {answer === 'ifneeded' ? '(✓)' : <Icon name={answer === 'yes' ? 'check' : 'x'} />}
    </span>
  );
}

const rangeOf = (o: { startsOn: string; endsOn: string }) => formatRange(o.startsOn, o.endsOn);

function AddOptionDialog({ weekendId }: { weekendId: string }) {
  const shell = useShell();
  const t = useT().dates;
  const [range, setRange] = useState({ startsOn: '', endsOn: '' });
  const save = async () => {
    const { startsOn, endsOn } = range;
    if (!startsOn || !endsOn) return t.startEndMissing;
    if (endsOn < startsOn) return t.endBeforeStart;
    await api('POST', `/api/weekends/${weekendId}/dates/options`, { startsOn, endsOn });
    shell.closeDialog();
    shell.refresh();
    shell.toast(t.addOption.done);
  };
  return (
    <FormDialog
      title={t.addOption.title}
      onClose={shell.closeDialog}
      submitLabel={t.addOption.submit}
      failure={t.addOption.failure}
      onSubmit={save}
    >
      <DateRangeFields value={range} onChange={setRange} />
    </FormDialog>
  );
}

/** Date found outside the app: organizers enter the result (F2.4). */
function ExternalDates({ detail }: { detail: WeekendDetail }) {
  const shell = useShell();
  const t = useT().dates;
  const organizer = can(shell.actor, 'dates.manage', detail.role, false);
  const [range, setRange] = useState({
    startsOn: detail.startsOn ?? '',
    endsOn: detail.endsOn ?? '',
  });
  const [error, setError] = useState('');
  const started = hasStarted(detail.state);
  const save = async () => {
    const { startsOn, endsOn } = range;
    if (!startsOn || !endsOn) return setError(t.startEndMissing);
    if (endsOn < startsOn) return setError(t.endBeforeStart);
    try {
      await api('PUT', `/api/weekends/${detail.id}/dates`, { startsOn, endsOn });
      setError('');
      shell.refresh();
      shell.toast(t.external.done);
    } catch {
      setError(t.external.failure);
    }
  };
  const editable = organizer && !started;
  return (
    <div className="stack">
      <ExternalNote step={t.step} />
      <Card title={t.external.card}>
        <div className="ui-form">
          <DateRangeFields value={range} onChange={setRange} disabled={!editable} />
          <p className="ui-field__error hint" role="alert">
            {error}
          </p>
          {editable && (
            <div>
              <Button kind="primary" onClick={() => void save()}>
                {t.external.use}
              </Button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

/** Date step: poll of the proposals, all answers, fixing and cancelling (F3, F2.4). */
export function DatesTab({ detail, onFixed }: { detail: WeekendDetail; onFixed: () => void }) {
  const shell = useShell();
  const tt = useT();
  const t = tt.dates;
  // Answers of others arrive with the state of the weekend (docs/03-arch.md, Sync).
  const data = shell.modules?.dates;
  const weekendId = detail.id;
  const external = detail.settings.datesMode === 'external';

  if (external) return <ExternalDates detail={detail} />;
  if (!data) return null;
  const fixed = Boolean(detail.startsOn);
  const organizer = can(shell.actor, 'dates.manage', detail.role, false);
  const takesPart = detail.participants.some((p) => p.personId === shell.me.id);
  const answerOf = (option: DateOption, personId: string) =>
    option.answers.find((a) => a.personId === personId)?.answer;

  const waiting = (optionId: string) =>
    shell.pending.some((q) => q.type === 'dates.answer' && q.payload.optionId === optionId);
  const answer = (option: DateOption, value: PollAnswer) =>
    shell.save('dates.answer', { optionId: option.id, answer: value });
  const fix = (option: DateOption) =>
    shell.openDialog(
      <ConfirmDialog
        title={t.fix.title}
        text={t.fix.text(rangeOf(option), detail.settings.pollConfirms)}
        action={t.fix.action}
        onConfirm={async () => {
          await api('POST', `/api/weekends/${weekendId}/dates/fix`, { optionId: option.id });
          shell.closeDialog();
          shell.refresh();
          shell.toast(t.fix.done);
          onFixed();
        }}
      />,
    );
  // Not once a destination is entered or a shortlist is in the app: rounds and program depend on the
  // date then (F3.5).
  const cancellable = organizer && mayUnfixDate(detail.state, detail.settings);
  const unfix = (range: string) =>
    shell.openDialog(
      <ConfirmDialog
        title={t.unfix.title}
        text={t.unfix.text(range)}
        action={t.unfix.action}
        danger
        onConfirm={async () => {
          await api('DELETE', `/api/weekends/${weekendId}/dates/fix`);
          shell.closeDialog();
          shell.refresh();
          shell.toast(t.unfix.done);
        }}
      />,
    );
  const remove = (option: DateOption) =>
    shell.openDialog(
      <ConfirmDialog
        title={t.remove.title}
        text={t.remove.text(rangeOf(option))}
        action={tt.common.delete}
        danger
        onConfirm={async () => {
          await api('DELETE', `/api/weekends/${weekendId}/dates/options/${option.id}`);
          shell.closeDialog();
          shell.refresh();
        }}
      />,
    );

  const people = detail.participants;
  const table = (
    <div className="table">
      <table className="ui-table poll">
        <thead>
          <tr>
            <th>{t.person}</th>
            {data.options.map((o) => (
              <th key={o.id} title={rangeOf(o)}>
                {formatDate(o.startsOn, { year: false })}
                <br />
                {formatDate(o.endsOn, { year: false })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.personId}>
              <td>{p.name}</td>
              {data.options.map((o) => (
                <td key={o.id}>
                  <Mark
                    answer={answerOf(o, p.personId)}
                    pending={p.personId === shell.me.id && waiting(o.id)}
                  />
                </td>
              ))}
            </tr>
          ))}
          <tr className="is-sum">
            <td>{t.answers.yes}</td>
            {data.options.map((o) => (
              <td key={o.id}>{o.answers.filter((a) => a.answer === 'yes').length}</td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="stack">
      {fixed && (
        <div className="ui-banner">
          <Icon name="calendar-days" />
          <span className="ui-banner__text">
            <b>{rangeOf(detail as { startsOn: string; endsOn: string })}</b> {t.isFixed}
          </span>
          {cancellable && (
            <Button
              kind="sm"
              onClick={() => unfix(rangeOf(detail as { startsOn: string; endsOn: string }))}
            >
              {t.unfix.action}
            </Button>
          )}
        </div>
      )}
      {!fixed && data.unfixed && (
        <p className="quiet">{t.unfixedBy(data.unfixed.by, formatDate(data.unfixed.on))}</p>
      )}
      {data.options.length === 0 && !fixed && (
        <Card>
          <Empty
            icon="calendar-days"
            title={t.empty.title}
            text={organizer ? t.empty.organizer : t.empty.other}
          >
            {organizer && (
              <Button
                icon="plus"
                kind="primary"
                onClick={() => shell.openDialog(<AddOptionDialog weekendId={weekendId} />)}
              >
                {t.addOption.title}
              </Button>
            )}
          </Empty>
        </Card>
      )}
      {data.options.length > 0 && (
        <div className={`columns${fixed ? '' : ' columns--equal'}`}>
          {!fixed && takesPart && (
            <Card
              title={t.mine}
              right={
                data.options.some((o) => waiting(o.id)) && (
                  <span className="ui-note">{t.notSent}</span>
                )
              }
            >
              <div className="stack">
                {data.options.map((o) => (
                  <div key={o.id}>
                    <p style={{ marginBottom: 6 }}>
                      <b>{rangeOf(o)}</b>
                    </p>
                    <Choice
                      name={rangeOf(o)}
                      options={answersOf(tt)}
                      value={answerOf(o, shell.me.id) ?? ('' as PollAnswer)}
                      onChange={(value) => answer(o, value)}
                    />
                  </div>
                ))}
              </div>
            </Card>
          )}
          <div className="stack">
            <Card title={t.all}>{table}</Card>
            {organizer && !fixed && (
              <Card title={t.fixCard}>
                <div className="stack">
                  <p className="quiet">{t.fixHint}</p>
                  <ul className="list">
                    {data.options.map((o) => (
                      <li key={o.id}>
                        <span className="center">
                          <b>{rangeOf(o)}</b>
                        </span>
                        <Button onClick={() => fix(o)}>{t.fix.action}</Button>
                        <Button
                          icon="trash-2"
                          kind="icon ghost"
                          label={t.remove.label(rangeOf(o))}
                          onClick={() => remove(o)}
                        />
                      </li>
                    ))}
                  </ul>
                  <div>
                    <Button
                      icon="plus"
                      kind="ghost"
                      onClick={() => shell.openDialog(<AddOptionDialog weekendId={weekendId} />)}
                    >
                      {t.addOption.title}
                    </Button>
                  </div>
                </div>
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
