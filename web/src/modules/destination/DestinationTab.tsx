import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { can, type DestinationFinding, type WeekendDetail } from '@hangover/shared';
import { api, ApiError } from '../../api.ts';
import { useT } from '../../i18n/index.tsx';
import { useShell } from '../../frame/shell.ts';
import { Button, Card, Empty } from '../../ui.tsx';
import { AllDestinations } from './AllDestinations.tsx';
import { destinationIndex } from './parts.tsx';
import { ExternalDestination, NoYes, Result } from './Result.tsx';
import { Preview, ShortlistInput, ShortlistPending, ShortlistView } from './Shortlist.tsx';
import { Vote } from './Vote.tsx';

/**
 * Interval of the comparison with the server while pictures are still searched. Otherwise every
 * change raises the version of the weekend, and the view loads anew with it (docs/04-impl.md).
 */
const PICTURES_MS = 2_000;
/**
 * Interval of a new attempt after a load that failed while the device still counted as online,
 * such as when the connection drops before the device notices (F10.11). It doubles with every
 * failure up to `RETRY_MAX_MS`, so a server that is down is not hammered, and starts again after
 * a success or when `online` changes. The cap is short because the device may keep counting as
 * online (`navigator.onLine` stays true) while the connection comes back: the next attempt, not
 * the event `online`, then notices it.
 */
const RETRY_MS = 2_000;
const RETRY_MAX_MS = 8_000;

/**
 * Why the last load failed: no answer or a failing server (the hint about reception, a new
 * attempt follows), or a refusal such as 403 or 404 (its own text, a new attempt would not change it).
 * The statuses 408 and 429 only ask to wait and count as a failing server, as sync.ts retries them.
 */
type LoadFailure = 'reception' | 'refused';

const isRefusal = (error: unknown): boolean =>
  error instanceof ApiError && error.status < 500 && error.status !== 408 && error.status !== 429;

/**
 * Destination in Planning: shortlist, rounds and result (F4, docs/02-spec-ui.html, Planning, Destination). Without
 * connection every input is unavailable (F10.4): a fieldset disables its controls. Browsing what is
 * already loaded is no input, so all destinations stay outside of it; only the pencil is disabled.
 */
export function DestinationTab({ detail }: { detail: WeekendDetail }) {
  return <DestinationView detail={detail} />;
}

function DestinationView({ detail }: { detail: WeekendDetail }) {
  const t = useT().destination;
  const shell = useShell();
  const { refresh, online } = shell;
  /** Inputs of the finding: without connection unavailable (F10.4). */
  const guarded = (view: ReactNode) => (
    <fieldset className="offline-disabled" disabled={!online}>
      {view}
    </fieldset>
  );
  const external = detail.settings.destinationMode === 'external';
  const [data, setData] = useState<DestinationFinding | null>(null);
  // The last load failed; for `reception` a new attempt follows, and when the device notices,
  // `online` loads again.
  const [failure, setFailure] = useState<LoadFailure | null>(null);
  const retryDelay = useRef(RETRY_MS);
  const [attempt, setAttempt] = useState(0);
  const [replacing, setReplacing] = useState(false);
  // The stage in which all destinations were opened; a new stage starts with its own view.
  const [browsingIn, setBrowsingIn] = useState<string | null>(null);
  const scrolled = useRef(0);
  const browsing = browsingIn !== null && browsingIn === data?.stage;
  const last = useRef<DestinationFinding | null>(null);
  const weekendId = detail.id;

  /** Takes a new state; a changed stage or destination also changes the weekend (F2.5). */
  const update = useCallback(
    (next: DestinationFinding) => {
      const before = last.current;
      last.current = next;
      setData(next);
      setReplacing(false);
      if (
        before &&
        (before.stage !== next.stage ||
          before.decision?.destinationId !== next.decision?.destinationId ||
          before.shortlist.length !== next.shortlist.length ||
          before.rounds.at(-1)?.missing.length !== next.rounds.at(-1)?.missing.length)
      ) {
        refresh();
      }
    },
    [refresh],
  );

  // A changed connection starts the backoff anew; declared before the load, which runs with it.
  useEffect(() => {
    retryDelay.current = RETRY_MS;
  }, [online]);

  // Without reception the state already shown stays; the load follows when reception returns.
  useEffect(() => {
    if (external || !online) return;
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    void api<DestinationFinding>('GET', `/api/weekends/${weekendId}/destination-finding`).then(
      (next) => {
        if (!alive) return;
        last.current = next;
        setData(next);
        setFailure(null);
        retryDelay.current = RETRY_MS;
      },
      (error: unknown) => {
        if (!alive) return;
        // No answer or a failing server (408 and 429 too); a refusal stays one, a new attempt would
        // not change it.
        if (isRefusal(error)) {
          setFailure('refused');
          return;
        }
        setFailure('reception');
        retry = setTimeout(() => setAttempt((n) => n + 1), retryDelay.current);
        retryDelay.current = Math.min(retryDelay.current * 2, RETRY_MAX_MS);
      },
    );
    return () => {
      alive = false;
      clearTimeout(retry);
    };
  }, [weekendId, detail.version, external, online, attempt]);

  const searching = Boolean(
    data && [...data.shortlist, ...(data.preview ?? [])].some((d) => d.imagesPending),
  );
  useEffect(() => {
    if (external || !searching) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void api<DestinationFinding>('GET', `/api/weekends/${weekendId}/destination-finding`).then(
        update,
        () => undefined,
      );
    }, PICTURES_MS);
    return () => clearInterval(timer);
  }, [weekendId, external, searching, update]);

  if (external) return guarded(<ExternalDestination detail={detail} />);
  // The destination finding is not kept on the device (F10.11): opened without reception, or with a
  // load that failed before the device noticed the missing reception, a hint. A refusal of the
  // server is no lack of reception and gets its own text.
  if (!data) {
    if (online && !failure) return null;
    return (
      <Card>
        {online && failure === 'refused' ? (
          <Empty icon="triangle-alert" title={t.loadRefused.title} text={t.loadRefused.text} />
        ) : (
          <Empty icon="wifi-off" title={t.offline.title} text={t.offline.text} />
        )}
      </Card>
    );
  }
  const byId = destinationIndex(data);
  const manager = can(shell.actor, 'destination.manage', detail.role, false);
  const round = data.rounds.find((r) => !r.endedAt);
  const props = { detail, data, byId, onUpdate: update };

  /** During a round and after the decision all destinations open beside the view (F4.24). */
  const withAll = (view: ReactNode) => (
    <div className="stack">
      {browsing ? (
        <>
          <div>
            <Button
              kind="ghost"
              icon="chevron-left"
              onClick={() => {
                setBrowsingIn(null);
                // The view comes back where it was left, not at the top.
                requestAnimationFrame(() => window.scrollTo(0, scrolled.current));
              }}
            >
              {t.browse.back}
            </Button>
          </div>
          <AllDestinations detail={detail} list={data.shortlist} />
        </>
      ) : (
        <div className="row">
          <span className="right">
            <Button
              kind="ghost"
              onClick={() => {
                scrolled.current = window.scrollY;
                setBrowsingIn(data.stage);
              }}
            >
              {t.allDestinations}
            </Button>
          </span>
        </div>
      )}
      {/* Stays mounted, so an unsaved ranking or card is still there when coming back. */}
      <div hidden={browsing}>{guarded(view)}</div>
    </div>
  );

  switch (data.stage) {
    case 'empty':
      if (!manager) return <ShortlistPending />;
      return guarded(
        data.preview ? (
          <Preview {...props} />
        ) : (
          <ShortlistInput detail={detail} onUpdate={update} />
        ),
      );
    case 'shortlist':
      if (manager && data.preview) return guarded(<Preview {...props} />);
      if (manager && replacing) {
        return guarded(
          <div className="stack">
            <div>
              <Button kind="ghost" icon="chevron-left" onClick={() => setReplacing(false)}>
                {t.backToShortlist}
              </Button>
            </div>
            <ShortlistInput detail={detail} onUpdate={update} />
          </div>,
        );
      }
      return <ShortlistView {...props} onReplace={() => setReplacing(true)} />;
    case 'round':
      if (!round) return null;
      return withAll(<Vote key={round.id} {...props} round={round} />);
    case 'noYes':
      return withAll(<NoYes {...props} />);
    case 'decided':
      return withAll(<Result {...props} />);
  }
}
