import { useCallback, useEffect, useState } from 'react';
import type { ApiKey, KeyAccess } from '@hangover/shared';
import { api } from '../api.ts';
import { copy } from '../clipboard.ts';
import { momentText } from '../format.ts';
import { texts, useT } from '../i18n/index.tsx';
import { Button, Card, Dialog, FormDialog, Icon } from '../ui.tsx';
import { ConfirmDialog } from './dialogs.tsx';
import { useShell } from './shell.ts';

/** Day and time of the last use as the draft shows it: 13.12.2026 20:15. */
const used = (at: string | null): string => (at ? momentText(at) : texts().frame.keys.never);

/** The secret of a new key, shown this once (F11.3); the app keeps only its checksum. */
function KeyCreatedDialog({ secret }: { secret: string }) {
  const t = useT();
  const shell = useShell();
  return (
    <Dialog
      title={t.frame.keys.createdTitle}
      onClose={shell.closeDialog}
      footer={
        <Button
          icon="copy"
          kind="primary"
          onClick={() => void copy(secret, shell.toast, t.frame.keys.copied)}
        >
          {t.frame.keys.copy}
        </Button>
      }
    >
      <div className="stack">
        <div className="code">{secret}</div>
        <p className="quiet">{t.frame.keys.createdHint}</p>
      </div>
    </Dialog>
  );
}

/** New key with name and rights; it acts on behalf of the administrator creating it (F11.3). */
function KeyDialog({ onCreated }: { onCreated: () => void }) {
  const t = useT();
  const shell = useShell();
  const [name, setName] = useState(t.frame.keys.defaultName);
  const [access, setAccess] = useState<KeyAccess>('read');
  const create = async () => {
    const created = await api<{ secret: string }>('POST', '/api/keys', {
      name: name.trim() || t.frame.keys.noName,
      access,
    });
    onCreated();
    shell.openDialog(<KeyCreatedDialog secret={created.secret} />);
  };
  return (
    <FormDialog
      title={t.frame.keys.dialogTitle}
      onClose={shell.closeDialog}
      submitLabel={t.frame.keys.create}
      failure={t.frame.keys.createFailed}
      onSubmit={create}
    >
      <label className="ui-field">
        {t.frame.keys.name}
        <input
          className="ui-input"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="ui-field">
        {t.frame.keys.rights}
        <select
          className="ui-input"
          value={access}
          onChange={(e) => setAccess(e.target.value as KeyAccess)}
        >
          <option value="read">{t.frame.keys.access.read}</option>
          <option value="write">{t.frame.keys.access.write}</option>
        </select>
      </label>
      <p className="ui-note">{t.frame.keys.once}</p>
    </FormDialog>
  );
}

/**
 * Manage, «AI access»: keys for API and MCP, only for the administrator and only with
 * reception, because keys are no part of the local state (F11.3, F11.4).
 */
export function KeysCard() {
  const t = useT();
  const shell = useShell();
  const { online, me } = shell;
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    void api<{ keys: ApiKey[] }>('GET', '/api/keys').then(
      (data) => setKeys(data.keys),
      () => setFailed(true),
    );
  }, []);
  useEffect(() => {
    if (online) load();
  }, [online, load]);
  const remove = (key: ApiKey) =>
    shell.openDialog(
      <ConfirmDialog
        title={t.frame.keys.deleteTitle}
        text={t.frame.keys.deleteText(key.name)}
        action={t.common.delete}
        danger
        onConfirm={async () => {
          await api('DELETE', `/api/keys/${key.id}`);
          shell.closeDialog();
          load();
          shell.toast(t.frame.keys.deleted);
        }}
      />,
    );
  // The card appears with its list, so the addresses below it do not move when it loads (N8).
  if (keys === null && online && !failed) return null;
  const host = window.location.host;
  return (
    <Card
      title={t.frame.keys.card}
      right={
        <Button
          kind="sm"
          icon="plus"
          disabled={!online}
          onClick={() => shell.openDialog(<KeyDialog onCreated={load} />)}
        >
          {t.frame.keys.add}
        </Button>
      }
    >
      <div className="stack">
        <p className="quiet">{t.frame.keys.intro(me.name)}</p>
        {keys === null ? (
          <p className="ui-note">
            {online ? t.frame.keys.loadFailed : t.frame.keys.needsConnection}
          </p>
        ) : keys.length === 0 ? (
          <p className="ui-note">{t.frame.keys.none}</p>
        ) : (
          <ul className="list">
            {keys.map((key) => (
              <li key={key.id}>
                <Icon name="sparkles" size={18} />
                <span className="center">
                  <b>{key.name}</b>
                  <span className="ui-note">
                    {[
                      t.frame.keys.access[key.access],
                      key.personId === me.id ? null : key.personName,
                      t.frame.keys.used(used(key.lastUsedAt)),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <Button
                  icon="trash-2"
                  kind="icon ghost"
                  label={t.frame.keys.deleteLabel(key.name)}
                  disabled={!online}
                  onClick={() => remove(key)}
                />
              </li>
            ))}
          </ul>
        )}
        <dl className="profile">
          <dt>{t.frame.keys.mcpServer}</dt>
          <dd className="ui-mono">{host}/mcp</dd>
          <dt>API</dt>
          <dd className="ui-mono">{host}/api</dd>
        </dl>
      </div>
    </Card>
  );
}
