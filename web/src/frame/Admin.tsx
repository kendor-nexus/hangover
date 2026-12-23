import { useEffect, useState } from 'react';
import { CategoriesCard } from '../modules/expenses/Categories.tsx';
import { RatesCard } from '../modules/expenses/Rates.tsx';
import {
  can,
  formatDate,
  type BackupInfo,
  type PersonListItem,
  type WeekendSettings,
} from '@hangover/shared';
import { api, ApiError } from '../api.ts';
import { Button, Card, Choice, CommitField, Empty, Icon, Initials, PageHead } from '../ui.tsx';
import { InviteDialog, PersonDialog } from './PersonDialogs.tsx';
import { KeysCard } from './Keys.tsx';
import { initialsFor, useShell } from './shell.ts';
import { useT } from '../i18n/index.tsx';

/** Title of the weekend, saved when leaving the field. */
function TitleField() {
  const t = useT();
  const shell = useShell();
  const detail = shell.detail!;
  const [title, setTitle] = useState(detail.title);
  const save = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || trimmed === detail.title) return setTitle(detail.title);
    setTitle(text);
    await api('PATCH', `/api/weekends/${detail.id}`, { title: trimmed });
    shell.refresh();
    shell.toast(t.frame.admin.saved);
  };
  return (
    <label className="ui-field">
      {t.frame.admin.title}
      <CommitField className="ui-input" value={title} onCommit={(text) => void save(text)} />
      <span className="ui-field__hint">{t.frame.admin.titleHint}</span>
    </label>
  );
}

/** Each step in the app or outside; shown at once, saved in the background (N8). */
function Flow() {
  const t = useT();
  const shell = useShell();
  const detail = shell.detail!;
  const [settings, setSettings] = useState(detail.settings);
  const change = async (patch: Partial<WeekendSettings>) => {
    const before = settings;
    setSettings({ ...settings, ...patch });
    try {
      await api('PATCH', `/api/weekends/${detail.id}`, { settings: patch });
      shell.refresh();
      shell.toast(t.frame.admin.saved);
    } catch {
      setSettings(before);
    }
  };
  const step = (key: 'datesMode' | 'responsesMode' | 'destinationMode', label: string) => (
    <div className="stack" style={{ gap: 6 }}>
      <span>{label}</span>
      <Choice
        name={label}
        options={[
          ['app', t.frame.admin.inApp],
          ['external', t.frame.admin.outside],
        ]}
        value={settings[key]}
        onChange={(value) => void change({ [key]: value })}
      />
    </div>
  );
  return (
    <div className="stack">
      {step('datesMode', t.frame.flow.dates)}
      {step('responsesMode', t.frame.flow.responses)}
      {step('destinationMode', t.frame.flow.destination)}
      <label className="ui-check">
        <input
          type="checkbox"
          checked={settings.pollConfirms}
          disabled={settings.datesMode === 'external'}
          onChange={(e) => void change({ pollConfirms: e.target.checked })}
        />
        {t.frame.admin.pollConfirms}
      </label>
    </div>
  );
}

/** Warning for the administrator when the last backup is older than two days or missing (N2b). */
function BackupNote() {
  const t = useT();
  const [state, setState] = useState<{ stale: BackupInfo | null } | 'missing' | 'unknown' | null>(
    null,
  );
  useEffect(() => {
    let gone = false;
    api<BackupInfo>('GET', '/api/backup').then(
      (info) => !gone && setState({ stale: info.stale ? info : null }),
      // An error of the server leaves the state open, which warns as well; without reception
      // nothing is known and nothing shows.
      (error: unknown) =>
        !gone &&
        setState(
          !(error instanceof ApiError) ? null : error.status === 404 ? 'missing' : 'unknown',
        ),
    );
    return () => {
      gone = true;
    };
  }, []);
  const text =
    state === 'missing'
      ? t.frame.admin.noBackup
      : state === 'unknown'
        ? t.frame.admin.unknownBackup
        : state?.stale
          ? t.frame.admin.staleBackup(formatDate(state.stale.day))
          : null;
  if (!text) return null;
  return (
    <div className="ui-banner" role="status" data-testid="backup-note">
      <Icon name="triangle-alert" />
      <span className="ui-banner__text">{text}</span>
    </div>
  );
}

/**
 * Manage: persons and invitation links for the administrator, participants and title of the
 * weekend for its organizers, flow of each step, keys for AI access (F1.4, F2.1, F2.4, F11.3) and
 * the warning about an old backup (N2b).
 */
export function Admin() {
  const t = useT();
  const shell = useShell();
  const { detail, actor } = shell;
  const admin = can(actor, 'person.manage', null, false);
  if (!can(actor, 'weekend.update', detail?.role ?? null, false)) {
    return (
      <Card>
        <Empty
          icon="lock"
          title={t.frame.admin.organizersOnly}
          text={t.frame.admin.organizersOnlyText}
        />
      </Card>
    );
  }
  const roleOf = (p: PersonListItem) => {
    const role = detail?.participants.find((m) => m.personId === p.id)?.role;
    const text = [
      p.isAdmin && t.frame.admin.administrator,
      role ? t.frame.role[role] : detail && t.frame.admin.notIn,
    ]
      .filter(Boolean)
      .join(', ');
    return admin ? [text, t.frame.admin.devices(p.devices ?? 0)].filter(Boolean).join(' · ') : text;
  };
  return (
    <>
      <PageHead
        title={t.frame.admin.pageTitle}
        lead={detail ? t.frame.admin.leadWeekend(detail.title) : t.frame.admin.leadPlain}
      />
      {can(actor, 'backup.read', null, false) && <BackupNote />}
      {/* Without connection everything here is only readable (F10.4). */}
      <fieldset className="offline-disabled" disabled={!shell.online}>
        <div className="columns columns--equal">
          <div className="stack">
            <Card
              title={admin ? t.frame.admin.peopleCard : t.frame.admin.participantsCard}
              right={
                admin && (
                  <Button kind="sm" icon="plus" onClick={() => shell.openDialog(<PersonDialog />)}>
                    {t.frame.admin.person}
                  </Button>
                )
              }
            >
              <ul className="list">
                {shell.persons.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="button-row"
                      onClick={() => shell.openDialog(<PersonDialog person={p} />)}
                    >
                      <Initials name={p.name} initials={initialsFor(shell, p.name)} />
                      <span className="center">
                        <b>{p.name}</b>
                        <span className="ui-note truncate">{roleOf(p)}</span>
                      </span>
                    </button>
                    {admin && (
                      <Button
                        icon="link"
                        kind="icon ghost"
                        label={t.frame.admin.inviteLinkOf(p.name)}
                        onClick={() =>
                          shell.openDialog(
                            <InviteDialog
                              personId={p.id}
                              name={p.name}
                              invited={p.invited ?? false}
                            />,
                          )
                        }
                      />
                    )}
                  </li>
                ))}
              </ul>
            </Card>
            {detail && (
              <Card title={t.frame.admin.weekendCard}>
                <TitleField key={detail.id} />
              </Card>
            )}
            {detail && <RatesCard />}
          </div>
          <div className="stack">
            {detail && (
              <Card title={t.frame.admin.flowCard}>
                <Flow key={detail.id} />
              </Card>
            )}
            {can(actor, 'category.manage', null, false) && <CategoriesCard />}
            {can(actor, 'key.manage', null, false) && <KeysCard />}
          </div>
        </div>
      </fieldset>
    </>
  );
}
