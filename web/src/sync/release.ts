// A page that stays open across a release (N11, docs/03-arch.md, Sync). The new service worker
// takes over at once and drops the parts of the old build, which the server no longer has either.
// The page then reloads by itself when nothing is lost by it, and a part that fails to load all
// the same asks the person to reload; one that fails for lack of reception says that it needs
// reception instead (docs/03-arch.md, New version).

import { useSyncExternalStore } from 'react';

const STALE = 'hangover:stale';
const UNREACHABLE = 'hangover:unreachable';
/** While a reload waits for an upload or a dialog, it checks again after this time. */
const RETRY_MS = 2_000;
/** A visible or reconnected page asks for a new service worker at most this often. */
const CHECK_EVERY_MS = 3_600_000;
/** «Reload app» waits this long for a new service worker to take over, then reloads anyway. */
const TAKE_OVER_MS = 10_000;

let uploads = 0;
let stale = false;
let unreachable = false;
let listening = false;

/** Marks an upload as running until the returned function is called; a reload waits for it. */
export function holdReload(): () => void {
  uploads += 1;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    uploads -= 1;
  };
}

/** Fields that take typed text; checkboxes, choices and files save at once or hold nothing. */
const TEXT_INPUT =
  /^(text|search|email|number|date|time|datetime-local|month|week|url|tel|password)$/;
const isTextField = (element: unknown): element is HTMLElement =>
  element instanceof HTMLTextAreaElement ||
  (element instanceof HTMLInputElement && TEXT_INPUT.test(element.type)) ||
  (element instanceof HTMLElement && element.isContentEditable);

/** Text fields the person typed into, until they leave the page with their view. */
const typed = new Set<HTMLElement>();

/**
 * Typed text that may not be saved: a text field has the focus, or one the person typed into is
 * still on the page and not empty. Some fields save only with a button, some when left; the app
 * cannot tell which, so any typed field waits for the next change of view.
 */
function unsavedText(): boolean {
  for (const field of typed) {
    const text =
      field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
        ? field.value
        : field.textContent;
    if (!field.isConnected || !text) typed.delete(field);
  }
  return typed.size > 0 || isTextField(document.activeElement);
}

/** Nothing is lost by reloading: no upload runs, no dialog is open and no typed text waits. */
const idle = () => uploads === 0 && !document.querySelector('dialog[open]') && !unsavedText();

/**
 * Reloads once when another service worker takes over a page that one already controlled, as
 * soon as the page is idle. The first worker of a fresh page brings the same build and is skipped.
 */
export function reloadOnNewVersion(container: ServiceWorkerContainer): void {
  // The browser checks for a new worker on page loads and then only after 24 hours; an installed
  // app that stays open for days asks itself when it is seen again or back online.
  let checked = 0;
  const check = () => {
    if (document.visibilityState !== 'visible' || !navigator.onLine) return;
    if (Date.now() - checked < CHECK_EVERY_MS) return;
    // Only a check that went through holds the next one back for an hour.
    void container
      .getRegistration()
      .then((registration) => registration?.update())
      .then(() => {
        checked = Date.now();
      })
      .catch(() => undefined);
  };
  document.addEventListener('visibilitychange', check);
  window.addEventListener('online', check);
  document.addEventListener(
    'input',
    (event) => {
      if (isTextField(event.target)) typed.add(event.target);
    },
    true,
  );
  let controlled = Boolean(container.controller);
  let waiting = false;
  const reload = () => {
    if (!idle()) return false;
    window.location.reload();
    return true;
  };
  container.addEventListener('controllerchange', () => {
    const before = controlled;
    controlled = true;
    if (!before || waiting) return;
    if (reload()) return;
    waiting = true;
    const timer = window.setInterval(() => reload() && window.clearInterval(timer), RETRY_MS);
  });
}

/** A part of the app could not be loaded although the device is online: a newer build replaced it. */
export class StaleBuild extends Error {
  constructor(cause: unknown) {
    super('A part of the app is gone after a release', { cause });
    this.name = 'StaleBuild';
  }
}

/** A part of the app could not be loaded for lack of reception; reloading would not help. */
export class NoReception extends Error {
  constructor(cause: unknown) {
    super('A part of the app needs reception to load', { cause });
    this.name = 'NoReception';
  }
}

/**
 * Asks the server whether it answers at all. A part that fails to load while the server answers is
 * gone after a release; one that fails while nothing answers was out of reach. The browser may
 * report being online without any connection, so its flag alone does not tell.
 */
export async function serverAnswers(): Promise<boolean> {
  try {
    await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return true;
  } catch {
    return false;
  }
}

let probe: ReturnType<typeof setInterval> | undefined;

function markUnreachable(on: boolean) {
  if (!on && probe !== undefined) {
    clearInterval(probe);
    probe = undefined;
  }
  if (unreachable === on) return;
  unreachable = on;
  // While the note shows, the server is asked every 30 s so that it leaves once it answers again.
  if (on && probe === undefined) {
    probe = setInterval(
      () => void serverAnswers().then((ok) => ok && markUnreachable(false)),
      30_000,
    );
  }
  window.dispatchEvent(new Event(UNREACHABLE));
  // Back online, the next attempt may well succeed: the note leaves until it fails again.
  if (on && !listening) {
    listening = true;
    window.addEventListener('online', () => markUnreachable(false));
  }
}

/**
 * Asks the browser for a new service worker and returns it while it installs or waits, null if
 * there is none. Throws if the check fails, without connection or with the server away.
 */
async function newWorker(): Promise<ServiceWorker | null> {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return null;
  await registration.update();
  return registration.installing ?? registration.waiting;
}

function markStale() {
  if (stale) return;
  stale = true;
  window.dispatchEvent(new Event(STALE));
  // The new worker installs while the note shows, so «Reload app» finds it ready.
  void newWorker().catch(() => undefined);
}

/**
 * Reloads the page with the new build (N11). The old worker would answer the reload from its
 * precache, so a new worker takes over first; without one the part was gone for another reason
 * and a plain reload helps, as when the check fails while the server answers. Returns 'offline'
 * and stays if the server does not answer: the browser may report being online without any
 * reception, and the reload would then bring the old build from the precache.
 */
export async function reloadApp(): Promise<'offline' | undefined> {
  if (!navigator.onLine || !(await serverAnswers())) return 'offline';
  let worker: ServiceWorker | null;
  try {
    worker = await newWorker();
  } catch {
    worker = null;
  }
  if (worker) {
    const next = worker;
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, TAKE_OVER_MS);
      navigator.serviceWorker.addEventListener(
        'controllerchange',
        () => {
          window.clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      next.postMessage('skip-waiting');
    });
  }
  window.location.reload();
  return undefined;
}

/**
 * Loads a part of the app with `import()`. If a release removed it, the note to reload shows; if
 * it failed for lack of reception, the note that it needs reception shows instead (N11).
 */
export async function loadPart<T>(load: () => Promise<T>): Promise<T> {
  try {
    const part = await load();
    markUnreachable(false);
    return part;
  } catch (error) {
    // Without connection the part is only out of reach, a reload would not help.
    if (!navigator.onLine || !(await serverAnswers())) {
      markUnreachable(true);
      throw new NoReception(error);
    }
    markStale();
    throw new StaleBuild(error);
  }
}

const subscriber = (name: string) => (change: () => void) => {
  window.addEventListener(name, change);
  return () => window.removeEventListener(name, change);
};
const onStale = subscriber(STALE);
const onUnreachable = subscriber(UNREACHABLE);

/** True once a part of the app failed to load after a release. */
export const useStaleBuild = () => useSyncExternalStore(onStale, () => stale);

/** True while the last part of the app that was asked for could not load for lack of reception. */
export const useUnreachablePart = () => useSyncExternalStore(onUnreachable, () => unreachable);
