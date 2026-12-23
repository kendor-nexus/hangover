import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  expect,
  request,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type Route,
} from '@playwright/test';
import {
  adminApi,
  asAdmin,
  BASE_URL,
  contextOptions,
  controlled,
  createTeam,
  day,
  expectPdfDrawn,
  open,
  ROOT,
  sha,
  signIn,
  type Created,
} from './support.ts';

// A page that stays open across a release (N11) and the warning about an old backup (N2b).

const HEIC = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/example.heic'),
);
/** Parts of the build that load with import(): the PDF reader and libheif with its wrapper. */
const PARTS = /\/assets\/(pdf|heic|libheif)[.-][^/]*$/;

/** A PDF with a black square, as a boarding pass has one. */
function squarePdf(): Buffer {
  const content = '0 0 0 rg 100 400 300 300 re f';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const at = body.length;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) body += `${String(at).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

/** Organizer and Anna on a weekend that began today; Anna's boarding pass is due in 12 hours. */
async function team() {
  const api = await adminApi();
  const { organizer, anna, base } = await createTeam(api, {
    ben: false,
    startsOn: day(0),
    endsOn: day(3),
    destination: 'Porto',
  });
  const item = await api.post(`${base}/program/items`, {
    data: {
      kind: 'flight',
      title: 'Rückflug',
      startsAt: new Date(Date.now() + 12 * 3_600_000).toISOString(),
      timeZone: 'Europe/Zurich',
      place: 'Porto OPO nach Basel BSL',
    },
  });
  expect(item.status()).toBe(201);
  const itemId = ((await item.json()) as { items: { id: string }[] }).items[0]!.id;
  const query = new URLSearchParams({ title: 'Bordkarte', personId: anna.person.id });
  const document = await api.post(`${base}/program/items/${itemId}/documents?${query}`, {
    data: squarePdf(),
    headers: { 'content-type': 'application/pdf' },
  });
  expect(document.status()).toBe(201);
  return { organizer, anna, base };
}

const contexts: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map((context) => context.close().catch(() => undefined)));
});

async function device(browser: Browser, info: Parameters<typeof contextOptions>[0], who: Created) {
  const context = await browser.newContext(contextOptions(info));
  contexts.push(context);
  const page = await context.newPage();
  await signIn(page, who.inviteUrl);
  return { context, page };
}

/** Opens the due boarding pass from the overview (F6.8). */
async function openPass(page: Page) {
  await page.locator('.quick').first().click();
  return page.locator('dialog.full-size');
}

test.describe('without service worker, so routes see every request', () => {
  test.use({ serviceWorkers: 'block' });

  test('N11: a page opened before a release offers to reload when a part is gone, without connection says so, then uploads a HEIC photo and opens a PDF', async ({
    browser,
  }, info) => {
    test.setTimeout(120_000);
    const { anna, base } = await team();
    const { context, page } = await device(browser, info, anna);
    await expect(page.locator('.quick')).toHaveCount(1);

    // The release: the server has a new build, the parts of the old one are gone.
    await context.route(PARTS, (route) => route.fulfill({ status: 404, body: 'Not Found' }));
    const viewer = await openPass(page);
    await expect(viewer.getByRole('alert')).toHaveText('Eine neue Version der App ist da.');
    await expect(viewer.getByRole('button', { name: 'App neu laden' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    const note = page.locator('#content .ui-banner', {
      hasText: 'Eine neue Version der App ist da',
    });
    await expect(note).toBeVisible();

    // Without connection the button says so and the page stays as it is.
    await context.setOffline(true);
    await note.getByRole('button', { name: 'App neu laden' }).click();
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'Ohne Empfang lässt sich die App nicht neu laden' }),
    ).toBeVisible();
    await expect(note).toBeVisible();
    await context.setOffline(false);

    // The browser reports a connection, but the server does not answer: the same note, no reload.
    await page.evaluate(() => Object.assign(window, { notReloaded: true }));
    await context.route('**/api/health', (route) => route.abort('internetdisconnected'));
    const asked = page.waitForRequest('**/api/health');
    await note.getByRole('button', { name: 'App neu laden' }).click();
    await asked;
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'Ohne Empfang lässt sich die App nicht neu laden' }),
    ).toBeVisible();
    await expect(note).toBeVisible();
    expect(await page.evaluate(() => 'notReloaded' in window)).toBe(true);
    await context.unroute('**/api/health');

    // A new worker of the release: the reload waits until it took over (simulated, Playwright
    // cannot serve two builds). The steps survive the reload in sessionStorage.
    await page.evaluate(() => {
      const container = navigator.serviceWorker;
      const step = (name: string) =>
        sessionStorage.setItem('steps', `${sessionStorage.getItem('steps') ?? ''}${name};`);
      const worker = {
        postMessage: (message: string) => {
          step(message);
          setTimeout(() => {
            step('took over');
            container.dispatchEvent(new Event('controllerchange'));
          }, 500);
        },
      };
      const registration = {
        update: async () => step('update'),
        installing: worker,
        waiting: null,
      };
      Object.defineProperty(container, 'getRegistration', { value: async () => registration });
    });

    // The person reloads with the button and gets the new build; nothing is missing any more.
    await context.unroute(PARTS);
    await note.getByRole('button', { name: 'App neu laden' }).click();
    await expect(note).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('steps'))).toBe(
      'update;skip-waiting;took over;',
    );
    await expect(page.locator('.quick')).toHaveCount(1);
    await openPass(page);
    await expectPdfDrawn(page);
    await page.keyboard.press('Escape');

    await open(page, info, 'Fotos');
    await page
      .locator('input.file')
      .setInputFiles([{ name: 'IMG_9001.HEIC', mimeType: 'image/heic', buffer: HEIC }]);
    await expect(page.getByTestId('photo-tile')).toHaveCount(1, { timeout: 60_000 });
    const list = (await (await page.request.get(`${base}/photos`)).json()) as {
      photos: { type: string; sha256: string }[];
    };
    expect(list.photos.map((p) => [p.type, p.sha256])).toEqual([['image/heic', sha(HEIC)]]);
  });

  test('N11: a part that fails to load only for lack of reception says so instead of offering a new version', async ({
    browser,
  }, info) => {
    const { anna } = await team();
    const { context, page } = await device(browser, info, anna);
    await expect(page.locator('.quick')).toHaveCount(1);
    // The browser still believes it is online, but nothing gets through: neither the part nor the
    // question whether the server answers (S-7).
    const away = (route: Route) => route.abort('internetdisconnected');
    await context.route(PARTS, away);
    await context.route('**/api/health', away);
    const viewer = await openPass(page);
    await expect(viewer.getByRole('alert')).toHaveText(
      'Das Dokument ist noch nicht auf dem Gerät. Es wird geladen, sobald Empfang da ist.',
    );
    await expect(viewer.getByRole('button', { name: 'App neu laden' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    const note = page.locator('#content .ui-banner', {
      hasText: 'Dieser Teil der App lädt nur mit Empfang.',
    });
    await expect(note).toBeVisible();
    await expect(note.getByRole('button', { name: 'App neu laden' })).toHaveCount(0);
    await expect(
      page.locator('#content .ui-banner', { hasText: 'Eine neue Version der App ist da' }),
    ).toHaveCount(0);
    // Reception is back: the note leaves.
    await context.unroute(PARTS);
    await context.unroute('**/api/health');
    await context.setOffline(true);
    await context.setOffline(false);
    await expect(note).toHaveCount(0);
  });

  test('N11: with connection the button reloads even if the check for a new worker fails', async ({
    browser,
  }, info) => {
    const { anna } = await team();
    const { context, page } = await device(browser, info, anna);
    await expect(page.locator('.quick')).toHaveCount(1);
    await context.route(PARTS, (route) => route.fulfill({ status: 404, body: 'Not Found' }));
    const viewer = await openPass(page);
    await expect(viewer.getByRole('alert')).toHaveText('Eine neue Version der App ist da.');
    await page.keyboard.press('Escape');
    const note = page.locator('#content .ui-banner', {
      hasText: 'Eine neue Version der App ist da',
    });
    await expect(note).toBeVisible();
    // The server is briefly away while the release rolls out: update() fails.
    await page.evaluate(() => {
      const registration = {
        update: async () => {
          throw new TypeError('Failed to update a ServiceWorker');
        },
      };
      Object.defineProperty(navigator.serviceWorker, 'getRegistration', {
        value: async () => registration,
      });
    });
    await context.unroute(PARTS);
    await note.getByRole('button', { name: 'App neu laden' }).click();
    await expect(note).toHaveCount(0);
    await expect(page.locator('.quick')).toHaveCount(1);
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'Ohne Empfang lässt sich die App nicht neu laden' }),
    ).toHaveCount(0);
    // A new page: the replaced registration of the old one is gone.
    expect(
      await page.evaluate(() =>
        Object.prototype.hasOwnProperty.call(navigator.serviceWorker, 'getRegistration'),
      ),
    ).toBe(false);
  });

  test('N11: an upload of a HEIC photo that finds libheif gone names the reason and offers to reload', async ({
    browser,
  }, info) => {
    const { anna } = await team();
    const { context, page } = await device(browser, info, anna);
    await open(page, info, 'Fotos');
    // Where the browser reads HEIC itself, libheif is never asked for.
    const decodesHeic = await page.evaluate(
      async (bytes) => {
        try {
          await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/heic' }));
          return true;
        } catch {
          return false;
        }
      },
      [...HEIC],
    );
    test.skip(decodesHeic, 'this browser reads HEIC without libheif');
    await context.route(PARTS, (route) => route.fulfill({ status: 404, body: 'Not Found' }));
    await page
      .locator('input.file')
      .setInputFiles([{ name: 'IMG_9002.HEIC', mimeType: 'image/heic', buffer: HEIC }]);
    await expect(page.locator('#content')).toContainText(
      'IMG_9002.HEIC: Eine neue Version der App ist da, bitte die App neu laden.',
    );
    await expect(
      page.locator('#content .ui-banner').getByRole('button', { name: 'App neu laden' }),
    ).toBeVisible();
    await expect(page.getByTestId('photo-tile')).toHaveCount(0);
  });

  test('N2b: the administrator sees a warning on the admin page when the last backup is old, missing or unknown, organizers never', async ({
    browser,
  }, info) => {
    const { organizer } = await team();
    const context = await browser.newContext(contextOptions(info));
    contexts.push(context);
    await asAdmin(context);
    const page = await context.newPage();
    const backupOf = (on: string, stale: boolean) => ({
      name: `hangover-${on}.db`,
      day: on,
      size: 4096,
      createdAt: `${on}T02:30:00.000Z`,
      stale,
    });
    const answer = { current: backupOf('2026-12-10', true) as object | null | 'error' };
    await context.route('**/api/backup', (route) =>
      answer.current === 'error'
        ? route.fulfill({ status: 500, json: { error: 'internal' } })
        : answer.current
          ? route.fulfill({ json: answer.current })
          : route.fulfill({ status: 404, json: { error: 'not_found' } }),
    );
    const note = page.getByTestId('backup-note');

    await page.goto('/admin');
    await expect(note).toHaveText(
      'Die letzte Sicherung ist vom 10.12.2026 und damit älter als zwei Tage.',
    );
    answer.current = null;
    await page.reload();
    await expect(note).toHaveText('Es gibt noch keine Sicherung der Daten.');
    // An error of the server does not hide the warning.
    answer.current = 'error';
    await page.reload();
    await expect(note).toHaveText(
      'Der Stand der Sicherung liess sich nicht abfragen. Bitte auf dem Server nachsehen.',
    );
    answer.current = backupOf(day(0), false);
    const answered = page.waitForResponse('**/api/backup');
    await page.reload();
    await answered;
    await expect(page.locator('#content').getByText('Personen und Einladungen')).toBeVisible();
    await expect(note).toHaveCount(0);

    // An organizer does not ask and sees nothing.
    const { context: orgaContext, page: orga } = await device(browser, info, organizer);
    const asked: string[] = [];
    orga.on('request', (r) => r.url().endsWith('/api/backup') && asked.push(r.url()));
    await orgaContext.route('**/api/backup', (route) =>
      route.fulfill({ json: backupOf('2026-12-10', true) }),
    );
    await open(orga, info, 'Verwaltung');
    await expect(orga.locator('#content').getByText('Terminfindung')).toBeVisible();
    await expect(orga.getByTestId('backup-note')).toHaveCount(0);
    expect(asked).toEqual([]);
  });
});

test('N11: when a new service worker takes over, the page reloads at once if idle, else after the dialog closes', async ({
  browser,
}, info) => {
  const { anna } = await team();
  const { page } = await device(browser, info, anna);
  test.skip(!(await controlled(page)), 'no service worker in this browser');
  const mark = () => page.evaluate(() => ((window as unknown as { old: boolean }).old = true));
  const marked = () => page.evaluate(() => (window as unknown as { old?: boolean }).old === true);
  // What the browser does when the worker of the new build claims the page.
  const takeOver = () =>
    page.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')));

  await mark();
  let loaded = page.waitForEvent('load');
  await takeOver();
  await loaded;
  expect(await marked()).toBe(false);
  await expect(page.locator('.ui-app')).toBeVisible();

  // With a dialog open nothing is lost: the reload waits until it is closed.
  await page.getByRole('button', { name: 'Weekend wechseln' }).filter({ visible: true }).click();
  await expect(page.locator('dialog[open]')).toBeVisible();
  await mark();
  await takeOver();
  await page.waitForTimeout(3_000);
  expect(await marked()).toBe(true);
  loaded = page.waitForEvent('load');
  await page.keyboard.press('Escape');
  await loaded;
  expect(await marked()).toBe(false);
});

test('N11: a page that becomes visible asks for a new service worker, at most once an hour', async ({
  browser,
}, info) => {
  const { anna } = await team();
  const { page } = await device(browser, info, anna);
  test.skip(!(await controlled(page)), 'no service worker in this browser');
  // Playwright cannot route the worker script, so the check is counted instead of answered.
  const checks = await page.evaluate(async () => {
    let count = 0;
    const update = ServiceWorkerRegistration.prototype.update;
    ServiceWorkerRegistration.prototype.update = function (this: ServiceWorkerRegistration) {
      count += 1;
      return update.call(this);
    };
    const seen = async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((resolve) => setTimeout(resolve, 500));
      return count;
    };
    return [await seen(), await seen()];
  });
  expect(checks).toEqual([1, 1]);
});

/** How the current document came: `reload` after location.reload(), else `navigate`. */
const howLoaded = (page: Page) =>
  page.evaluate(
    () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).type,
  );

test('N11: the first service worker of a fresh page takes over without a reload', async ({
  browser,
}, info) => {
  const { anna } = await team();
  const { page } = await device(browser, info, anna);
  test.skip(!(await controlled(page)), 'no service worker in this browser');
  await page.waitForTimeout(3_000);
  expect(await howLoaded(page)).not.toBe('reload');
  await expect(page.locator('.ui-app')).toBeVisible();
});

test('N11: typed text outside a dialog holds the reload back until the view changes', async ({
  browser,
}, info) => {
  const { organizer } = await team();
  const { page } = await device(browser, info, organizer);
  test.skip(!(await controlled(page)), 'no service worker in this browser');
  await open(page, info, 'Verwaltung');
  const title = page.getByRole('textbox', { name: 'Titel' });
  await title.fill('Porto mit Bemerkung');
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')));
  // The field has the focus: nothing happens.
  await page.waitForTimeout(3_000);
  expect(await howLoaded(page)).not.toBe('reload');
  // Left, the typed text still stands in the field: the reload waits for the next view.
  await page.locator('#content').getByText('Ablauf', { exact: true }).click();
  await page.waitForTimeout(3_000);
  expect(await howLoaded(page)).not.toBe('reload');
  await expect(title).toHaveValue('Porto mit Bemerkung');
  const loaded = page.waitForEvent('load');
  await open(page, info, 'Übersicht');
  await loaded;
  expect(await howLoaded(page)).toBe('reload');
  await expect(page).toHaveURL(/\/$/);
});

/** A PNG of one pixel, enough for an own picture of a destination. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

test('N11: uploading an own picture of a destination holds the reload back and empties the file field', async ({
  browser,
}, info) => {
  const { organizer, base } = await createTeam(await adminApi(), {
    startsOn: day(200),
    endsOn: day(203),
    confirmed: true,
  });
  // The organizer's preview of the shortlist, set in her name with her invitation link.
  const api = await request.newContext({ baseURL: BASE_URL });
  const token = new URL(organizer.inviteUrl).hash.slice(1);
  expect((await api.post('/api/auth/invite/session', { data: { token } })).ok()).toBe(true);
  const reference = JSON.parse(
    readFileSync(path.join(ROOT, 'shared/fixtures/shortlist-2027.json'), 'utf8'),
  ) as { destinations: unknown[] };
  const preview = await api.put(`${base}/shortlist/preview`, {
    data: { destinations: reference.destinations.slice(0, 2) },
  });
  expect(preview.ok()).toBe(true);
  await api.dispose();

  const { context, page } = await device(browser, info, organizer);
  test.skip(!(await controlled(page)), 'no service worker in this browser');
  // Holding the upload needs a route; WebKit routes do not see requests that pass the service
  // worker, so Chromium carries this test.
  test.skip(info.project.name.startsWith('webkit'), 'routes miss service worker requests');
  const mark = () => page.evaluate(() => ((window as unknown as { old: boolean }).old = true));
  const marked = () => page.evaluate(() => (window as unknown as { old?: boolean }).old === true);
  await open(page, info, 'Planung');
  await page.getByRole('tab', { name: 'Ziel' }).click();
  await page.getByRole('button', { name: 'Budapest: Angaben und Bild ändern' }).click();
  const dialog = page.getByRole('dialog');
  const field = dialog.getByLabel('Eigenes Bild', { exact: true });
  const picture = { name: 'eigen.png', mimeType: 'image/png', buffer: PNG };

  // The picture goes up, and the field is empty again, so the same file can be chosen once more.
  await field.setInputFiles(picture);
  await expect(dialog.getByRole('button', { name: /^Bild Eigenes Bild/ }).first()).toBeVisible();
  await expect(field).toHaveValue('');

  // The next upload hangs on the way; the dialog is closed meanwhile.
  let arrived!: () => void;
  const arriving = new Promise<void>((resolve) => (arrived = resolve));
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await context.route('**/images', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    arrived();
    await held;
    await route.continue();
  });
  await field.setInputFiles(picture);
  await arriving;
  await expect(field).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  // A new version takes over: the page waits for the upload, then reloads by itself.
  await mark();
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')));
  await page.waitForTimeout(3_000);
  expect(await marked()).toBe(true);
  const loaded = page.waitForEvent('load');
  release();
  await loaded;
  expect(await marked()).toBe(false);
});
