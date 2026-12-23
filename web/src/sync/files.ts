import { useSyncExternalStore } from 'react';
import type { Photo, PhotoVariant, ProgramDocument } from '@hangover/shared';
import * as local from './local.ts';

/**
 * Documents on the device (docs/03-arch.md, Sync): after each sync the shared ones and
 * the own ones of the weekend are loaded in advance and kept under their checksum, so they open
 * without connection (F10.7). What no state names any more leaves with the next sync, and signing
 * out deletes them with the rest of the local state.
 */

let stored: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const loading = new Set<string>();
/** Rises when the local state is deleted; a download that finishes later is dropped. */
let epoch = 0;

function setStored(next: ReadonlySet<string>): void {
  stored = next;
  listeners.forEach((listener) => listener());
}

/** Checksums of the files on this device. */
export function useStoredFiles(): ReadonlySet<string> {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => stored,
  );
}

let readerAsked = false;

/** Asks the service worker to keep the PDF reader, which opening a document without connection needs. */
function keepReader(): void {
  if (readerAsked || !('serviceWorker' in navigator)) return;
  readerAsked = true;
  void navigator.serviceWorker.ready.then((registration) =>
    registration.active?.postMessage('keep-reader'),
  );
}

/** A file from the device, if it is there. */
export async function localFile(sha256: string): Promise<Blob | null> {
  const file = await local.readFile(sha256);
  return file ? new Blob([file.bytes], { type: file.type }) : null;
}

export async function keepFile(sha256: string, type: string, bytes: ArrayBuffer): Promise<void> {
  await local.writeFile(sha256, { type, bytes });
  setStored(new Set(stored).add(sha256));
}

/** Loads the file of a document from the server. */
export async function fetchDocument(
  weekendId: string,
  document: Pick<ProgramDocument, 'id'>,
): Promise<{ bytes: ArrayBuffer; type: string }> {
  const response = await fetch(`/api/weekends/${weekendId}/program/documents/${document.id}/file`);
  if (!response.ok) throw new Error(String(response.status));
  return {
    bytes: await response.arrayBuffer(),
    type: response.headers.get('content-type') ?? 'application/octet-stream',
  };
}

/**
 * Loads what is still missing of the shared documents and the own ones of a weekend, a few at a
 * time, and removes the files that no snapshot on the device names any more.
 */
export async function syncFiles(
  weekendId: string,
  documents: readonly ProgramDocument[],
  personId: string,
  wanted: ReadonlySet<string>,
  online: boolean,
): Promise<void> {
  const mine = epoch;
  const keys = new Set(await local.fileKeys());
  if (mine !== epoch) return;
  const stale = [...keys].filter((key) => !wanted.has(key));
  if (stale.length) await local.deleteFiles(stale);
  for (const key of stale) keys.delete(key);
  setStored(keys);
  if (!online) return;
  if (documents.some((d) => d.personId === null || d.personId === personId)) keepReader();
  const queue = documents.filter(
    (d) =>
      (d.personId === null || d.personId === personId) &&
      !keys.has(d.sha256) &&
      !loading.has(d.sha256),
  );
  const next = async (): Promise<void> => {
    const document = queue.shift();
    if (!document || mine !== epoch) return;
    loading.add(document.sha256);
    try {
      const { bytes, type } = await fetchDocument(weekendId, document);
      if (mine === epoch) await keepFile(document.sha256, type, bytes);
    } catch {
      // The next sync tries again.
    } finally {
      loading.delete(document.sha256);
    }
    await next();
  };
  await Promise.all([next(), next()]);
}

const photoQueue: (() => void)[] = [];
let photoLoads = 0;
const PHOTO_LOADS = 4;

/**
 * Preview or thumb of a photo: from the device if it is there, else from the server a few at a
 * time, then kept under its checksum (docs/03-arch.md, API). Originals are never kept.
 */
export function loadPhotoFile(
  weekendId: string,
  photo: Pick<Photo, 'id' | 'thumbSha256' | 'previewSha256'>,
  variant: Exclude<PhotoVariant, 'original'>,
): Promise<Blob> {
  const sha256 = variant === 'thumb' ? photo.thumbSha256 : photo.previewSha256;
  const mine = epoch;
  return new Promise((resolve, reject) => {
    const run = async () => {
      photoLoads++;
      try {
        const stored = await localFile(sha256);
        if (stored) return resolve(stored);
        const response = await fetch(`/api/weekends/${weekendId}/photos/${photo.id}/${variant}`);
        if (!response.ok) throw new Error(String(response.status));
        const bytes = await response.arrayBuffer();
        const type = response.headers.get('content-type') ?? 'image/webp';
        if (mine === epoch) await keepFile(sha256, type, bytes);
        resolve(new Blob([bytes], { type }));
      } catch (error) {
        reject(error);
      } finally {
        photoLoads--;
        photoQueue.shift()?.();
      }
    };
    if (photoLoads < PHOTO_LOADS) void run();
    else photoQueue.push(() => void run());
  });
}

/** Reads which files are on the device, so the pages know it at start, with or without connection. */
export async function restoreFiles(): Promise<void> {
  const mine = epoch;
  const keys = await local.fileKeys();
  if (mine === epoch) setStored(new Set([...stored, ...keys]));
}

/** The local state was deleted (signing out, another person). */
export function forgetFiles(): void {
  epoch++;
  loading.clear();
  setStored(new Set());
}
