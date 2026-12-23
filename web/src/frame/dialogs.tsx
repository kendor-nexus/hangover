import { useEffect, useState } from 'react';
import { api, SIGNED_OUT_HERE } from '../api.ts';
import { useT } from '../i18n/index.tsx';
import { openEntries, useSync } from '../sync/sync.ts';
import { Dialog, FormDialog } from '../ui.tsx';
import { useShell } from './shell.ts';

/** The device has a share sheet. */
export const canShare = () => typeof navigator.share === 'function';

/** Question with «Cancel» and one action. */
export function ConfirmDialog({
  title,
  text,
  action,
  danger,
  disabled,
  failure,
  onConfirm,
}: {
  title: string;
  text: string;
  action: string;
  danger?: boolean;
  /** The action cannot run now; the text says why. */
  disabled?: boolean;
  /** Message when the action fails, instead of the general one. */
  failure?: string;
  onConfirm: () => Promise<void>;
}) {
  const { closeDialog } = useShell();
  return (
    <FormDialog
      title={title}
      onClose={closeDialog}
      submitLabel={action}
      danger={danger}
      disabled={disabled}
      failure={failure}
      plain
      onSubmit={onConfirm}
    >
      <p>{text}</p>
    </FormDialog>
  );
}

/** How to put the app on the home screen, per platform as in the UI draft (N7). */
export function InstallDialog() {
  const t = useT();
  const { closeDialog } = useShell();
  const ways = t.frame.dialogs.install;
  return (
    <Dialog title={t.frame.dialogs.installTitle} onClose={closeDialog}>
      <div className="stack">
        {ways.map(([where, how]) => (
          <div key={where}>
            <b>{where}</b>
            <p className="quiet">{how}</p>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

/** Login code for the app on the home screen, shown by a signed-in device (F1.5). */
export function LoginCodeDialog() {
  const t = useT();
  const { closeDialog } = useShell();
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    void api<{ code: string }>('POST', '/api/auth/code').then((c) => setCode(c.code));
  }, []);
  return (
    <Dialog title={t.frame.dialogs.codeTitle} onClose={closeDialog}>
      <div className="stack">
        <p className="quiet">{t.frame.dialogs.codeText}</p>
        <div className="login-code" aria-label={t.frame.dialogs.codeTitle}>
          {code ?? '····-····'}
        </div>
      </div>
    </Dialog>
  );
}

export function SignOutDialog() {
  const t = useT();
  const sync = useSync();
  const open = openEntries(sync).length;
  const refused = sync.refused.length;
  const offline = !sync.online;
  // Signing out deletes the local state, the queue and the refused entries with it (F10.3, F10.8).
  const lost = `${open ? t.frame.dialogs.lost(open) : ''}${refused ? t.frame.dialogs.refusedLost(refused) : ''}`;
  return (
    <ConfirmDialog
      title={t.frame.dialogs.signOutTitle}
      text={`${t.frame.dialogs.signOutText}${lost}${offline ? t.frame.dialogs.needsConnectionNote : ''}`}
      action={t.frame.dialogs.signOut}
      disabled={offline}
      failure={t.frame.dialogs.signOutNeedsConnection}
      onConfirm={async () => {
        await api('POST', '/api/auth/logout');
        sessionStorage.clear();
        window.dispatchEvent(new Event(SIGNED_OUT_HERE));
      }}
    />
  );
}
