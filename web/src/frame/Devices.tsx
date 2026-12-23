import { useCallback, useEffect, useState } from 'react';
import { formatDate, UNKNOWN_DEVICE, type DeviceSession } from '@hangover/shared';
import { api, ApiError } from '../api.ts';
import { localDay } from '../format.ts';
import { LEGACY_UNKNOWN_DEVICE } from '../i18n/frame.de.ts';
import { texts, useT } from '../i18n/index.tsx';
import { Button, Card, Icon, PageHead } from '../ui.tsx';
import { ConfirmDialog } from './dialogs.tsx';
import { useShell } from './shell.ts';

const dayText = (d: Date) => formatDate(localDay(d));
const since = (session: DeviceSession) => dayText(new Date(session.createdAt));

/** Day of the last use, exact to a day because the server writes it daily (F1.2, F1.6); this device is in use today. */
function lastUse(at: string, today: string): string {
  const d = new Date(at);
  const day = localDay(d);
  if (day === today) return texts().frame.devices.today;
  const yesterday = new Date(`${today}T12:00:00`);
  yesterday.setDate(yesterday.getDate() - 1);
  return day === localDay(yesterday) ? texts().frame.devices.yesterday : dayText(d);
}

/**
 * Name of a device for display; a session without a known device has the empty name
 * `UNKNOWN_DEVICE`, an older backup may still hold the German name of migration 0081 (N4).
 */
const nameOf = (session: DeviceSession) =>
  session.deviceName === UNKNOWN_DEVICE || session.deviceName === LEGACY_UNKNOWN_DEVICE
    ? texts().frame.unknownDevice
    : session.deviceName;

/**
 * «Signed-in devices»: the devices of the person with name and use; another one signs out
 * after a confirmation (F1.6). Only with reception, like the keys: sessions are no part of the
 * local state.
 */
export function Devices() {
  const t = useT();
  const shell = useShell();
  const { online } = shell;
  const [sessions, setSessions] = useState<DeviceSession[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    void api<{ sessions: DeviceSession[] }>('GET', '/api/auth/sessions').then(
      (data) => setSessions(data.sessions),
      () => setFailed(true),
    );
  }, []);
  useEffect(() => {
    if (online) load();
  }, [online, load]);
  const signOut = (session: DeviceSession) =>
    shell.openDialog(
      <ConfirmDialog
        title={t.frame.devices.signOutTitle}
        text={t.frame.devices.signOutText(nameOf(session), since(session))}
        action={t.frame.devices.signOut}
        danger
        failure={t.frame.devices.signOutFailed}
        onConfirm={async () => {
          try {
            await api('DELETE', `/api/auth/sessions/${session.id}`);
          } catch (error) {
            // Already signed out elsewhere: the list only catches up.
            if (!(error instanceof ApiError && error.status === 404)) throw error;
          }
          shell.closeDialog();
          load();
          shell.toast(t.frame.devices.signedOut);
        }}
      />,
    );
  return (
    <>
      <PageHead title={t.frame.devices.title} lead={t.frame.devices.lead} />
      {/* The card appears with its list, so nothing moves when it loads (N8). */}
      {(sessions !== null || !online || failed) && (
        <Card>
          {sessions === null ? (
            online ? (
              <div className="stack">
                <p className="ui-note">{t.frame.devices.loadFailed}</p>
                <div>
                  <Button
                    kind="sm"
                    icon="refresh-cw"
                    onClick={() => {
                      setFailed(false);
                      load();
                    }}
                  >
                    {t.frame.devices.retry}
                  </Button>
                </div>
              </div>
            ) : (
              <p className="ui-note">{t.frame.devices.needsConnection}</p>
            )
          ) : (
            <ul className="list" aria-label={t.frame.devices.title}>
              {sessions.map((session) => (
                <li key={session.id}>
                  <Icon name="monitor-smartphone" size={18} />
                  <span className="center">
                    <b>{nameOf(session)}</b>
                    <span className="ui-note">
                      {t.frame.devices.since(
                        since(session),
                        session.current
                          ? t.frame.devices.today
                          : lastUse(session.lastUsedAt, shell.today),
                      )}
                    </span>
                  </span>
                  {session.current ? (
                    <span className="ui-badge">{t.frame.devices.thisDevice}</span>
                  ) : (
                    <Button
                      kind="sm"
                      disabled={!online}
                      label={t.frame.devices.signOutLabel(nameOf(session), since(session))}
                      onClick={() => signOut(session)}
                    >
                      {t.frame.devices.signOut}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      <p className="ui-note">{t.frame.devices.note}</p>
    </>
  );
}
