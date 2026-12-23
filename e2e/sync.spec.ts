import { expect, request, test, type Page, type TestInfo } from '@playwright/test';
import {
  adminApi,
  BASE_URL,
  connected,
  controlled,
  createTeam,
  day,
  frameAction,
  isPhone,
  open,
  rects,
  signIn,
} from './support.ts';

type Json = Record<string, unknown>;

/** Organizer and participant of a weekend; with date the responses are open, else the poll. */
async function team(dated: boolean) {
  const api = await adminApi();
  const { organizer, anna, weekend, base } = await createTeam(api, {
    ben: false,
    startsOn: dated ? '2031-09-18' : null,
    endsOn: dated ? '2031-09-21' : null,
  });
  const version = async () => ((await (await api.get(base)).json()) as { version: number }).version;
  return { api, organizer, anna, weekend, base, version };
}

const entry = (page: Page, title: string) =>
  page.locator('#content .list > li').filter({ hasText: title });
/** Number of open entries on the app mark: title bar on the phone, side bar on the desktop. */
const openMark = (page: Page, info: TestInfo) =>
  page.locator(
    isPhone(info) ? '.ui-mobilebar .badge-count__number' : '.ui-side .badge-count__number',
  );

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** The list of expenses; on the phone behind its tab. */
async function expensesOf(page: Page, info: TestInfo) {
  await open(page, info, 'Ausgaben');
  const tab = page.getByRole('tab', { name: 'Ausgaben', exact: true });
  if (await tab.count()) await tab.click();
}

/** Form of a new expense with title and amount, shared by all. */
async function newExpense(page: Page, title: string, amount: string) {
  await page.getByRole('button', { name: 'Neue Ausgabe' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Neue Ausgabe' });
  await dialog.getByLabel('Titel').fill(title);
  await dialog.getByLabel('Betrag', { exact: true }).fill(amount);
  await dialog.getByLabel('Betrag', { exact: true }).press('Enter');
  return dialog;
}

/** Number of records in each store of the local state (IndexedDB of the app). */
const storeCounts = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Record<string, number>>((resolve, reject) => {
        const request = indexedDB.open('hangover');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const names = [...db.objectStoreNames];
          const tx = db.transaction(names);
          const counts: Record<string, number> = {};
          for (const name of names) {
            const count = tx.objectStore(name).count();
            count.onsuccess = () => (counts[name] = count.result);
          }
          tx.oncomplete = () => {
            db.close();
            resolve(counts);
          };
        };
      }),
  );

type Stored = { id: string; seq?: number; payload: { title?: string } };

/** Entries of the queue on the device; with `strip` the one of that title loses its sequence number. */
const queueOnDevice = (page: Page, strip?: string) =>
  page.evaluate(
    (title) =>
      new Promise<Stored[]>((resolve, reject) => {
        const request = indexedDB.open('hangover');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('queue', 'readwrite');
          const all = tx.objectStore('queue').getAll();
          all.onsuccess = () => {
            const entries = all.result as Stored[];
            for (const entry of entries) {
              if (entry.payload.title !== title) continue;
              delete entry.seq;
              tx.objectStore('queue').put(entry);
            }
            tx.oncomplete = () => {
              db.close();
              resolve(entries);
            };
          };
        };
      }),
    strip,
  );

/** Titles of the expenses on the server. */
const titlesOn = async (api: Awaited<ReturnType<typeof team>>) =>
  ((await (await api.api.get(`${api.base}/expenses`)).json()) as { expenses: Json[] }).expenses
    .map((e) => e.title as string)
    .sort();

/** Expense entered through the API by the administrator. */
async function seedExpense(api: Awaited<ReturnType<typeof team>>, title: string) {
  const response = await api.api.put(`${api.base}/expenses/items/${crypto.randomUUID()}`, {
    data: {
      title,
      date: '2031-01-05',
      amount: 12_000,
      currency: 'CHF',
      payers: [{ personId: api.organizer.person.id }],
      shares: [{ personId: api.organizer.person.id }, { personId: api.anna.person.id }],
    },
  });
  expect(response.status()).toBe(200);
}

test('F10.1 to F10.3: an expense with receipt without connection is transferred once', async ({
  page,
  context,
}, info) => {
  const t = await team(true);
  const { api, anna, base, version } = t;
  await seedExpense(t, 'Fondue');
  await signIn(page, anna.inviteUrl);
  await expensesOf(page, info);
  await expect(entry(page, 'Fondue')).toBeVisible();
  // The service worker takes over first, so going offline hits a settled page.
  const sw = await controlled(page);
  const before = await version();

  await connected(context, false);
  await expect(page.locator('.offline-bar')).toContainText('Keine Verbindung');
  const dialog = await newExpense(page, 'Taxi', '48');
  await dialog.getByLabel('Beleg aufnehmen').setInputFiles({
    name: 'beleg.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await expect(dialog.locator('.receipts img')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status')).toHaveText('Auf dem Gerät gespeichert');
  await expect(entry(page, 'Taxi')).toContainText('noch nicht übertragen');
  await expect(entry(page, 'Taxi')).toContainText('Beleg');
  await expect(openMark(page, info)).toHaveText('2');
  const server = async () =>
    ((await (await api.get(`${base}/expenses`)).json()) as { expenses: Json[] }).expenses;
  expect(await server()).toHaveLength(1);
  expect(await version()).toBe(before);
  if (sw) {
    // Closed and opened again without connection: last state and open entries are on the device.
    await page.reload();
    await expensesOf(page, info);
    await expect(entry(page, 'Fondue')).toBeVisible();
    await expect(entry(page, 'Taxi')).toContainText('noch nicht übertragen');
    await expect(openMark(page, info)).toHaveText('2');
    await entry(page, 'Taxi').click();
    await expect(page.getByRole('dialog').locator('.receipts img')).toHaveJSProperty(
      'complete',
      true,
    );
    await page.getByRole('dialog').getByRole('button', { name: 'Abbrechen' }).click();
  }

  const sent = page.waitForRequest((r) => r.url().endsWith('/mutations') && r.method() === 'POST');
  await connected(context, true);
  const order = (await sent).postDataJSON() as Json;
  await expect(page.getByRole('status')).toHaveText('2 Einträge übertragen');
  await expect(entry(page, 'Taxi')).not.toContainText('noch nicht übertragen');
  await expect(openMark(page, info)).toHaveCount(0);
  await expect(page.locator('.offline-bar')).toHaveCount(0);
  const taxi = (await server()).find((e) => e.title === 'Taxi')!;
  expect(taxi.receipts).toHaveLength(1);
  expect(await version()).toBe(before + 2);

  // The same order once more, as after a lost confirmation: confirmed, nothing changes.
  const again = await page.request.post(`${base}/mutations`, { data: order });
  expect(await again.json()).toEqual({ id: order.id, version: before + 2, duplicate: true });
  expect(await version()).toBe(before + 2);
  expect(await server()).toHaveLength(2);
});

// Playwright intercepts requests that pass a service worker in Chromium only; it plays no part here.
test.describe('without service worker', () => {
  test.use({ serviceWorkers: 'block' });

  test('F10.3: an expense whose confirmation got lost counts once', async ({
    page,
    context,
  }, info) => {
    const { api, anna, base, version } = await team(false);
    await signIn(page, anna.inviteUrl);
    await expensesOf(page, info);
    const before = await version();

    // The server carries out the first sending, but its answer never arrives.
    const sendings: string[] = [];
    await context.route('**/api/weekends/*/mutations', async (route) => {
      sendings.push(route.request().postData() ?? '');
      if (sendings.length > 1) return route.continue();
      await route.fetch();
      await route.abort('internetdisconnected');
    });
    const dialog = await newExpense(page, 'Taxi', '48');
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('status')).toHaveText('1 Eintrag übertragen', { timeout: 15_000 });
    await expect(entry(page, 'Taxi')).not.toContainText('noch nicht übertragen');

    expect(sendings).toHaveLength(2);
    expect(sendings[1]).toBe(sendings[0]);
    expect(await version()).toBe(before + 1);
    const expenses = ((await (await api.get(`${base}/expenses`)).json()) as { expenses: Json[] })
      .expenses;
    expect(expenses.map((e) => e.title)).toEqual(['Taxi']);
  });

  test('F10.3: after three server errors in a row the app says so, keeps the entry and sends it on «Erneut versuchen»', async ({
    page,
    context,
  }, info) => {
    const t = await team(true);
    await signIn(page, t.anna.inviteUrl);
    await expensesOf(page, info);
    let attempts = 0;
    await context.route('**/api/weekends/*/mutations', (route) => {
      attempts++;
      return route.fulfill({ status: 500, json: { error: 'internal' } });
    });
    await (await newExpense(page, 'Taxi', '48')).getByRole('button', { name: 'Speichern' }).click();
    const note = page.locator('#content .ui-banner', {
      hasText: 'Der Server ist mehrmals hintereinander gescheitert.',
    });
    await expect(note).toContainText('1 Eintrag bleibt auf dem Gerät und wird später übertragen.', {
      timeout: 20_000,
    });
    expect(attempts).toBe(3);
    await expect(entry(page, 'Taxi')).toContainText('noch nicht übertragen');
    await expect(openMark(page, info)).toHaveText('1');
    expect(await titlesOn(t)).toEqual([]);

    // The server works again: «Erneut versuchen» sends the kept entry once.
    await context.unroute('**/api/weekends/*/mutations');
    await note.getByRole('button', { name: 'Erneut versuchen' }).click();
    await expect(page.getByRole('status')).toHaveText('1 Eintrag übertragen');
    await expect(note).toHaveCount(0);
    await expect(openMark(page, info)).toHaveCount(0);
    expect(await titlesOn(t)).toEqual(['Taxi']);
  });

  test('F10.3, F10.8: signing out also names the refused entries that are lost', async ({
    page,
    context,
  }, info) => {
    const { anna } = await team(true);
    await signIn(page, anna.inviteUrl);
    await expensesOf(page, info);
    await context.route('**/api/weekends/*/mutations', (route) =>
      route.fulfill({
        status: 409,
        json: { error: 'conflict', message: 'The weekend is closed' },
      }),
    );
    await (await newExpense(page, 'Taxi', '48')).getByRole('button', { name: 'Speichern' }).click();
    await expect(
      page.locator('#content .ui-banner', { hasText: '1 Eintrag wurde nicht übernommen.' }),
    ).toBeVisible();
    await context.unroute('**/api/weekends/*/mutations');

    await frameAction(page, info, 'Abmelden', 'Auf diesem Gerät abmelden');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(
      '1 abgelehnter Eintrag wird noch angezeigt und geht ebenfalls verloren.',
    );
    await expect(dialog).not.toContainText('nicht übertragen');
    await dialog.getByRole('button', { name: 'Abmelden', exact: true }).click();
    await expect(page.locator('.ui-app')).toHaveCount(0);
    await expect.poll(() => storeCounts(page)).toMatchObject({ queue: 0, refused: 0 });
  });

  test('F10.3: the sign-in of another person deletes the state and the open entries on the device', async ({
    page,
    context,
  }, info) => {
    const api = await adminApi();
    const t = await createTeam(api, { startsOn: '2031-09-18', endsOn: '2031-09-21' });
    await signIn(page, t.anna.inviteUrl);
    await expensesOf(page, info);
    // The server never gets the entry: it stays open on the device.
    await context.route('**/api/weekends/*/mutations', (route) =>
      route.abort('internetdisconnected'),
    );
    await (await newExpense(page, 'Taxi', '48')).getByRole('button', { name: 'Speichern' }).click();
    await expect(entry(page, 'Taxi')).toContainText('noch nicht übertragen');
    await expect.poll(async () => (await storeCounts(page)).queue).toBe(1);

    // Ben signs in on the same device: nothing of Anna stays, her entry neither.
    await signIn(page, t.ben.inviteUrl);
    await expensesOf(page, info);
    await expect(openMark(page, info)).toHaveCount(0);
    await expect(entry(page, 'Taxi')).toHaveCount(0);
    await expect.poll(async () => (await storeCounts(page)).queue).toBe(0);
    await context.unroute('**/api/weekends/*/mutations');
    const me = await page.evaluate(
      () =>
        new Promise<string>((resolve, reject) => {
          const request = indexedDB.open('hangover');
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const get = request.result.transaction('meta').objectStore('meta').get('me');
            get.onsuccess = () => resolve((get.result as { name: string }).name);
          };
        }),
    );
    expect(me).toBe(t.ben.person.name);
    await page.waitForLoadState('networkidle');
    const expenses = ((await (await api.get(`${t.base}/expenses`)).json()) as { expenses: Json[] })
      .expenses;
    expect(expenses).toEqual([]);
  });
});

test('F10.3: the queue sends in the order the entries were made, also after the clock went back, and sends entries of the previous version', async ({
  page,
  context,
}, info) => {
  const t = await team(true);
  await signIn(page, t.anna.inviteUrl);
  await expensesOf(page, info);
  test.skip(!(await controlled(page)), 'Reopening without connection needs the service worker');
  await connected(context, false);
  const save = async (title: string) => {
    await (await newExpense(page, title, '10')).getByRole('button', { name: 'Speichern' }).click();
    await expect(entry(page, title)).toContainText('noch nicht übertragen');
  };
  await save('Alt');
  // Stored as the previous version did it: without sequence number.
  await queueOnDevice(page, 'Alt');
  await save('Erste');
  // The clock of the device goes back an hour, so the next ID sorts before the earlier ones.
  await page.evaluate(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() - 3_600_000;
  });
  await save('Zweite');
  const stored = new Map((await queueOnDevice(page)).map((e) => [e.payload.title, e]));
  expect(stored.get('Alt')!.seq).toBeUndefined();
  expect(stored.get('Zweite')!.id < stored.get('Erste')!.id, 'IDs follow the clock').toBe(true);

  // Closed and opened again: the queue comes from the device, in the order of making.
  await page.reload();
  await expensesOf(page, info);
  await expect(openMark(page, info)).toHaveText('3');
  const sent: string[] = [];
  page.on('request', (request) => {
    if (!request.url().endsWith('/mutations') || request.method() !== 'POST') return;
    const title = (request.postDataJSON() as Stored).payload.title!;
    if (sent.at(-1) !== title) sent.push(title);
  });
  await connected(context, true);
  await expect(page.getByRole('status')).toHaveText('3 Einträge übertragen');
  expect(sent).toEqual(['Alt', 'Erste', 'Zweite']);
  expect(await titlesOn(t)).toEqual(['Alt', 'Erste', 'Zweite']);
});

test('F10.6, F7.6: an expense in euros entered without connection gets the rate of the day once reception returns', async ({
  page,
  context,
}, info) => {
  const t = await team(true);
  await signIn(page, t.organizer.inviteUrl);
  await expensesOf(page, info);
  await controlled(page);

  await connected(context, false);
  const dialog = await newExpense(page, 'Hotel', '186.50');
  await dialog.getByLabel('Währung').selectOption('EUR');
  await expect(
    dialog.getByText('Noch kein Kurs. Umgerechnet wird, sobald wieder Empfang da ist.'),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status')).toHaveText('Auf dem Gerät gespeichert');
  await expect(entry(page, 'Hotel')).toContainText('noch nicht übertragen');

  // The fake: 0.9350 on the first of a month, 0.0001 more each day; the expense is from today.
  const rate = 935_000_000 + (Number(day(0).slice(8, 10)) - 1) * 100_000;
  const francs = `${(Math.round((18_650 * rate) / 1e9) / 100).toFixed(2)} CHF`;
  await connected(context, true);
  await expect(page.getByRole('status')).toHaveText('1 Eintrag übertragen');
  await expect(entry(page, 'Hotel')).toContainText(francs);
  await expect(entry(page, 'Hotel')).toContainText('186.50 EUR');
  const { rates } = (await (await t.api.get(`${t.base}/expenses`)).json()) as { rates: Json[] };
  expect(rates).toEqual([{ currency: 'EUR', rateBillionths: rate, date: day(0) }]);
});

test('N7: manifest, icons and the app on the home screen without browser bar', async ({
  page,
  browserName,
}, info) => {
  const { anna } = await team(true);
  await signIn(page, anna.inviteUrl);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest',
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    'href',
    '/apple-touch-icon.png',
  );
  const manifest = (await (await page.request.get('/manifest.webmanifest')).json()) as {
    display: string;
    start_url: string;
    icons: { src: string; sizes: string; purpose?: string }[];
  };
  expect([manifest.display, manifest.start_url]).toEqual(['standalone', '/']);
  const icons = [...manifest.icons, { src: '/apple-touch-icon.png', sizes: '180x180' }];
  expect(icons.map((i) => i.sizes)).toEqual(['192x192', '512x512', '512x512', '180x180']);
  expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
  for (const icon of icons) {
    const response = await page.request.get(icon.src);
    expect(response.headers()['content-type']).toBe('image/png');
    const png = await response.body();
    // Width and height stand in the IHDR chunk of every PNG.
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes);
  }

  if (browserName === 'chromium') {
    // Chromium offers to install the app only if manifest, icons and service worker fit.
    expect(await controlled(page)).toBe(true);
    const cdp = await page.context().newCDPSession(page);
    await expect
      .poll(async () => {
        const result = (await cdp.send('Page.getInstallabilityErrors')) as {
          installabilityErrors: { errorId: string }[];
        };
        return result.installabilityErrors.map((e) => e.errorId);
      })
      .toEqual([]);
  }

  if (isPhone(info)) {
    // Hint where each platform puts the app on the home screen (UI draft, More).
    await open(page, info, 'Mehr');
    await page.getByRole('button', { name: 'Auf dem Home-Bildschirm ablegen' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('iPhone und iPad');
    await expect(dialog).toContainText('Android');
    await expect(dialog).toContainText('Mac und Windows');
  }
});

test('service worker: only pages of the app stay on the device, everything else goes to the network', async ({
  page,
  context,
}, info) => {
  const { anna } = await team(true);
  await signIn(page, anna.inviteUrl);
  await expensesOf(page, info);
  test.skip(!(await controlled(page)), 'This browser runs no service worker here');

  // Online the server answers: a file or a page beside the app is no page of the app, /mcp asks for a key
  // (docs/03-arch.md), also when a link carries a query or a fragment, as chats and social
  // networks append them.
  const paths = [
    '/picture.jpg',
    '/elsewhere',
    '/elsewhere?fbclid=a#x',
    '/mcp',
    '/api/nothing',
    '/api/nothing/',
    '/picture.jpg?v=2',
    '/%6Dcp?x=1',
    '/mcp?fbclid=a',
    '/mcp?utm_source=chat#x',
    '/mcp?x=1',
    '/mcp#x',
    '/api/nothing?x=1',
  ];
  for (const path of paths) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(
      /^\/mcp([?#]|$)/.test(decodeURIComponent(path)) ? 401 : 404,
    );
    expect(response?.fromServiceWorker(), path).toBe(false);
    expect(await response?.text(), path).not.toContain('id="root"');
  }

  // Without connection the app opens from the device, the three paths fail.
  await connected(context, false);
  await page.goto('/planning');
  await expect(page.locator('.ui-app')).toBeVisible();
  await expect(page.locator('.offline-bar')).toBeVisible();
  for (const path of [...paths, '/picture.png', '/api/health', '/api/health?x=1']) {
    await expect(page.goto(path), path).rejects.toThrow();
  }
  await connected(context, true);

  // The cache holds the built UI only, no answer of the API.
  await page.goto('/');
  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
    }
    return urls;
  });
  expect(cached.length).toBeGreaterThan(0);
  expect(cached.filter((url) => /\/(api|mcp)(\/|$)/.test(new URL(url).pathname))).toEqual([]);
});

test('F10.3: signing out needs reception, warns of open entries and deletes the local state', async ({
  page,
  context,
}, info) => {
  const { anna } = await team(true);
  await signIn(page, anna.inviteUrl);
  await expensesOf(page, info);
  const stored = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve, reject) => {
          const request = indexedDB.open('hangover');
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const names = [...db.objectStoreNames];
            if (names.length === 0) return resolve(0);
            const tx = db.transaction(names);
            let total = 0;
            for (const name of names) {
              const count = tx.objectStore(name).count();
              count.onsuccess = () => (total += count.result);
            }
            tx.oncomplete = () => {
              db.close();
              resolve(total);
            };
          };
        }),
    );
  await expect.poll(stored).toBeGreaterThan(2);
  await controlled(page);

  await connected(context, false);
  await (await newExpense(page, 'Taxi', '48')).getByRole('button', { name: 'Speichern' }).click();
  await expect(openMark(page, info)).toHaveText('1');
  await frameAction(page, info, 'Abmelden', 'Auf diesem Gerät abmelden');
  await expect(page.getByRole('dialog')).toContainText(
    '1 Eintrag ist noch nicht übertragen und geht dabei verloren.',
  );
  // Without reception signing out is not possible, and the dialog says why.
  await expect(page.getByRole('dialog')).toContainText('Abmelden braucht Empfang.');
  await expect(
    page.getByRole('dialog').getByRole('button', { name: 'Abmelden', exact: true }),
  ).toBeDisabled();
  await page.getByRole('dialog').getByRole('button', { name: 'Abbrechen' }).click();
  await connected(context, true);
  await expect(page.getByRole('status')).toHaveText('1 Eintrag übertragen');

  await frameAction(page, info, 'Abmelden', 'Auf diesem Gerät abmelden');
  await expect(page.getByRole('dialog')).not.toContainText('nicht übertragen');
  await expect(page.getByRole('dialog')).not.toContainText('braucht Empfang');
  await page.getByRole('dialog').getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.locator('.ui-app')).toHaveCount(0);
  await expect.poll(stored).toBe(0);
});

test('F10.3, F1.4: a replaced link signs the device out, its open entry waits for the person', async ({
  page,
  context,
}, info) => {
  const { api, anna, base } = await team(true);
  await signIn(page, anna.inviteUrl);
  await expensesOf(page, info);
  await controlled(page);
  const stores = () =>
    page.evaluate(
      () =>
        new Promise<Record<string, number>>((resolve, reject) => {
          const request = indexedDB.open('hangover');
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const names = [...db.objectStoreNames];
            const tx = db.transaction(names);
            const counts: Record<string, number> = {};
            for (const name of names) {
              const count = tx.objectStore(name).count();
              count.onsuccess = () => (counts[name] = count.result);
            }
            tx.oncomplete = () => {
              db.close();
              resolve(counts);
            };
          };
        }),
    );

  await connected(context, false);
  await (await newExpense(page, 'Taxi', '48')).getByRole('button', { name: 'Speichern' }).click();
  await expect(openMark(page, info)).toHaveText('1');
  // Meanwhile the administrator replaces the link, say for a lost phone of Anna.
  const renewed = await api.post(`/api/persons/${anna.person.id}/invite`);
  const { url } = (await renewed.json()) as { url: string };

  // Back online the device learns it is signed out: the state goes, the entry stays.
  await connected(context, true);
  await expect(page.locator('.ui-app')).toHaveCount(0);
  await expect.poll(stores).toEqual({ meta: 1, snapshot: 0, queue: 1, file: 0, refused: 0 });
  const titles = async () =>
    (
      (await (await api.get(`${base}/expenses`)).json()) as { expenses: { title: string }[] }
    ).expenses.map((e) => e.title);
  expect(await titles()).toEqual([]);

  // Anna signs in with the new link on the same device, and the entry is transferred once.
  await signIn(page, url);
  await expect(page.getByRole('status')).toHaveText('1 Eintrag übertragen');
  expect(await titles()).toEqual(['Taxi']);
  await expect(openMark(page, info)).toHaveCount(0);
});

test('F10.3, F1.6: a device signed out from another one keeps its open entry for the person', async ({
  page,
  context,
}, info) => {
  const { api, anna, base } = await team(true);
  await signIn(page, anna.inviteUrl);
  await expensesOf(page, info);
  await controlled(page);
  // Anna's other device, here her link in the API.
  const other = await request.newContext({ baseURL: BASE_URL });
  const token = new URL(anna.inviteUrl).hash.slice(1);
  expect((await other.post('/api/auth/invite/session', { data: { token } })).ok()).toBe(true);

  await connected(context, false);
  await (await newExpense(page, 'Fähre', '36')).getByRole('button', { name: 'Speichern' }).click();
  await expect(openMark(page, info)).toHaveText('1');
  // Meanwhile Anna signs this device out from the other one (F1.6).
  const listed = (await (await other.get('/api/auth/sessions')).json()) as {
    sessions: { id: string; current: boolean }[];
  };
  const thisDevice = listed.sessions.find((s) => !s.current)!;
  expect((await other.delete(`/api/auth/sessions/${thisDevice.id}`)).status()).toBe(204);
  await other.dispose();

  // Back online the device learns it is signed out; the entry is not transferred and not lost.
  await connected(context, true);
  await expect(page.locator('.ui-app')).toHaveCount(0);
  const titles = async () =>
    (
      (await (await api.get(`${base}/expenses`)).json()) as { expenses: { title: string }[] }
    ).expenses.map((e) => e.title);
  expect(await titles()).toEqual([]);

  // Anna signs in again with her link on the same device, and the entry is transferred once.
  await signIn(page, anna.inviteUrl);
  await expect(page.getByRole('status')).toHaveText('1 Eintrag übertragen');
  expect(await titles()).toEqual(['Fähre']);
  await expect(openMark(page, info)).toHaveCount(0);
});

test('N8: losing the connection, entering and transferring an expense move no other element', async ({
  page,
  context,
}, info) => {
  const t = await team(true);
  await seedExpense(t, 'Fondue');
  await signIn(page, t.anna.inviteUrl);
  await expensesOf(page, info);
  await expect(entry(page, 'Fondue')).toBeVisible();
  // The frame, the head of the page and the cards keep their place; the list grows by the entry.
  const frame = page.locator(
    '.ui-mobilebar > *, .ui-brand, .ui-nav__item, .ui-bottomnav__item, #content .ui-pagehead, ' +
      '#content .ui-tab, #content .ui-card__head',
  );
  const steady = page.locator(
    '.ui-mobilebar > *, .ui-brand, .ui-nav__item, .ui-bottomnav__item, #content .ui-card, ' +
      '#content .ui-card__head, #content .ui-tab, #content .list > li, #content .ui-num',
  );
  await page.evaluate(() => {
    const w = window as Window & { shift?: number };
    w.shift = 0;
    try {
      new PerformanceObserver((list) => {
        for (const item of list.getEntries())
          w.shift! += (item as PerformanceEntry & { value: number }).value;
      }).observe({ type: 'layout-shift' });
    } catch {
      // Not supported in this browser.
    }
  });
  await controlled(page);
  const before = await rects(frame);
  const all = await rects(steady);

  await connected(context, false);
  await expect(page.locator('.offline-bar')).toBeVisible();
  expect(await rects(steady), 'offline').toEqual(all);
  await (await newExpense(page, 'Taxi', '48')).getByRole('button', { name: 'Speichern' }).click();
  await expect(openMark(page, info)).toHaveText('1');
  expect(await rects(frame), 'open entry').toEqual(before);
  const pending = await rects(steady);
  await connected(context, true);
  await expect(openMark(page, info)).toHaveCount(0);
  await expect(entry(page, 'Taxi')).not.toContainText('noch nicht übertragen');
  expect(await rects(steady), 'transferred').toEqual(pending);
});
