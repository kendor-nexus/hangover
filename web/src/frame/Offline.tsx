import { AppMark } from '../AppMark.tsx';
import { useT } from '../i18n/index.tsx';
import { openEntries, retryQueue, useSync } from '../sync/sync.ts';
import { Button, Icon } from '../ui.tsx';

/**
 * App mark with the number of open entries (docs/03-arch.md, Sync, iPhone). The number lies
 * on the mark, so its coming and going moves nothing (N8).
 */
export function PendingMark({ open }: { open: number }) {
  const t = useT();
  const label = t.frame.offline.pending(open);
  return (
    <span className="badge-count">
      <AppMark />
      {open > 0 && (
        <span className="badge-count__number" role="img" aria-label={label} title={label}>
          {open}
        </span>
      )}
    </span>
  );
}

/** Note without connection, fixed at the bottom like in the UI draft (.netz), so it moves nothing. */
export function Offline() {
  const t = useT();
  return (
    <div className="offline-bar ui-banner ui-banner--neutral" aria-live="polite">
      <Icon name="wifi-off" />
      <span className="ui-banner__text">{t.frame.offline.banner}</span>
    </div>
  );
}

/** Note above the page while the server fails on the open entries, which stay on the device (F10.3). */
export function StalledNote() {
  const t = useT();
  const sync = useSync();
  const open = openEntries(sync).length;
  if (!sync.stalled || !open) return null;
  return (
    <div className="ui-banner">
      <Icon name="triangle-alert" />
      <span className="ui-banner__text">{t.frame.offline.stalled(open)}</span>
      <Button kind="sm" onClick={retryQueue}>
        {t.frame.offline.retry}
      </Button>
    </div>
  );
}
