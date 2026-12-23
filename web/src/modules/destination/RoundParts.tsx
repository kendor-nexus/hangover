import { useState } from 'react';
import {
  can,
  MIN_BALLOTS,
  type Ballot,
  type Destination,
  type DestinationFinding,
  type Round,
  type WeekendDetail,
} from '@hangover/shared';
import { api, ApiError } from '../../api.ts';
import { ConfirmDialog } from '../../frame/dialogs.tsx';
import { ShareDialog } from '../../frame/WeekendDialogs.tsx';
import { personsOf, useShell } from '../../frame/shell.ts';
import { localDay, momentText } from '../../format.ts';
import { texts, useT } from '../../i18n/index.tsx';
import { Button, Card, Dialog, FormDialog, Icon, MissingRow } from '../../ui.tsx';
import { roundName } from './parts.tsx';

/** Parts of every running round: head, ballot and the control of the organizers. */

export type Update = (data: DestinationFinding) => void;
export type RoundProps = {
  detail: WeekendDetail;
  data: DestinationFinding;
  round: Round;
  byId: Map<string, Destination>;
  onUpdate: Update;
};

/** Head of a running round: deadline, rule and who is missing (F4.7, F4.16). */
export function RoundHead({
  round,
  text,
  hideOnPhone,
}: {
  round: Round;
  text: string;
  hideOnPhone?: boolean;
}) {
  const shell = useShell();
  const t = useT().destination;
  return (
    <section className="ui-card round-head">
      <div className="row">
        <b>{roundName(round.kind)}</b>
        <span className="ui-note right deadline">
          <Icon name="clock" size={14} />
          {t.round.until(momentText(round.deadline, { weekday: true }))}
        </span>
      </div>
      <p className={`quiet${hideOnPhone ? ' round-text--swipe' : ''}`}>{text}</p>
      <MissingRow persons={personsOf(shell, round.missing)} />
    </section>
  );
}

/** Deadline on a later day (F4.7). */
function ExtendDialog({
  detail,
  round,
  onUpdate,
}: Pick<RoundProps, 'detail' | 'round' | 'onUpdate'>) {
  const shell = useShell();
  const t = useT().destination;
  const next = new Date(new Date(round.deadline).getTime() + 86_400_000);
  const [day, setDay] = useState(localDay(next));
  const save = async () => {
    onUpdate(
      await api<DestinationFinding>('PATCH', `/api/weekends/${detail.id}/rounds/${round.id}`, {
        deadline: day,
      }),
    );
    shell.closeDialog();
    shell.toast(t.round.extended);
  };
  return (
    <FormDialog
      title={t.round.extendTitle}
      onClose={shell.closeDialog}
      submitLabel={t.round.extendSubmit}
      failure={t.round.extendFailure}
      onSubmit={save}
    >
      <p className="quiet">{t.round.extendHint}</p>
      <label className="ui-field">
        {t.round.extendField}
        <input
          className="ui-input"
          type="date"
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
      </label>
    </FormDialog>
  );
}

/** Remind, extend, end early: for organizers (F4.7, F4.20). */
export function RoundControl({
  detail,
  round,
  onUpdate,
}: Pick<RoundProps, 'detail' | 'round' | 'onUpdate'>) {
  const shell = useShell();
  const { common, destination: t } = useT();
  if (!can(shell.actor, 'round.manage', detail.role, false)) return null;
  const missing = round.missing.length;
  const ballots = round.voters.length - missing;
  return (
    <Card title={t.round.controlTitle}>
      <div className="row wrap">
        <Button icon="share-2" onClick={() => shell.openDialog(<ShareDialog />)}>
          {t.round.remind}
        </Button>
        <Button
          onClick={() =>
            shell.openDialog(<ExtendDialog detail={detail} round={round} onUpdate={onUpdate} />)
          }
        >
          {t.round.extendTitle}
        </Button>
        <Button
          onClick={() =>
            shell.openDialog(
              ballots < MIN_BALLOTS ? (
                <Dialog
                  title={t.round.endTitle}
                  onClose={shell.closeDialog}
                  footer={<Button onClick={shell.closeDialog}>{common.close}</Button>}
                >
                  <p>{t.round.endTooFew}</p>
                </Dialog>
              ) : (
                <ConfirmDialog
                  title={t.round.endTitle}
                  text={missing ? t.round.endMissing(missing) : t.round.endAllVoted}
                  action={t.round.endAction}
                  onConfirm={async () => {
                    onUpdate(
                      await api<DestinationFinding>(
                        'POST',
                        `/api/weekends/${detail.id}/rounds/${round.id}/end`,
                      ),
                    );
                    shell.closeDialog();
                    shell.toast(t.round.ended);
                  }}
                />
              ),
            )
          }
        >
          {t.round.end}
        </Button>
      </div>
    </Card>
  );
}

/** Saves the own ballot; the answer of the server replaces the local state. */
export function useBallot(detail: WeekendDetail, round: Round, onUpdate: Update) {
  const shell = useShell();
  return async (ballot: Ballot, done?: string) => {
    try {
      const data = await api<DestinationFinding>(
        'PUT',
        `/api/weekends/${detail.id}/rounds/${round.id}/ballot`,
        ballot,
      );
      onUpdate(data);
      if (done) shell.toast(done);
      return true;
    } catch (e) {
      shell.toast(
        e instanceof ApiError && e.status === 409
          ? texts().destination.round.over
          : texts().destination.round.notSaved,
      );
      shell.refresh();
      return false;
    }
  };
}

/** Banner for whoever has no vote in the round. */

export function NotVoting() {
  const t = useT().destination;
  return (
    <div className="ui-banner">
      <Icon name="info" />
      <span className="ui-banner__text">{t.round.notVoting}</span>
    </div>
  );
}
