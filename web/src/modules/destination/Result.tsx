import { useState } from 'react';
import {
  can,
  finalStanding,
  hasStarted,
  type Destination,
  type DestinationFinding,
  type WeekendDetail,
} from '@hangover/shared';
import { api, ApiError } from '../../api.ts';
import { useShell } from '../../frame/shell.ts';
import { useT } from '../../i18n/index.tsx';
import { Button, Card, Empty, ExternalNote, FormDialog, Icon } from '../../ui.tsx';
import { Facts, listText, Picture, refusedText, roundName } from './parts.tsx';

type Update = (data: DestinationFinding) => void;
type Props = {
  detail: WeekendDetail;
  data: DestinationFinding;
  byId: Map<string, Destination>;
  onUpdate: Update;
};

/** Not bookable: the next placed moves up, a tie goes to a runoff (F4.19). */
function SwitchDialog({ detail, data, byId, onUpdate }: Props) {
  const shell = useShell();
  const t = useT().destination;
  const [reason, setReason] = useState('');
  const current = byId.get(data.decision?.destinationId ?? '')?.city ?? '';
  const next = data.nextUp.map((id) => byId.get(id)?.city ?? '');
  const save = async () => {
    if (!reason.trim()) return t.switch.reasonNeeded;
    onUpdate(
      await api<DestinationFinding>(
        'POST',
        `/api/weekends/${detail.id}/destination-finding/switch`,
        {
          reason,
        },
      ),
    );
    shell.closeDialog();
    shell.toast(
      next.length === 1
        ? t.switch.switched
        : next.length
          ? t.switch.runoffStarted
          : t.switch.dropped,
    );
  };
  return (
    <FormDialog
      title={
        next.length === 1
          ? t.switch.toTitle(next[0]!)
          : next.length
            ? t.switch.title
            : t.switch.noneTitle(current)
      }
      onClose={shell.closeDialog}
      submitLabel={next.length ? t.switch.submit : t.switch.drop}
      failure={t.switch.failure}
      onSubmit={save}
    >
      <p>
        {!next.length
          ? t.switch.bodyNone(current)
          : next.length === 1
            ? t.switch.bodyOne(current, next[0]!)
            : t.switch.bodyTie(current, listText(next))}
      </p>
      <label className="ui-field">
        {t.switch.reason}
        <input
          className="ui-input"
          value={reason}
          placeholder={t.switch.reasonPlaceholder}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
    </FormDialog>
  );
}

/** Winner, result of the final, lots and moving up (F4.6, F4.8, F4.19, F4.21). */
export function Result(props: Props) {
  const { detail, data, byId } = props;
  const shell = useShell();
  const t = useT().destination;
  const decision = data.decision!;
  const winner = decision.destinationId ? byId.get(decision.destinationId) : undefined;
  // A canceled final has no result to show (F4.22).
  const final = [...data.rounds]
    .reverse()
    .find((r) => r.kind === 'final' && r.endedAt && r.endedBy !== 'canceled');
  const manager = can(shell.actor, 'round.manage', detail.role, false);
  const moved = data.shortlist.filter((d) => d.unavailableReason);
  const lots = data.rounds.filter((r) => r.entries.some((e) => e.lot));
  // Only the runoffs of the last final count, not those of an earlier pass (F4.21).
  const runoffs = data.rounds
    .slice(final ? data.rounds.indexOf(final) + 1 : data.rounds.length)
    .filter((r) => r.kind === 'runoff' && r.endedAt && r.endedBy !== 'canceled');
  const city = (id: string) => byId.get(id)?.city ?? '';
  const label = t.result.how[decision.how];

  // Order of the final; among equal points the chosen destination first, then the runoff.
  const runoffVotes = new Map(
    runoffs.flatMap((r) => r.entries.map((e) => [e.destinationId, e.votes ?? 0] as const)),
  );
  const standing = finalStanding(
    (final?.entries ?? []).map((e) => ({
      id: e.destinationId,
      points: e.points ?? 0,
      vetoes: e.vetoes ?? 0,
    })),
  );
  const rank = new Map([
    ...standing.groups.flatMap((group, i) => group.map((id) => [id, i] as const)),
    ...standing.eliminated.map((id) => [id, standing.groups.length] as const),
  ]);
  const rows = (final?.entries ?? []).toSorted(
    (a, b) =>
      (rank.get(a.destinationId) ?? 0) - (rank.get(b.destinationId) ?? 0) ||
      Number(b.destinationId === decision.destinationId) -
        Number(a.destinationId === decision.destinationId) ||
      (runoffVotes.get(b.destinationId) ?? 0) - (runoffVotes.get(a.destinationId) ?? 0),
  );
  // B4: the vetoes decided for the chosen destination when, among the bookable remaining ones,
  // it stands alone in its group and a later group has the same points (thus more vetoes).
  const bookable = (id: string) =>
    id === decision.destinationId || !byId.get(id)?.unavailableReason;
  const groups = standing.groups
    .map((group) => group.filter(bookable))
    .filter((group) => group.length);
  const at = groups.findIndex((group) => group.includes(decision.destinationId ?? ''));
  const pointsOf = (id: string) => final?.entries.find((e) => e.destinationId === id)?.points;
  const vetoesDecided =
    standing.vetoesCount &&
    runoffs.length === 0 &&
    (decision.how === 'round' || decision.how === 'switch') &&
    at >= 0 &&
    groups[at]!.length === 1 &&
    groups
      .slice(at + 1)
      .some((group) => group.some((id) => pointsOf(id) === pointsOf(decision.destinationId!)));
  return (
    <div className="columns columns--equal">
      {winner ? (
        <article className="ui-card winner-card">
          <Picture
            weekendId={detail.id}
            destination={winner}
            className="destination-picture--winner"
          >
            <div className="destination-picture__name">
              <span className="winner">
                <Icon name="trophy" />
                {label}
              </span>
              <b>{winner.city}</b>
              {winner.country}
            </div>
          </Picture>
          <div className="winner-card__text stack">
            <p>{winner.summary}</p>
            <Facts destination={winner} full />
            {moved.map((d) => (
              <p key={d.id} className="ui-note">
                {t.result.switchReason(d.city, d.unavailableReason ?? '')}
              </p>
            ))}
          </div>
        </article>
      ) : (
        <Card title={t.external.title}>
          <Empty icon="map-pin" title={decision.text} text={t.result.enteredBy} />
        </Card>
      )}
      <Card title={final ? t.result.ofFinal : t.result.ofPreliminary}>
        {final ? (
          <table className="ui-table">
            <thead>
              <tr>
                <th>{t.result.destination}</th>
                <th className="num">{t.result.vetoes}</th>
                <th className="num">{t.result.points}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => {
                const d = byId.get(e.destinationId);
                const out = e.vetoedOut
                  ? t.result.eliminated
                  : d?.unavailableReason
                    ? t.result.notBookable
                    : '';
                return (
                  <tr
                    key={e.destinationId}
                    className={e.destinationId === decision.destinationId ? 'is-selected' : ''}
                  >
                    <td>
                      {out ? (
                        <>
                          <span className="quiet">{d?.city}</span>{' '}
                          <span className="ui-badge">{out}</span>
                        </>
                      ) : (
                        d?.city
                      )}
                    </td>
                    <td className="num">{e.vetoes}</td>
                    <td className="num">{e.points}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p>{decision.how === 'single' ? t.result.single(winner?.city ?? '') : t.result.noYes}</p>
        )}
        <div className="stack result-foot">
          {runoffs.map((r) => (
            <p key={r.id} className="ui-note">
              {t.result.runoff(
                r.entries
                  .map((e) => t.result.runoffVotes(city(e.destinationId), e.votes ?? 0))
                  .join(', '),
              )}
            </p>
          ))}
          {vetoesDecided && <p className="ui-note">{t.result.vetoesDecided}</p>}
          {lots.map((r) => (
            <p key={r.id} className="ui-note">
              {t.result.lot(
                roundName(r.kind),
                listText(r.entries.filter((e) => e.lot).map((e) => city(e.destinationId))),
                listText(r.entries.filter((e) => e.drawn).map((e) => city(e.destinationId))),
              )}
            </p>
          ))}
          <p className="ui-note">{t.result.totalsOnly}</p>
          {manager && decision.destinationId && decision.how !== 'organizer' && (
            <div>
              <Button onClick={() => shell.openDialog(<SwitchDialog {...props} />)}>
                {data.nextUp.length ? t.result.switchNext : t.result.switchDrop}
              </Button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

/**
 * No destination had a yes, or the last round was canceled for lack of voters: a new preliminary
 * round or a destination entered (F4.21, F4.22).
 */
export function NoYes({ detail, data, onUpdate }: Props) {
  const shell = useShell();
  const t = useT().destination;
  const manager = can(shell.actor, 'round.manage', detail.role, false);
  const [chosen, setChosen] = useState('');
  const [text, setText] = useState('');
  const [failed, setFailed] = useState('');
  const base = `/api/weekends/${detail.id}`;
  const given = data.shortlist.filter((d) => d.unavailableReason);
  const canceled = data.rounds.at(-1)?.endedBy === 'canceled';
  const restart = async () => {
    try {
      onUpdate(await api<DestinationFinding>('POST', `${base}/rounds`));
      shell.toast(t.noYes.started);
    } catch (e) {
      setFailed(refusedText(e, t.shortlist.startFailed));
    }
  };
  const enter = async () => {
    if (!chosen && !text.trim()) return setFailed(t.noYes.pick);
    try {
      onUpdate(
        await api<DestinationFinding>(
          'PUT',
          `${base}/destination-finding/destination`,
          chosen ? { destinationId: chosen } : { text: text.trim() },
        ),
      );
      shell.toast(t.noYes.taken);
    } catch {
      setFailed(t.noYes.takeFailed);
    }
  };
  return (
    <div className="stack">
      <Card>
        <Empty
          icon="map-pin"
          title={
            canceled ? t.noYes.titleCanceled : given.length ? t.noYes.titleGiven : t.noYes.titleNone
          }
          text={`${
            canceled ? t.noYes.textCanceled : given.length ? t.noYes.textGiven : t.noYes.textNone
          } ${manager ? t.noYes.manager : t.noYes.others}`}
        />
        {given.map((d) => (
          <p key={d.id} className="ui-note">
            {t.noYes.unbookable(d.city, d.unavailableReason ?? '')}
          </p>
        ))}
      </Card>
      {manager && (
        <Card title={t.noYes.next}>
          <div className="ui-form">
            <div className="ui-form__row">
              <label className="ui-field">
                {t.noYes.fromShortlist}
                <select
                  className="ui-input"
                  value={chosen}
                  onChange={(e) => setChosen(e.target.value)}
                >
                  <option value="">{t.noYes.other}</option>
                  {data.shortlist
                    .filter((d) => !d.unavailableReason)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.city}
                      </option>
                    ))}
                </select>
              </label>
              <label className="ui-field">
                {t.noYes.otherField}
                <input
                  className="ui-input"
                  value={text}
                  disabled={Boolean(chosen)}
                  onChange={(e) => setText(e.target.value)}
                />
              </label>
            </div>
            <p className="ui-field__error hint" role="alert">
              {failed}
            </p>
            <div className="row">
              <Button onClick={() => void restart()}>{t.noYes.restart}</Button>
              <span className="right">
                <Button kind="primary" onClick={() => void enter()}>
                  {t.noYes.take}
                </Button>
              </span>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

/** Destination found outside the app: organizers enter the result (F2.4). */
export function ExternalDestination({ detail }: { detail: WeekendDetail }) {
  const shell = useShell();
  const t = useT().destination;
  const manager = can(shell.actor, 'round.manage', detail.role, false);
  const [text, setText] = useState(detail.destination ?? '');
  const [failed, setFailed] = useState('');
  const started = hasStarted(detail.state);
  const save = async () => {
    if (!text.trim()) return setFailed(t.external.enter);
    try {
      await api('PUT', `/api/weekends/${detail.id}/destination-finding/destination`, {
        text: text.trim(),
      });
      setFailed('');
      shell.refresh();
      shell.toast(t.noYes.taken);
    } catch (e) {
      setFailed(e instanceof ApiError && e.status === 409 ? t.external.running : t.external.failed);
    }
  };
  const editable = manager && !started;
  return (
    <div className="stack">
      <ExternalNote step={t.external.step} />
      <Card title={t.external.title}>
        <div className="ui-form">
          <label className="ui-field">
            {t.external.field}
            <input
              className="ui-input"
              value={text}
              disabled={!editable}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <p className="ui-field__error hint" role="alert">
            {failed}
          </p>
          {editable && (
            <div>
              <Button kind="primary" onClick={() => void save()}>
                {t.noYes.take}
              </Button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
