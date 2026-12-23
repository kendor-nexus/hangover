/// <reference lib="webworker" />
// Service worker of the built app (docs/03-arch.md, Sync), bundled on its own by vite.config.ts.
import { decodedPath, isAppPage } from '@hangover/shared/pages';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope;
/** Every file of the build with the hash of its content, filled in by vite.config.ts. */
declare const __PRECACHE__: { url: string; revision: string }[];
/** Files of the PDF reader: not precached, so the worker starts at once, but kept in the background. */
declare const __READER__: { url: string; revision: string }[];

// The UI stays on the device, so the app opens without connection.
precacheAndRoute(__PRECACHE__);
cleanupOutdatedCaches();

// Only the pages of the app are answered by index.html, as on the server (APP_PAGES in
// shared/src/pages.ts); everything else, API, MCP, files and pages beside the app, goes to the
// network. Nothing else is handled here, so no answer of the API is ever kept. Like the server it
// looks at the decoded path alone, without the query.
const appPage = createHandlerBoundToURL('/index.html');

registerRoute(
  ({ request, url }) => request.mode === 'navigate' && isAppPage(decodedPath(url.pathname)),
  appPage,
);

// The PDF reader is large. It does not hold up the start of this worker and is kept only for
// devices that hold documents: the app asks for it with a message once a weekend has some (F10.7).
// An earlier copy is brought up to date whenever the worker starts.
const READER_CACHE = 'hangover-reader';
const readerUrls = new Set(__READER__.map((file) => file.url));

async function keepReader(): Promise<void> {
  const cache = await caches.open(READER_CACHE);
  for (const request of await cache.keys()) {
    if (!readerUrls.has(new URL(request.url).pathname)) await cache.delete(request);
  }
  const have = new Set((await cache.keys()).map((request) => new URL(request.url).pathname));
  for (const url of readerUrls) {
    if (!have.has(url)) await cache.add(url).catch(() => undefined);
  }
}
void caches.has(READER_CACHE).then((kept) => (kept ? keepReader() : undefined));
self.addEventListener('message', (event) => {
  if (event.data === 'keep-reader') event.waitUntil(keepReader());
  // «Reload app» lets a waiting worker of a new build take over (N11).
  if (event.data === 'skip-waiting') void self.skipWaiting();
});

registerRoute(
  ({ url }) => readerUrls.has(url.pathname),
  async ({ request }) => {
    const cache = await caches.open(READER_CACHE);
    const kept = await cache.match(request);
    if (kept) return kept;
    const response = await fetch(request);
    if (response.ok) void cache.put(request, response.clone());
    return response;
  },
);

// A new version takes over at once and controls the open pages as soon as it is active; they
// reload when idle (N11, web/src/sync/release.ts).
void self.skipWaiting();
self.addEventListener('activate', () => self.clients.claim());
