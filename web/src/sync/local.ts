import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  MutationInput,
  MutationPayload,
  MutationType,
  Person,
  PersonListItem,
  WeekendDetail,
  WeekendModules,
  WeekendSummary,
} from '@hangover/shared';

/** Order waiting in the queue of this device (docs/03-arch.md, Sync). */
export type Queued = MutationInput & {
  weekendId: string;
  /**
   * Place in the order the entries were made on this device, counted up by the device itself
   * instead of its clock (F10.3). Entries stored before v0.11.6 have none and go first.
   */
  seq?: number;
  /** Sent at least once without answer or made without connection: report it when transferred. */
  waited: boolean;
  /** Version the server reported after carrying it out; it leaves the queue with that snapshot. */
  doneAt?: number;
};

/** Order the server refused, kept with the reason until the person discards it (F10.8). */
export type Refused = Queued & {
  /** Why, in words for the person. */
  reason: string;
  refusedAt: string;
};

/** An order in words, for a refused one (F10.8); `name` gives the name of a person by id. */
export type OrderText<T extends MutationType> = (
  payload: MutationPayload<T>,
  name: (personId: string) => string,
) => { title: string; lines: string[]; picture?: string };

/** What an order does to the local state until the server has it (docs/03-arch.md, Sync). */
export type LocalEffect<T extends MutationType> = (
  modules: WeekendModules,
  payload: MutationPayload<T>,
  /** The signed-in person who made the order. */
  personId: string,
) => WeekendModules;

/** Last state of a weekend loaded from the server. */
export type Stored = {
  weekendId: string;
  version: number;
  /** Stamp of the lists for all weekends in this state; missing before v0.6.2. */
  lists?: string;
  weekend: WeekendDetail;
  modules: WeekendModules;
};

type Meta = {
  me: Person;
  /** Person of the orders kept after a refused session (F10.3). */
  owner: Person;
  persons: PersonListItem[];
  weekends: WeekendSummary[];
};

/** A document on the device under the checksum of its file (F10.7). */
export type StoredFile = { type: string; bytes: ArrayBuffer };

interface LocalSchema extends DBSchema {
  meta: { key: keyof Meta; value: Meta[keyof Meta] };
  snapshot: { key: string; value: Stored };
  queue: { key: string; value: Queued };
  file: { key: string; value: StoredFile };
  refused: { key: string; value: Refused };
}

/** Local state in IndexedDB; without it (blocked storage) the app works from memory only. */
let opened: Promise<IDBPDatabase<LocalSchema> | null> | null = null;

function database(): Promise<IDBPDatabase<LocalSchema> | null> {
  opened ??= openDB<LocalSchema>('hangover', 3, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore('meta');
        db.createObjectStore('snapshot', { keyPath: 'weekendId' });
        db.createObjectStore('queue', { keyPath: 'id' });
      }
      if (oldVersion < 2) db.createObjectStore('file');
      if (oldVersion < 3) db.createObjectStore('refused', { keyPath: 'id' });
    },
  }).catch(() => null);
  return opened;
}

export async function readMeta<K extends keyof Meta>(key: K): Promise<Meta[K] | undefined> {
  return (await (await database())?.get('meta', key)) as Meta[K] | undefined;
}

export async function writeMeta<K extends keyof Meta>(key: K, value: Meta[K]): Promise<void> {
  await (await database())?.put('meta', value, key);
}

export async function deleteMeta(key: keyof Meta): Promise<void> {
  await (await database())?.delete('meta', key);
}

export async function readAll(): Promise<{
  snapshots: Stored[];
  queue: Queued[];
  refused: Refused[];
}> {
  const db = await database();
  if (!db) return { snapshots: [], queue: [], refused: [] };
  return {
    snapshots: await db.getAll('snapshot'),
    queue: inOrder(await db.getAll('queue')),
    refused: await db.getAll('refused'),
  };
}

/**
 * Entries in the order they were made, which is the order of sending (F10.3): by their sequence
 * number. Entries of an older version have none; they were all made before the first one with a
 * number and keep the order of their UUIDv7, as before.
 */
export function inOrder<T extends Queued>(entries: readonly T[]): T[] {
  return [...entries].sort((a, b) => {
    if (a.seq === undefined || b.seq === undefined) {
      if (a.seq !== b.seq) return a.seq === undefined ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    }
    return a.seq - b.seq;
  });
}

/**
 * The entries kept on the device followed by those made in this session before they were loaded,
 * which are newer. Those get numbers after the kept ones where needed and are returned in
 * `renumbered` to be stored again.
 */
export function mergeQueues(
  kept: readonly Queued[],
  made: readonly Queued[],
): { queue: Queued[]; renumbered: Queued[] } {
  const known = new Set(made.map((q) => q.id));
  const older = inOrder(kept.filter((q) => !known.has(q.id)));
  let last = Math.max(0, ...older.map((q) => q.seq ?? 0));
  const renumbered: Queued[] = [];
  const newer = inOrder(made).map((q) => {
    if (q.seq !== undefined && q.seq > last) {
      last = q.seq;
      return q;
    }
    const moved = { ...q, seq: ++last };
    renumbered.push(moved);
    return moved;
  });
  return { queue: [...older, ...newer], renumbered };
}

export async function writeSnapshot(stored: Stored): Promise<void> {
  await (await database())?.put('snapshot', stored);
}

export async function deleteSnapshot(weekendId: string): Promise<void> {
  await (await database())?.delete('snapshot', weekendId);
}

/**
 * Stores an entry of the queue. `current` says what the queue of the app holds for it once the
 * store is open, right before the write: an entry that has left the queue meanwhile, sent and
 * settled or refused, is not written, or its old copy would come back into the store after its
 * deletion and be sent again (F10.3).
 */
export async function writeQueued(
  entry: Queued,
  current: (id: string) => Queued | undefined = () => entry,
): Promise<void> {
  const db = await database();
  const latest = current(entry.id);
  if (db && latest) await db.put('queue', latest);
}

export async function deleteQueued(ids: readonly string[]): Promise<void> {
  const db = await database();
  if (!db || ids.length === 0) return;
  const tx = db.transaction('queue', 'readwrite');
  await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done]);
}

/** Moves refused orders out of the queue into the list of refused ones, in one transaction. */
export async function refuse(entries: readonly Refused[]): Promise<void> {
  const db = await database();
  if (!db || entries.length === 0) return;
  const tx = db.transaction(['queue', 'refused'], 'readwrite');
  await Promise.all([
    ...entries.map((entry) => tx.objectStore('queue').delete(entry.id)),
    ...entries.map((entry) => tx.objectStore('refused').put(entry)),
    tx.done,
  ]);
}

export async function deleteRefused(id: string): Promise<void> {
  await (await database())?.delete('refused', id);
}

export async function readFile(sha256: string): Promise<StoredFile | undefined> {
  return (await database())?.get('file', sha256);
}

export async function writeFile(sha256: string, file: StoredFile): Promise<void> {
  await (await database())?.put('file', file, sha256);
}

export async function fileKeys(): Promise<string[]> {
  return ((await (await database())?.getAllKeys('file')) ?? []) as string[];
}

export async function deleteFiles(keys: readonly string[]): Promise<void> {
  const db = await database();
  if (!db || keys.length === 0) return;
  const tx = db.transaction('file', 'readwrite');
  await Promise.all([...keys.map((key) => tx.store.delete(key)), tx.done]);
}

/** Deletes the local state but the open and refused orders, kept for `owner` (F10.3). */
export async function clearAllButOrders(owner: Person): Promise<void> {
  const db = await database();
  if (!db) return;
  const tx = db.transaction(['meta', 'snapshot', 'file'], 'readwrite');
  await Promise.all([
    tx.objectStore('meta').clear(),
    tx.objectStore('meta').put(owner, 'owner'),
    tx.objectStore('snapshot').clear(),
    tx.objectStore('file').clear(),
    tx.done,
  ]);
}

/** Deletes everything of the signed-in person on this device (signing out, other person). */
export async function clearAll(): Promise<void> {
  const db = await database();
  if (!db) return;
  const tx = db.transaction(['meta', 'snapshot', 'queue', 'file', 'refused'], 'readwrite');
  await Promise.all([
    tx.objectStore('meta').clear(),
    tx.objectStore('snapshot').clear(),
    tx.objectStore('queue').clear(),
    tx.objectStore('file').clear(),
    tx.objectStore('refused').clear(),
    tx.done,
  ]);
}
