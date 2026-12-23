import { useEffect, useMemo, useRef, useState } from 'react';
import { can, photosOpen, type Photo } from '@hangover/shared';
import { api, ApiError } from '../../api.ts';
import { ConfirmDialog } from '../../frame/dialogs.tsx';
import { useShell } from '../../frame/shell.ts';
import { texts, useT } from '../../i18n/index.tsx';
import { loadPhotoFile } from '../../sync/files.ts';
import { Button, Card, Dialog, Empty, FileButton, Icon, PageHead } from '../../ui.tsx';
import { formatBytes, photosOf } from './format.ts';
import { checkPhoto, preparePhoto } from './prepare.ts';
import { uploadPhoto } from './upload.ts';
import { holdReload, NoReception, StaleBuild } from '../../sync/release.ts';

/** Object URL of a stored picture; it loads once `active` is true and is released on leaving. */
function usePhotoUrl(photo: Photo, variant: 'thumb' | 'preview', active: boolean): string | null {
  const weekendId = useShell().current?.id;
  const [url, setUrl] = useState<string | null>(null);
  const id = photo.id;
  useEffect(() => {
    if (!active || !weekendId) return;
    let gone = false;
    let made: string | null = null;
    loadPhotoFile(weekendId, photo, variant).then(
      (blob) => {
        if (gone) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      },
      () => undefined,
    );
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
    // The checksums are part of the photo's identity, so its id is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, weekendId, id, variant]);
  return url;
}

/** Square tile; the picture is only fetched once the tile is near the screen. */
function Tile({
  photo,
  index,
  name,
  onOpen,
}: {
  photo: Photo;
  index: number;
  name: string;
  onOpen: () => void;
}) {
  const t = useT().photos;
  const ref = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setNear(true),
      { rootMargin: '600px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const url = usePhotoUrl(photo, 'thumb', near);
  return (
    <button
      ref={ref}
      type="button"
      data-testid="photo-tile"
      aria-label={t.tile(index + 1, name)}
      onClick={onOpen}
    >
      {url && <img src={url} alt="" width={photo.width} height={photo.height} />}
    </button>
  );
}

/** One photo in a dialog with the large preview, going through the gallery (F8.1, F8.3, F8.6). */
function PhotoViewer({ start }: { start: string }) {
  const shell = useShell();
  const tt = useT();
  const t = tt.photos;
  const photos = photosOf(shell.modules);
  const [id, setId] = useState(start);
  const found = photos.findIndex((p) => p.id === id);
  const index = Math.max(0, found);
  const photo = photos[index];
  const names = new Map(shell.persons.map((p) => [p.id, p.name]));
  const weekendId = shell.current?.id;
  const go = (step: number) => {
    const next = photos[(index + step + photos.length) % photos.length];
    if (next) setId(next.id);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') go(-1);
      if (event.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const [largeId, setLargeId] = useState('');
  const large = largeId === photo?.id;
  const small = usePhotoUrl(photo ?? EMPTY, 'thumb', Boolean(photo));
  const preview = usePhotoUrl(photo ?? EMPTY, 'preview', Boolean(photo));
  if (!photo || !weekendId || !shell.detail) {
    // The photo is gone, deleted by somebody else meanwhile.
    return (
      <Dialog title={t.viewer.photo} onClose={shell.closeDialog} footer={false}>
        <p>{t.viewer.gone}</p>
      </Dialog>
    );
  }
  const own = photo.personId === shell.me.id;
  const mayDelete = can(shell.actor, own ? 'photo.own' : 'photo.others', shell.detail.role, false);
  const by = names.get(photo.personId) ?? t.unknown;
  return (
    <Dialog
      title={t.viewer.title(index + 1, photos.length)}
      onClose={shell.closeDialog}
      footer={
        <>
          {mayDelete && (
            <Button
              kind="danger"
              icon="trash-2"
              disabled={!shell.online}
              onClick={() =>
                shell.openDialog(
                  <ConfirmDialog
                    title={t.viewer.remove.title}
                    text={t.viewer.remove.text}
                    action={tt.common.delete}
                    danger
                    onConfirm={async () => {
                      await api('DELETE', `/api/weekends/${weekendId}/photos/${photo.id}`);
                      shell.closeDialog();
                      shell.refresh();
                      shell.toast(t.viewer.remove.done);
                    }}
                  />,
                )
              }
            >
              {tt.common.delete}
            </Button>
          )}
          <span className="ui-spacer" />
          <a
            className="ui-btn"
            data-testid="photo-original"
            aria-disabled={!shell.online}
            href={
              shell.online ? `/api/weekends/${weekendId}/photos/${photo.id}/original` : undefined
            }
            download={photo.name || undefined}
            onClick={(event) => !shell.online && event.preventDefault()}
          >
            <Icon name="download" />
            {t.viewer.original}
          </a>
          <Button kind="primary" onClick={shell.closeDialog}>
            {tt.common.close}
          </Button>
        </>
      }
    >
      <div className="large-picture">
        {small && !large && <img className="preview" src={small} alt="" />}
        {preview && (
          <img
            className="large"
            data-testid="photo-large"
            src={preview}
            alt={t.viewer.alt(by)}
            onLoad={() => setLargeId(photo.id)}
          />
        )}
      </div>
      <div className="row">
        <span className="ui-note photo-info truncate">
          {t.viewer.info(by, photo.width, photo.height, formatBytes(photo.size))}
        </span>
        <Button
          icon="chevron-left"
          kind="ghost icon"
          label={t.viewer.previous}
          onClick={() => go(-1)}
        />
        <Button
          icon="chevron-right"
          kind="ghost icon"
          label={t.viewer.next}
          onClick={() => go(1)}
        />
      </div>
    </Dialog>
  );
}

const EMPTY: Photo = {
  id: '',
  personId: '',
  name: '',
  type: 'image/jpeg',
  size: 0,
  width: 1,
  height: 1,
  sha256: '',
  thumbSha256: '',
  previewSha256: '',
  createdAt: '',
};

type Progress = {
  /** Photo being handled, from 1. */
  current: number;
  total: number;
  name: string;
  phase: 'prepare' | 'send';
  fraction: number;
  problems: string[];
  done: boolean;
};

function problemOf(error: unknown): string {
  const t = texts().photos.problem;
  if (error instanceof ApiError) {
    if (error.status === 409) return t.tooEarly;
    if (error.status === 403) return t.forbidden;
    if (error.status === 0) return t.offline;
    return t.rejected;
  }
  if (error instanceof NoReception) return t.offline;
  if (error instanceof StaleBuild) return t.stale;
  return t.cannotScale;
}

/** Photos of the weekend as a grid, upload from the first day on (F8). */
export function Photos() {
  const shell = useShell();
  const tt = useT();
  const t = tt.photos;
  const { detail } = shell;
  const photos = photosOf(shell.modules);
  const [progress, setProgress] = useState<Progress | null>(null);
  const busy = progress !== null && !progress.done;
  // A reload waits while the file picker is open or a summary names refused photos (N11).
  const summaryHold = useRef<(() => void) | null>(null);
  const pickerHold = useRef<(() => void) | null>(null);
  const release = (hold: { current: (() => void) | null }) => {
    hold.current?.();
    hold.current = null;
  };
  useEffect(
    () => () => {
      release(summaryHold);
      release(pickerHold);
    },
    [],
  );
  const names = useMemo(() => new Map(shell.persons.map((p) => [p.id, p.name])), [shell.persons]);
  const weekendId = shell.current?.id;
  if (!detail && shell.current) return null;
  const open = detail ? photosOpen(detail, shell.today) : false;

  const send = async (files: File[]) => {
    if (!weekendId || files.length === 0) return;
    const problems: string[] = [];
    release(summaryHold);
    // A new version waits with its reload until the upload is done (N11).
    const endUpload = holdReload();
    try {
      await sendEach(files, problems);
    } finally {
      if (problems.length) summaryHold.current = endUpload;
      else endUpload();
    }
    setProgress({
      current: files.length,
      total: files.length,
      name: '',
      phase: 'send',
      fraction: 1,
      problems,
      done: true,
    });
  };

  const sendEach = async (files: File[], problems: string[]) => {
    if (!weekendId) return;
    for (const [i, file] of files.entries()) {
      const at = { current: i + 1, total: files.length, name: file.name, problems };
      setProgress({ ...at, phase: 'prepare', fraction: 0, done: false });
      try {
        const refused = await checkPhoto(file);
        if (refused) {
          problems.push(`${file.name}: ${refused}`);
          continue;
        }
        const prepared = await preparePhoto(file);
        setProgress({ ...at, phase: 'send', fraction: 0, done: false });
        await uploadPhoto(weekendId, file, prepared, (fraction) =>
          setProgress({ ...at, phase: 'send', fraction, done: false }),
        );
        shell.refresh();
      } catch (error) {
        problems.push(`${file.name}: ${problemOf(error)}`);
      }
    }
  };

  const disabled = !shell.online || !open || busy;
  return (
    <>
      <PageHead
        title={t.title}
        lead={t.lead(photos.length)}
        actions={
          <FileButton
            className="ui-btn ui-btn--primary"
            label={t.upload}
            title={t.upload}
            disabled={disabled}
            multiple
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
            onClick={(event) => {
              release(pickerHold);
              const input = event.currentTarget;
              const end = holdReload();
              const done = () => {
                input.removeEventListener('cancel', done);
                window.removeEventListener('focus', back);
                end();
              };
              // Without the event cancel the picker counts as closed a second after focus returns.
              const back = () => window.setTimeout(done, 1_000);
              input.addEventListener('cancel', done);
              window.addEventListener('focus', back);
              pickerHold.current = done;
            }}
            onFiles={(files) => {
              release(pickerHold);
              void send(files);
            }}
          >
            <Icon name="upload" />
            {t.upload}
          </FileButton>
        }
      />
      {photos.length === 0 ? (
        <Card>
          <Empty icon="image" title={t.empty.title} text={open ? t.empty.open : t.empty.closed} />
        </Card>
      ) : (
        <div className="photos">
          {photos.map((photo, i) => (
            <Tile
              key={photo.id}
              photo={photo}
              index={i}
              name={names.get(photo.personId) ?? t.unknown}
              onOpen={() => shell.openDialog(<PhotoViewer start={photo.id} />)}
            />
          ))}
        </div>
      )}
      {progress && (
        <div className="photo-progress" role="status" data-testid="photo-progress">
          <div className="row">
            <b>
              {progress.done
                ? progress.problems.length
                  ? t.progress.incomplete
                  : t.progress.uploaded(progress.total)
                : t.progress.step(progress.current, progress.total)}
            </b>
            <span className="right ui-note">
              {progress.done
                ? ''
                : progress.phase === 'prepare'
                  ? t.progress.preparing
                  : `${Math.round(progress.fraction * 100)} %`}
            </span>
            {progress.done && (
              <Button
                icon="x"
                kind="ghost icon"
                label={tt.common.close}
                onClick={() => {
                  release(summaryHold);
                  setProgress(null);
                }}
              />
            )}
          </div>
          <div className="track">
            <span
              style={{ width: `${Math.round((progress.done ? 1 : progress.fraction) * 100)}%` }}
            />
          </div>
          {progress.problems.map((text) => (
            <p key={text} className="ui-field__error">
              {text}
            </p>
          ))}
        </div>
      )}
    </>
  );
}
