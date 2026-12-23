import { useSyncExternalStore } from 'react';

/** Pages are paths; the server answers each page of APP_PAGES with index.html. */
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('popstate', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('popstate', listener);
  };
}

export function usePath(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname);
}

function subscribeHash(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

/** Fragment without `#`; the page of an invitation link carries its secret there. */
export function useHash(): string {
  return useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1));
}

export function navigate(to: string, { replace = false } = {}): void {
  if (to !== window.location.pathname) {
    window.history[replace ? 'replaceState' : 'pushState'](null, '', to);
  }
  window.scrollTo(0, 0);
  listeners.forEach((listener) => listener());
}
