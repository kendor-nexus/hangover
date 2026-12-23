import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReloadButton } from '../../frame/Release.tsx';
import { useShell } from '../../frame/shell.ts';
import { texts, useT } from '../../i18n/index.tsx';
import { loadPart, NoReception, StaleBuild } from '../../sync/release.ts';
import { fetchDocument, keepFile, localFile } from '../../sync/files.ts';
import { Button, Dialog } from '../../ui.tsx';
import { programOf } from './format.ts';
import { useWakeLock } from './wake-lock.ts';

type View =
  | { kind: 'loading' }
  | { kind: 'pdf'; bytes: ArrayBuffer }
  | { kind: 'image'; blob: Blob }
  | { kind: 'failed'; text: string; reload?: boolean };

function Picture({ blob, title }: { blob: Blob; title: string }) {
  const url = useMemo(() => URL.createObjectURL(blob), [blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img className="receipt-picture" src={url} alt={title} />;
}

function Pages({ bytes, onFailed }: { bytes: ArrayBuffer; onFailed: (error: unknown) => void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let stop: (() => void) | undefined;
    let gone = false;
    // The reader is a chunk of its own, loaded when the first document opens.
    void loadPart(() => import('./pdf.ts'))
      .then(({ showPdf }) => showPdf(element, bytes))
      .then((stopper) => {
        if (gone) stopper();
        else stop = stopper;
      })
      .catch((error: unknown) => !gone && onFailed(error));
    return () => {
      gone = true;
      stop?.();
      element.replaceChildren();
    };
  }, [bytes, onFailed]);
  return <div ref={host} className="pdf-pages" data-testid="pdf-pages" />;
}

/**
 * A document in full size on white ground, also in the dark scheme, so a code stays readable
 * (F6.8). It comes from the device if it is there, else from the server; the screen stays on
 * while it is open (F6.10).
 */
export function DocumentViewer({ documentId }: { documentId: string }) {
  const shell = useShell();
  const tt = useT();
  const t = tt.program;
  const program = programOf(shell.modules);
  const document = program?.documents.find((d) => d.id === documentId);
  const item = program?.items.find((i) => i.id === document?.itemId);
  const weekendId = shell.current?.id;
  const [view, setView] = useState<View>({ kind: 'loading' });
  useWakeLock();

  const sha = document?.sha256;
  const id = document?.id;
  const own = document ? document.personId === null || document.personId === shell.me.id : false;
  useEffect(() => {
    if (!sha || !id || !weekendId) return;
    let cancelled = false;
    void (async () => {
      try {
        const stored = await localFile(sha);
        let blob = stored;
        if (!blob) {
          const fetched = await fetchDocument(weekendId, { id });
          blob = new Blob([fetched.bytes], { type: fetched.type });
          if (own) void keepFile(sha, fetched.type, fetched.bytes);
        }
        if (cancelled) return;
        setView(
          blob.type === 'application/pdf'
            ? { kind: 'pdf', bytes: await blob.arrayBuffer() }
            : { kind: 'image', blob },
        );
      } catch {
        if (!cancelled) {
          setView({
            kind: 'failed',
            text: texts().program.viewer.notOnDevice,
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sha, id, weekendId, own]);

  const title = document ? `${document.title}${item ? `: ${item.title}` : ''}` : t.document;
  const onFailed = useCallback(
    (error: unknown) =>
      setView(
        error instanceof NoReception
          ? { kind: 'failed', text: texts().program.viewer.notOnDevice }
          : error instanceof StaleBuild
            ? { kind: 'failed', text: texts().program.viewer.newVersion, reload: true }
            : { kind: 'failed', text: texts().program.viewer.cannotShow },
      ),
    [],
  );
  return (
    <Dialog
      title={title}
      className="full-size"
      onClose={shell.closeDialog}
      footer={
        <Button kind="primary large full" onClick={shell.closeDialog}>
          {tt.common.close}
        </Button>
      }
    >
      <div className="receipt-full">
        {view.kind === 'loading' && <p className="quiet">{t.viewer.loading}</p>}
        {view.kind === 'failed' && <p role="alert">{view.text}</p>}
        {view.kind === 'failed' && view.reload && <ReloadButton />}
        {view.kind === 'image' && <Picture blob={view.blob} title={title} />}
        {view.kind === 'pdf' && <Pages bytes={view.bytes} onFailed={onFailed} />}
      </div>
    </Dialog>
  );
}
