import { useState } from 'react';
import { texts, useT } from '../i18n/index.tsx';
import { reloadApp, useStaleBuild, useUnreachablePart } from '../sync/release.ts';
import { Button, Icon } from '../ui.tsx';
import { useShell } from './shell.ts';

/** Reloads the page with the new build once its service worker took over (N11). */
export function ReloadButton() {
  const t = useT();
  const shell = useShell();
  const [busy, setBusy] = useState(false);
  const reload = async () => {
    setBusy(true);
    if ((await reloadApp()) === 'offline') {
      setBusy(false);
      shell.toast(texts().frame.release.reloadOffline);
    }
  };
  return (
    <Button kind="sm" disabled={busy} onClick={() => void reload()}>
      {t.frame.release.reload}
    </Button>
  );
}

/**
 * Note above the page once a part of the old build could not be loaded after a release, or while
 * a part could not be loaded for lack of reception, where a reload would not help (N11).
 */
export function ReleaseNote() {
  const t = useT();
  const stale = useStaleBuild();
  const unreachable = useUnreachablePart();
  if (!stale && unreachable) {
    return (
      <div className="ui-banner" role="status">
        <Icon name="wifi-off" />
        <span className="ui-banner__text">{t.frame.release.needsReception}</span>
      </div>
    );
  }
  if (!stale) return null;
  return (
    <div className="ui-banner" role="status">
      <Icon name="refresh-cw" />
      <span className="ui-banner__text">{t.frame.release.newVersion}</span>
      <ReloadButton />
    </div>
  );
}
