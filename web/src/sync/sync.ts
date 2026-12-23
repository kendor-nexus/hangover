import { useSyncExternalStore } from 'react';
import {
  mutationSchema,
  uuidv7,
  weekendModulesSchema,
  type MutationPayloadInput,
  type MutationResult,
  type MutationType,
  type Person,
  type PersonListItem,
  type WeekendDetail,
  type WeekendModules,
  type WeekendSnapshot,
  type WeekendSummary,
} from '@hangover/shared';
import { SIGNED_OUT } from '../api.ts';
import { localToday } from '../format.ts';
import { localEffects } from '../modules/index.ts';
import { forgetFiles, restoreFiles, syncFiles } from './files.ts';
import * as local from './local.ts';
import { serverAnswers } from './release.ts';

/**
 * Local state and queue (docs/03-arch.md, Sync): the UI reads what this device holds, orders
 * wait in the queue until the server has carried them out, and the whole state of a weekend
 * comes back whenever its version moved.
 */
export type SyncState = {
  /** The server answers: the browser is online and the last request reached it. */
  online: boolean;
  persons: PersonListItem[] | null;
  weekends: WeekendSummary[] | null;
  snapshots: ReadonlyMap<string, local.Stored & { day: string }>;
  queue: readonly local.Queued[];
  /** Orders the server refused, until the person discards them (F10.8). */
  refused: readonly local.Refused[];
  /** The server failed `FAILURES_SHOWN` times in a row; the open entries wait on the device (F10.3). */
  stalled: boolean;
};

/** Weekend as this device shows it: last state of the server with the orders still on their way. */
type LocalView = {
  weekend: WeekendDetail;
  modules: WeekendModules;
  /** Orders the server does not have yet, the open entries. */
  pending: readonly local.Queued[];
};

export type SyncNotice = { kind: 'transferred' | 'refused'; count: number };

const EMPTY: SyncState = {
  online: true,
  persons: null,
  weekends: null,
  snapshots: new Map(),
  queue: [],
  refused: [],
  stalled: false,
};
const PERIOD = 30_000;
/**
 * Failures in a row after which the app says that the server fails (F10.3): an answer of 500 or
 * above, or a request that breaks off while the server answers its health check. The queue then
 * stops trying on its own timer and keeps every entry; opening the app, returning to it, reception
 * coming back, the 30 s timer while visible, a new entry and «Try again» still send.
 */
const FAILURES_SHOWN = 3;

/** Documents of a stored state; one from before the module existed has none. */
const documentsOf = (modules: WeekendModules) =>
  (modules.program as WeekendModules['program'] | undefined)?.documents ?? [];

/** Checksums of the previews of the photos of a stored state; the device keeps those it has seen. */
const photoKeysOf = (modules: WeekendModules) =>
  ((modules as Partial<WeekendModules>).photos?.photos ?? []).flatMap((p) => [
    p.thumbSha256,
    p.previewSha256,
  ]);

/** A stored state that lacks a module or a part of one added since (expense defaults, unfixed dates) is loaded whole once. */
const complete = (modules: WeekendModules) =>
  weekendModulesSchema.keyof().options.every((name) => name in modules) &&
  (!modules.expenses || 'defaults' in modules.expenses) &&
  (!modules.dates || 'unfixed' in modules.dates);

let state: SyncState = EMPTY;
const listeners = new Set<() => void>();
const noticeListeners = new Set<(notice: SyncNotice) => void>();
let current: string | null = null;
let reachable = true;
let flushing: Promise<void> | null = null;
let again = false;
let retry: ReturnType<typeof setTimeout> | undefined;
let retryDelay = 2_000;
/** Failures of the server in a row while sending (`FAILURES_SHOWN`). */
let failures = 0;
/** Highest sequence number given to an entry of this device (F10.3). */
let lastSeq = 0;
let stop: (() => void) | null = null;
/** Rises when the local state is deleted; answers of requests from before are dropped then. */
let epoch = 0;
/** The signed-in person, whose own documents the device loads in advance (F10.7). */
let signedIn: Person | null = null;

function set(patch: Partial<SyncState>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSync(): SyncState {
  return useSyncExternalStore(subscribe, () => state);
}

/** Whether the server answers right now, also between two renders. */
export const isOnline = () => state.online;

/** Reports transferred and refused orders, for a toast of the frame. */
export function onNotice(listener: (notice: SyncNotice) => void): () => void {
  noticeListeners.add(listener);
  return () => noticeListeners.delete(listener);
}

const notify = (notice: SyncNotice) => {
  if (notice.count) noticeListeners.forEach((listener) => listener(notice));
};

function connection(ok: boolean): void {
  reachable = ok;
  const online = navigator.onLine && reachable;
  if (online !== state.online) set({ online });
  if (ok) retryDelay = 2_000;
}

/** A refused session signs this device out; the app then deletes the local state. */
const signedOut = (): void => {
  window.dispatchEvent(new Event(SIGNED_OUT));
};

/**
 * Stores an entry of the queue on the device, as long as it is still in the queue when the write
 * comes: one sent and settled or refused meanwhile must not return into the store (F10.3).
 */
const store = (entry: local.Queued) =>
  local.writeQueued(entry, (id) => state.queue.find((q) => q.id === id));

/** Open entries of all weekends: orders the server does not have yet. */
export const openEntries = (s: SyncState) => s.queue.filter((q) => q.doneAt === undefined);

/** The weekend from the local state with the effect of every order still in the queue. */
export function viewOf(s: SyncState, weekendId: string | undefined, personId: string) {
  const stored = weekendId ? s.snapshots.get(weekendId) : undefined;
  if (!stored) return null;
  const queued = s.queue.filter((q) => q.weekendId === weekendId);
  let modules = stored.modules;
  for (const entry of queued) {
    const order = mutationSchema.safeParse(entry);
    if (!order.success) continue;
    const effect = localEffects[order.data.type] as local.LocalEffect<MutationType>;
    modules = effect(modules, order.data.payload, personId);
  }
  const view: LocalView = {
    weekend: stored.weekend,
    modules,
    pending: queued.filter((q) => q.doneAt === undefined),
  };
  return view;
}

/**
 * Loads the local state of the signed-in person and starts the triggers of the sync: opening,
 * returning to the app, connection back, every 30 s while visible. Another person signed in on this
 * device first deletes what the previous one left.
 */
export async function startSync(me: Person): Promise<void> {
  stopSync();
  signedIn = me;
  const mine = epoch;
  // Orders kept after a refused session belong to their person only (F10.3).
  const before = (await local.readMeta('me')) ?? (await local.readMeta('owner'));
  if (before && before.id !== me.id) await local.clearAll();
  await local.writeMeta('me', me);
  await local.deleteMeta('owner');
  const [{ snapshots, queue, refused }, persons, weekends] = await Promise.all([
    local.readAll(),
    local.readMeta('persons'),
    local.readMeta('weekends'),
  ]);
  if (mine !== epoch || stop) return;
  void restoreFiles();
  // What the server sent meanwhile is newer than the device's copy; the first load is whole.
  // Entries made before the kept ones were loaded are newer and go behind them (F10.3).
  const merged = local.mergeQueues(queue, state.queue);
  failures = 0;
  set({
    stalled: false,
    online: navigator.onLine && reachable,
    persons: state.persons ?? persons ?? null,
    weekends: state.weekends ?? weekends ?? null,
    snapshots: new Map([
      ...snapshots.map((s): [string, local.Stored & { day: string }] => [
        s.weekendId,
        { ...s, day: '' },
      ]),
      ...state.snapshots,
    ]),
    queue: merged.queue,
    refused: [
      ...refused.filter((r) => !state.refused.some((s) => s.id === r.id)),
      ...state.refused,
    ].sort((a, b) => (a.id < b.id ? -1 : 1)),
  });
  await Promise.all(merged.renumbered.map(store));
  const online = () => {
    connection(true);
    refresh();
  };
  const offline = () => connection(false);
  const visible = () => {
    // Without reception the requests would only fill the console; `online` fetches again.
    if (document.visibilityState === 'visible' && navigator.onLine) refresh();
  };
  const timer = setInterval(visible, PERIOD);
  window.addEventListener('online', online);
  window.addEventListener('offline', offline);
  document.addEventListener('visibilitychange', visible);
  stop = () => {
    clearInterval(timer);
    clearTimeout(retry);
    window.removeEventListener('online', online);
    window.removeEventListener('offline', offline);
    document.removeEventListener('visibilitychange', visible);
  };
}

function stopSync(): void {
  stop?.();
  stop = null;
}

/**
 * Deletes the local state: signing out, refused session (docs/03-arch.md, Sync). A refused
 * session keeps the open and refused orders of the person for her next sign-in (F10.3).
 */
export async function clearLocal(keepOrders = false): Promise<void> {
  const person = signedIn;
  stopSync();
  epoch++;
  current = null;
  signedIn = null;
  failures = 0;
  lastSeq = 0;
  state = EMPTY;
  forgetFiles();
  listeners.forEach((listener) => listener());
  const owner = keepOrders
    ? (person ?? (await local.readMeta('me')) ?? (await local.readMeta('owner')))
    : undefined;
  await (owner ? local.clearAllButOrders(owner) : local.clearAll());
}

/** Sends open orders, then loads the lists and the state of the weekend shown. */
export function refresh(): void {
  void flush();
  void refreshLists();
  if (current) void pull(current);
}

/** The weekend shown; its state is loaded now and with every trigger. */
export function watch(weekendId: string | null): void {
  current = weekendId;
  if (weekendId) void pull(weekendId);
}

async function getJson<T>(path: string): Promise<T | null> {
  let response: Response;
  try {
    response = await fetch(path);
  } catch {
    connection(false);
    return null;
  }
  connection(true);
  if (response.status === 401) signedOut();
  return response.ok ? ((await response.json()) as T) : null;
}

async function refreshLists(): Promise<void> {
  const mine = epoch;
  const [persons, weekends] = await Promise.all([
    getJson<{ persons: PersonListItem[] }>('/api/persons'),
    getJson<{ weekends: WeekendSummary[] }>('/api/weekends'),
  ]);
  if (mine !== epoch) return;
  if (persons) {
    set({ persons: persons.persons });
    await local.writeMeta('persons', persons.persons);
  }
  if (weekends) {
    set({ weekends: weekends.weekends });
    await local.writeMeta('weekends', weekends.weekends);
  }
}

/**
 * Loads the state of a weekend if its version moved, and lets the orders carried out up to that
 * version leave the queue: from now on their effect comes with the state of the server.
 */
async function pull(weekendId: string): Promise<void> {
  const mine = epoch;
  const have = state.snapshots.get(weekendId);
  // The state of a weekend also depends on the day; a new day loads it whole. Another stamp of the
  // lists for all weekends, the categories, loads it whole too.
  const since =
    have && have.day === localToday() && complete(have.modules)
      ? `?since=${have.version}&lists=${encodeURIComponent(have.lists ?? '')}`
      : '';
  let response: Response;
  try {
    response = await fetch(`/api/weekends/${weekendId}/snapshot${since}`);
  } catch {
    connection(false);
    return;
  }
  connection(true);
  if (mine !== epoch) return;
  if (response.status === 401) return signedOut();
  if (response.status === 404) {
    const snapshots = new Map(state.snapshots);
    snapshots.delete(weekendId);
    set({ snapshots });
    return local.deleteSnapshot(weekendId);
  }
  if (!response.ok) return;
  const snapshot = (await response.json()) as WeekendSnapshot;
  if (mine !== epoch) return;
  const latest = state.snapshots.get(weekendId);
  if (latest && latest.version > snapshot.version) return;
  const full: local.Stored | null =
    snapshot.weekend && snapshot.modules
      ? {
          weekendId,
          version: snapshot.version,
          ...(snapshot.lists === undefined ? {} : { lists: snapshot.lists }),
          weekend: snapshot.weekend,
          modules: snapshot.modules,
        }
      : null;
  const fresh = full ?? latest;
  if (!fresh) return;
  const settled = state.queue.filter(
    (q) => q.weekendId === weekendId && q.doneAt !== undefined && q.doneAt <= fresh.version,
  );
  set({
    snapshots: new Map(state.snapshots).set(weekendId, { ...fresh, day: localToday() }),
    queue: state.queue.filter((q) => !settled.includes(q)),
  });
  if (full) await local.writeSnapshot(full);
  await local.deleteQueued(settled.map((q) => q.id));
  if (signedIn) {
    // Documents in advance for the weekend just loaded (F10.7); only what this person may keep.
    const mine = signedIn.id;
    const wanted = new Set(
      [...state.snapshots.values()].flatMap((s) => [
        ...documentsOf(s.modules)
          .filter((d) => d.personId === null || d.personId === mine)
          .map((d) => d.sha256),
        ...photoKeysOf(s.modules),
      ]),
    );
    void syncFiles(weekendId, documentsOf(fresh.modules), mine, wanted, state.online);
  }
}

/**
 * Puts an order into the queue of this device and sends it as soon as possible (F10.3). Its version
 * is the one of the local state, or `baseVersion`, such as when a form was opened (F10.10).
 */
export async function enqueue<T extends MutationType>(
  weekendId: string,
  type: T,
  payload: MutationPayloadInput<T>,
  baseVersion?: number,
): Promise<void> {
  // The device counts its entries itself; the order of the UUIDv7 follows its clock (F10.3).
  lastSeq = Math.max(lastSeq, ...state.queue.map((q) => q.seq ?? 0)) + 1;
  const entry = {
    id: uuidv7(),
    seq: lastSeq,
    type,
    baseVersion: baseVersion ?? state.snapshots.get(weekendId)?.version ?? 0,
    payload,
    weekendId,
    waited: !state.online,
  } as local.Queued;
  set({ queue: [...state.queue, entry] });
  await store(entry);
  void flush();
}

/**
 * Sends the open orders one after another; only one run at a time. Without network the browser
 * could not deliver them, and the event `online` sends again (docs/03-arch.md, Sync).
 */
function flush(): Promise<void> {
  if (!navigator.onLine) return Promise.resolve();
  if (flushing) {
    again = true;
    return flushing;
  }
  flushing = send().finally(() => {
    flushing = null;
    if (again) {
      again = false;
      void flush();
    }
  });
  return flushing;
}

function later(): void {
  clearTimeout(retry);
  // Without connection the event `online` sends again; with connection but no answer, a timer.
  if (!navigator.onLine) return;
  retry = setTimeout(() => void flush(), retryDelay);
  retryDelay = Math.min(retryDelay * 2, PERIOD);
}

/** Sends the open entries again at once, after the note that the server fails (F10.3). */
export function retryQueue(): void {
  retryDelay = 2_000;
  void flush();
}

/**
 * One more failure of the server in a row: from `FAILURES_SHOWN` on the app says so and leaves
 * the entries for the next trigger instead of trying again on its own timer (F10.3).
 */
function failed(): void {
  failures++;
  if (failures < FAILURES_SHOWN) return later();
  clearTimeout(retry);
  if (!state.stalled) set({ stalled: true });
}

/** The server answered an order, with success or a refusal: it works again. */
function answered(): void {
  failures = 0;
  if (state.stalled) set({ stalled: false });
}

async function waited(entry: local.Queued): Promise<void> {
  if (entry.waited) return;
  const marked = { ...entry, waited: true };
  set({ queue: state.queue.map((q) => (q.id === entry.id ? marked : q)) });
  await store(marked);
}

/**
 * Reasons the server gives for refusing, as codes of `texts().sync.reasons` (F10.8). The code is
 * stored; the words are looked up when shown, so they follow the language.
 */
const REASONS: Record<string, string> = {
  'The weekend is closed': 'weekendClosed',
  'The expense was deleted': 'expenseDeleted',
  'The payment was deleted': 'paymentDeleted',
  'The settlement has changed': 'settlementChanged',
};

function reasonOf(status: number, { message, reason }: { message?: string; reason?: string }) {
  if (message && REASONS[message]) return REASONS[message];
  if (reason === 'not_a_participant') return 'notParticipant';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'gone';
  if (status === 409) return 'conflict';
  return 'rejected';
}

/** Discards a refused order after the person has seen it (F10.8). */
export async function discardRefused(id: string): Promise<void> {
  set({ refused: state.refused.filter((r) => r.id !== id) });
  await local.deleteRefused(id);
}

async function send(): Promise<void> {
  const mine = epoch;
  let transferred = 0;
  const refused: local.Refused[] = [];
  const touched = new Set<string>();
  for (const entry of state.queue) {
    if (entry.doneAt !== undefined) {
      touched.add(entry.weekendId);
      continue;
    }
    let response: Response;
    try {
      response = await fetch(`/api/weekends/${entry.weekendId}/mutations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: entry.id,
          type: entry.type,
          baseVersion: entry.baseVersion,
          payload: entry.payload,
        }),
      });
    } catch {
      // Broken off: without an answer to the health check there is no reception; with one, the
      // server failed on this order.
      const reached = await serverAnswers();
      if (mine !== epoch) return;
      connection(reached);
      await waited(entry);
      if (reached) failed();
      else later();
      break;
    }
    if (mine !== epoch) return;
    if (response.status === 401) return signedOut();
    if (response.status >= 500) {
      await waited(entry);
      failed();
      break;
    }
    if (response.status === 408 || response.status === 429) {
      await waited(entry);
      later();
      break;
    }
    connection(true);
    answered();
    touched.add(entry.weekendId);
    if (response.ok) {
      // Carried out (or confirmed as a repeat); it leaves the queue with the state of that version.
      const { version } = (await response.json()) as MutationResult;
      set({ queue: state.queue.map((q) => (q.id === entry.id ? { ...q, doneAt: version } : q)) });
      if (entry.waited) transferred++;
    } else {
      // Kept with its reason instead of lost with its content (F10.8).
      const body = (await response.json().catch(() => ({}))) as {
        message?: string;
        reason?: string;
      };
      const reason = reasonOf(response.status, body);
      refused.push({ ...entry, reason, refusedAt: new Date().toISOString() });
    }
  }
  if (refused.length) {
    const ids = new Set(refused.map((r) => r.id));
    set({
      queue: state.queue.filter((q) => !ids.has(q.id)),
      refused: [...state.refused, ...refused],
    });
    await local.refuse(refused);
  }
  await Promise.all([...touched].map((weekendId) => pull(weekendId)));
  notify({ kind: 'transferred', count: transferred });
  notify({ kind: 'refused', count: refused.length });
}
