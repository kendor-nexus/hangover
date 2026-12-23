import { useEffect, useState } from 'react';
import { can, shareText, type WeekendDetail, type WeekendProposal } from '@hangover/shared';
import { api } from '../api.ts';
import { copy } from '../clipboard.ts';
import { useT } from '../i18n/index.tsx';
import { navigate } from '../router.ts';
import { Button, DateRangeFields, Dialog, FormDialog } from '../ui.tsx';
import { canShare, ConfirmDialog } from './dialogs.tsx';
import { useShell } from './shell.ts';
import { ordered, WeekendList } from './WeekendList.tsx';

/** Weekend switcher, from the title bar on the phone and the side bar on the desktop (F2.9). */
export function WeekendPickerDialog() {
  const t = useT();
  const shell = useShell();
  const { current, archive } = ordered(shell.weekends);
  return (
    <Dialog
      title={t.frame.weekends.pickTitle}
      onClose={shell.closeDialog}
      footer={
        <>
          <Button
            onClick={() => {
              shell.closeDialog();
              navigate('/weekends');
            }}
          >
            {t.frame.weekends.all}
          </Button>
          {can(shell.actor, 'weekend.create', null, false) && (
            <Button
              kind="primary"
              icon="plus"
              disabled={!shell.online}
              onClick={() => shell.openDialog(<NewWeekendDialog />)}
            >
              {t.frame.weekends.newWeekend}
            </Button>
          )}
        </>
      }
    >
      {shell.weekends.length ? (
        <WeekendList weekends={[...current, ...archive]} />
      ) : (
        <p className="quiet">{t.frame.weekends.none}</p>
      )}
    </Dialog>
  );
}

/** Ready text with link for the group chat (F9.1). */
export function ShareDialog() {
  const t = useT();
  const { detail, closeDialog, toast } = useShell();
  // Built on the device, so it follows the language of the UI (F12.4).
  const text = detail ? shareText(detail, detail.settings, location.origin) : '';
  const share = async () => {
    try {
      await navigator.share({ text });
      closeDialog();
      toast(t.frame.weekends.shared);
    } catch {
      // Cancelled in the share sheet of the device.
    }
  };
  return (
    <Dialog
      title={t.frame.weekends.shareTitle}
      onClose={closeDialog}
      footer={
        <>
          <Button
            icon="copy"
            kind={canShare() ? '' : 'primary'}
            onClick={() => {
              closeDialog();
              void copy(text, toast, t.frame.weekends.textCopied);
            }}
          >
            {t.frame.weekends.copy}
          </Button>
          {canShare() && (
            <Button icon="share-2" kind="primary" onClick={() => void share()}>
              {t.frame.weekends.share}
            </Button>
          )}
        </>
      }
    >
      <div className="code">{text}</div>
    </Dialog>
  );
}

/** Next year after the weekends so far, for the proposed title. */
function nextYear(
  weekends: readonly { startsOn: string | null; createdAt: string }[],
  today: string,
) {
  const years = weekends.map((w) => Number((w.startsOn ?? w.createdAt).slice(0, 4)));
  return Math.max(Number(today.slice(0, 4)), ...years) + 1;
}

/** New weekend with participants, organizers and flow of the last one (F2.7, F2.11). */
export function NewWeekendDialog() {
  const t = useT();
  const shell = useShell();
  const [proposal, setProposal] = useState<WeekendProposal | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [title, setTitle] = useState(() =>
    t.frame.weekends.defaultTitle(nextYear(shell.weekends, shell.today)),
  );
  const [range, setRange] = useState({ startsOn: '', endsOn: '' });
  useEffect(() => {
    void api<WeekendProposal>('GET', '/api/weekends/proposal').then((p) => {
      setProposal(p);
      setChosen(new Set(p.participants.map((m) => m.personId)));
    });
  }, []);

  const create = async () => {
    const { startsOn, endsOn } = range;
    if (!proposal) return;
    if (!title.trim()) return t.frame.weekends.titleMissing;
    if (!startsOn !== !endsOn) return t.frame.weekends.rangeTogether;
    if (startsOn && endsOn < startsOn) return t.frame.weekends.endBeforeStart;
    const roles = new Map(proposal.participants.map((m) => [m.personId, m.role]));
    const created = await api<WeekendDetail>('POST', '/api/weekends', {
      title,
      startsOn: startsOn || null,
      endsOn: endsOn || null,
      participants: [...chosen].map((personId) => ({
        personId,
        role: roles.get(personId) ?? 'participant',
      })),
      settings: proposal.settings,
    });
    shell.select(created.id);
    shell.refresh();
    shell.toast(t.frame.weekends.created);
  };
  const toggle = (id: string) =>
    setChosen((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <FormDialog
      title={t.frame.weekends.newWeekend}
      onClose={shell.closeDialog}
      submitLabel={t.frame.weekends.create}
      disabled={!proposal}
      failure={t.frame.weekends.createFailed}
      onSubmit={create}
    >
      <label className="ui-field">
        {t.frame.weekends.title}
        <input className="ui-input" value={title} onChange={(e) => setTitle(e.target.value)} />
        <span className="ui-field__hint">{t.frame.weekends.titleHint}</span>
      </label>
      <DateRangeFields
        value={range}
        onChange={setRange}
        labels={[t.frame.weekends.startIfKnown, t.frame.weekends.endIfKnown]}
      />
      <div>
        <span className="ui-field">
          {shell.weekends.length
            ? t.frame.weekends.participantsCopied
            : t.frame.weekends.participants}
        </span>
        {shell.persons.map((p) => (
          <label key={p.id} className="ui-check full">
            <input type="checkbox" checked={chosen.has(p.id)} onChange={() => toggle(p.id)} />
            {p.name}
          </label>
        ))}
      </div>
      <p className="ui-note">{t.frame.weekends.note}</p>
    </FormDialog>
  );
}

/** Closes a weekend in settlement (F2.6); the draft places it under Expenses, Settle. */
export function CloseWeekendDialog({ weekendId }: { weekendId: string }) {
  const t = useT();
  const shell = useShell();
  return (
    <ConfirmDialog
      title={t.frame.weekends.closeTitle}
      text={t.frame.weekends.closeText}
      action={t.frame.weekends.close}
      onConfirm={async () => {
        await api('POST', `/api/weekends/${weekendId}/close`);
        shell.closeDialog();
        shell.refresh();
        shell.toast(t.frame.weekends.closed);
      }}
    />
  );
}
