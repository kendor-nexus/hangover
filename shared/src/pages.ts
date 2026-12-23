// Pages of the app, shared by the server, the service worker and the UI. The worker takes
// them through the entry @hangover/shared/pages, so it does not load the whole package.

/** Pages of the app; server and service worker answer only these with the UI (docs/03-arch.md, Sync). */
export const APP_PAGES = [
  '/',
  '/e',
  '/planning',
  '/program',
  '/documents',
  '/expenses',
  '/photos',
  '/weekends',
  '/admin',
  '/more',
  '/devices',
] as const;
export type AppPage = (typeof APP_PAGES)[number];

/** True for the decoded path of a page of the app; the query does not count. */
export function isAppPage(path: string): boolean {
  return (APP_PAGES as readonly string[]).includes(path);
}

/** Decoded path as the router sees it, so `/%61pi/x` is no page either. */
export function decodedPath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
