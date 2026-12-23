import {
  expect,
  request,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
  type TestInfo,
} from '@playwright/test';
import {
  adminApi,
  BASE_URL,
  connected,
  contextOptions,
  controlled,
  createPerson,
  createTeam,
  createWeekend,
  day,
  expectPdfDrawn,
  frameAction,
  isPhone,
  open,
  rects,
  signIn,
  unique,
  type Created,
} from './support.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A PDF with a black square and a line of text in a standard font, as a boarding pass has them. */
function samplePdf(label: string): Buffer {
  const content = `0 0 0 rg 100 400 300 300 re f BT /F1 24 Tf 100 100 Td (${label}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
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

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const WAKE = () => {
  const log: string[] = [];
  (window as unknown as { __wake: string[] }).__wake = log;
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: {
      request: async () => {
        log.push('request');
        return { released: false, release: async () => void log.push('release') };
      },
    },
  });
};

/** Organizer, two participants and a weekend in the step Reise (F6: the program is shown). */
async function team() {
  const api = await adminApi();
  // Everybody confirmed: for them a flight and a hotel expect a personal document (F6.11).
  const t = await createTeam(api, {
    startsOn: day(10),
    endsOn: day(13),
    destination: 'Porto',
    confirmed: true,
  });
  return { api, ...t };
}

/** UTC moment on a day relative to today. */
const at = (offset: number, time: string) => `${day(offset)}T${time}:00.000Z`;

async function addItem(api: APIRequestContext, base: string, data: Json): Promise<Json> {
  const response = await api.post(`${base}/program/items`, { data });
  expect(response.status()).toBe(201);
  const items = ((await response.json()) as Json).items as Json[];
  return items.find((i) => i.title === data.title)!;
}

async function addDocument(
  api: APIRequestContext,
  base: string,
  itemId: string,
  title: string,
  body: Buffer,
  type = 'application/pdf',
  personId?: string,
) {
  const query = new URLSearchParams({ title, ...(personId ? { personId } : {}) });
  const response = await api.post(`${base}/program/items/${itemId}/documents?${query}`, {
    data: body,
    headers: { 'content-type': type },
  });
  expect(response.status()).toBe(201);
}

/** Devices of the running test; they are closed afterwards, since pages keep syncing otherwise. */
const devices: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(devices.splice(0).map((context) => context.close().catch(() => undefined)));
});

/** A person signs in on her own device. */
async function device(browser: Browser, info: TestInfo, who: Created, wake = false): Promise<Page> {
  const context = await browser.newContext(contextOptions(info));
  devices.push(context);
  if (wake) await context.addInitScript(WAKE);
  const page = await context.newPage();
  await signIn(page, who.inviteUrl);
  return page;
}

/** The page of the program; on the phone the bottom navigation, on the desktop the side bar. */
const programPage = (page: Page, info: TestInfo) => open(page, info, 'Programm');

/** The «Dokumente» page: side bar on the desktop, the ticket symbol of the title bar on the phone. */
async function documentsPage(page: Page, info: TestInfo) {
  if (isPhone(info)) {
    await page.locator('.ui-mobilebar').getByRole('button', { name: 'Dokumente' }).click();
  } else {
    await open(page, info, 'Dokumente');
  }
  await expect(page).toHaveURL(/\/documents$/);
}

test('F6.1, F6.2: program by day in the time zone of the place, hotel on arrival and departure', async ({
  page,
}, info) => {
  const { api, organizer, base } = await team();
  const [flight, hotel, dinner] = [unique('Flug'), unique('Hotel'), unique('Nachtessen')];
  await addItem(api, base, {
    kind: 'flight',
    title: flight,
    startsAt: at(10, '08:20'),
    endsAt: at(10, '10:05'),
    timeZone: 'Etc/UTC',
    place: 'Basel BSL nach Porto OPO',
    flightNo: 'XX 1234',
  });
  await addItem(api, base, {
    kind: 'hotel',
    title: hotel,
    startsAt: at(10, '13:00'),
    endsAt: at(13, '09:00'),
    timeZone: 'Etc/UTC',
  });
  // 12:00 UTC is 21:00 in Tokyo: the time shown is that of the place.
  await addItem(api, base, {
    kind: 'excursion',
    title: dinner,
    startsAt: at(10, '12:00'),
    timeZone: 'Asia/Tokyo',
  });
  // 23:30 UTC on the first day is already the next day in Tokyo.
  const late = unique('Bar');
  await addItem(api, base, {
    kind: 'excursion',
    title: late,
    startsAt: at(10, '23:30'),
    timeZone: 'Asia/Tokyo',
  });

  await signIn(page, organizer.inviteUrl);
  await programPage(page, info);
  const days = page.locator('.day');
  await expect(days).toHaveCount(3);
  const first = days.nth(0);
  await expect(first.locator('.entry')).toHaveCount(3);
  // By time of day within a day; flight 08:20, dinner 21:00 (12:00 UTC), check-in 13:00 (UTC).
  await expect(first.locator('.entry > .ui-num')).toHaveText(['08:20', '21:00', '13:00']);
  await expect(first.locator('.entry b')).toHaveText([flight, dinner, `Check-in ${hotel}`]);
  await expect(days.nth(1).locator('.entry b')).toHaveText([late]);
  await expect(days.nth(1).locator('.entry > .ui-num')).toHaveText(['08:30']);
  await expect(days.nth(2).locator('.entry b')).toHaveText([`Check-out ${hotel}`]);
  await expect(days.nth(2).locator('.entry > .ui-num')).toHaveText(['09:00']);
  await expect(first.locator('h2')).toContainText(
    /(Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag) \d\d\.\d\d\./,
  );
  if (!isPhone(info)) {
    // Several days next to each other on a wide screen.
    const [a, b] = await rects(days);
    expect(b![0]).toBeGreaterThan(a![0]);
    expect(b![1]).toBe(a![1]);
  }

  // Organizers add an entry with the form; day and time are those of the place.
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Neuer Eintrag' }).click();
  const title = unique('Stadtrundgang');
  await dialog.getByLabel('Titel').fill(title);
  await dialog.locator('input[type=time]').first().fill('09:15');
  await dialog.getByLabel('Zeitzone des Orts').fill('Mars/Base');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Zeitzone ist unbekannt');
  await dialog.getByLabel('Zeitzone des Orts').fill('Europe/Lisbon');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status')).toHaveText('Eintrag angelegt');
  await expect(page.locator('.entry', { hasText: title }).locator('.ui-num')).toHaveText('09:15');
  // Change it: the form shows the time of the place again.
  await page.locator('.entry', { hasText: title }).click();
  await dialog.getByRole('button', { name: 'Bearbeiten' }).click();
  await expect(dialog.locator('input[type=time]').first()).toHaveValue('09:15');
  await dialog.getByLabel('Titel').fill(`${title} neu`);
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.locator('.entry', { hasText: `${title} neu` })).toBeVisible();
});

test('F6.4, N8: signing up and off an excursion moves nothing, others see who is there', async ({
  page,
  browser,
}, info) => {
  const { api, organizer, anna, base } = await team();
  const title = unique('Bootstour');
  const item = await addItem(api, base, {
    kind: 'excursion',
    title,
    startsAt: at(11, '16:00'),
    timeZone: 'Etc/UTC',
    place: 'Anlegestelle',
    cost: '30 EUR',
  });
  await addItem(api, base, {
    kind: 'flight',
    title: unique('Flug'),
    startsAt: at(10, '08:00'),
    timeZone: 'Etc/UTC',
  });

  await signIn(page, anna.inviteUrl);
  await programPage(page, info);
  const dialog = page.getByRole('dialog');
  await page.locator('.entry', { hasText: title }).click();
  // Neither a sign-up nor a sign-off, nor the list of the others, may move anything (N8).
  const steady = () =>
    rects(
      dialog.locator(
        '.choice button, dl, dl dt, dl dd, .list > li, .ui-btn, .people, b, .ui-dialog__head',
      ),
    );
  await expect(dialog.getByRole('button', { name: 'Nicht dabei' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const before = await steady();
  const background = await rects(page.locator('.entry, .day h2'));
  await dialog.getByRole('button', { name: 'Dabei', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Dabei', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(dialog.locator('.people .initials')).toHaveCount(1);
  const during = await steady();
  expect(during.length).toBe(before.length);
  // Only the row of the people may change its content, never its place; the dialog may not move.
  expect(during.slice(0, 4)).toEqual(before.slice(0, 4));
  await dialog.getByRole('button', { name: 'Nicht dabei' }).click();
  await expect(dialog.locator('.people .initials')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Dabei', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Dabei', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.getByRole('button', { name: 'Schliessen' }).last().click();
  const after = await rects(page.locator('.entry, .day h2'));
  expect(after).toEqual(background);
  await expect(page.locator('.entry', { hasText: title })).toContainText('1, dabei');

  // The organizer sees on another device who is signed up (F6.4); it stays so after a reload.
  const orgaPage = await device(browser, info, organizer);
  await programPage(orgaPage, info);
  await expect(orgaPage.locator('.entry', { hasText: title })).toContainText('1');
  await orgaPage.locator('.entry', { hasText: title }).click();
  await expect(orgaPage.getByRole('dialog').locator('.people .initials')).toHaveCount(1);
  await expect(orgaPage.getByRole('dialog').getByRole('group', { name: 'Anmeldung' })).toHaveCount(
    1,
  );

  // The attendee is stored as a sign-up of the person, for excursions only.
  const overview = (await (await api.get(`${base}/program`)).json()) as Json;
  expect(overview.items.find((i: Json) => i.id === item.id).attendees).toEqual([anna.person.id]);
  // The sign-up is no entry of the queue: without connection the choice is disabled.
  await connected(page.context(), false);
  await page.locator('.entry', { hasText: title }).click();
  await expect(dialog.getByRole('button', { name: 'Nicht dabei' })).toBeDisabled();
  await connected(page.context(), true);
});

test('F6.3, F6.6 to F6.11: documents, rights, quick access, full size, screen stays on @browsers', async ({
  browser,
}, info) => {
  const { api, organizer, anna, ben, base } = await team();
  const flightTitle = unique('Flug');
  const hotelTitle = unique('Hotel');
  const farTitle = unique('Später');
  const flight = await addItem(api, base, {
    kind: 'flight',
    title: flightTitle,
    // Tomorrow or today in Zurich, whatever the clock says: due either way.
    startsAt: new Date(Date.now() + 12 * 3_600_000).toISOString(),
    timeZone: 'Europe/Zurich',
    place: 'Basel BSL nach Porto OPO',
  });
  const hotel = await addItem(api, base, {
    kind: 'hotel',
    title: hotelTitle,
    startsAt: new Date(Date.now() + 14 * 3_600_000).toISOString(),
    timeZone: 'Europe/Zurich',
  });
  const far = await addItem(api, base, {
    kind: 'flight',
    title: farTitle,
    startsAt: at(10, '08:20'),
    timeZone: 'Etc/UTC',
  });
  await addDocument(api, base, flight.id, 'Buchung', samplePdf('Buchung'));
  await addDocument(
    api,
    base,
    flight.id,
    'Bordkarte',
    samplePdf('Anna'),
    'application/pdf',
    anna.person.id,
  );
  await addDocument(
    api,
    base,
    flight.id,
    'Bordkarte',
    samplePdf('Ben'),
    'application/pdf',
    ben.person.id,
  );
  await addDocument(api, base, hotel.id, 'Bestätigung', PNG, 'image/png', anna.person.id);
  await addDocument(
    api,
    base,
    far.id,
    'Bordkarte',
    samplePdf('Far'),
    'application/pdf',
    anna.person.id,
  );

  const annaPage = await device(browser, info, anna, true);
  // F6.8: due documents stand on top of the overview, by time, one tap opens them.
  const quick = annaPage.locator('.quick');
  await expect(quick).toHaveCount(2);
  await expect(quick.nth(0)).toContainText(`Bordkarte anzeigen`);
  await expect(quick.nth(0)).toContainText(flightTitle);
  await expect(quick.nth(0)).toContainText(/heute|morgen/);
  await expect(quick.nth(1)).toContainText('Bestätigung anzeigen');
  await expect(quick.nth(1)).toContainText(hotelTitle);
  // They come before the steps and do not push the rest around when the page is reloaded.
  await expect(annaPage.locator('.cover + .quick')).toHaveCount(1);

  // F6.8, F6.10: full size on a white ground, the screen stays on while it is open.
  await quick.nth(0).click();
  const viewer = annaPage.locator('dialog.full-size');
  await expect(viewer).toBeVisible();
  await expectPdfDrawn(annaPage);
  expect(await viewer.evaluate((v) => getComputedStyle(v).backgroundColor)).toBe(
    'rgb(255, 255, 255)',
  );
  const box = (await viewer.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(info.project.use.viewport!.width - 1);
  expect(box.height).toBeGreaterThanOrEqual(info.project.use.viewport!.height - 1);
  await expect
    .poll(() => annaPage.evaluate(() => (window as unknown as { __wake: string[] }).__wake))
    .toContain('request');
  await viewer.getByRole('button', { name: 'Schliessen' }).last().click();
  await expect(viewer).toHaveCount(0);
  await expect
    .poll(() => annaPage.evaluate(() => (window as unknown as { __wake: string[] }).__wake))
    .toContain('release');
  // An image opens in full size as well.
  await quick.nth(1).click();
  await expect(viewer.locator('img.receipt-picture')).toBeVisible();
  expect(await viewer.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1);
  await viewer.getByRole('button', { name: 'Schliessen' }).last().click();

  // F6.9: the own document from every view with at most two taps.
  for (const view of ['Planung', 'Programm', 'Ausgaben', 'Fotos']) {
    await open(annaPage, info, view);
    await documentsPage(annaPage, info);
    await annaPage
      .locator('#content .button-row', { hasText: `Bordkarte: ${flightTitle}` })
      .click();
    await expect(viewer).toBeVisible();
    await viewer.getByRole('button', { name: 'Schliessen' }).last().click();
  }

  // The Dokumente page: own ones first, shared ones for all, nobody else's.
  await documentsPage(annaPage, info);
  const mine = annaPage.locator('.ui-card', { hasText: 'Meine Dokumente' });
  await expect(mine.locator('.button-row')).toHaveCount(3);
  await expect(annaPage.locator('.ui-card', { hasText: 'Für alle' })).toContainText('Buchung');
  await expect(annaPage.getByText('Fehlt noch')).toHaveCount(0);

  // F6.7: Ben does not see Anna's documents, nor can he fetch them by a guessed address.
  const benPage = await device(browser, info, ben);
  const program = (await (await benPage.context().request.get(`${base}/program`)).json()) as Json;
  expect(program.documents.map((d: Json) => d.personId).sort()).toEqual(
    [ben.person.id, null].sort(),
  );
  expect(program.missing).toEqual([]);
  const annas = (await (await api.get(`${base}/program`)).json()) as Json;
  const annasPass = annas.documents.find(
    (d: Json) => d.personId === anna.person.id && d.itemId === flight.id,
  );
  const url = `${base}/program/documents/${annasPass.id}/file`;
  expect((await benPage.context().request.get(url)).status()).toBe(403);
  expect((await annaPage.context().request.get(url)).status()).toBe(200);
  expect((await api.get(url)).status()).toBe(200);
  const stranger = await request.newContext({ baseURL: BASE_URL });
  expect((await stranger.get(url)).status()).toBe(401);
  // The checksum is no address of the file: the path is not found, it never gives the document.
  const guessed = await stranger.get(`/files/${annasPass.sha256}`);
  expect(guessed.status()).toBe(404);
  expect((await guessed.body()).includes(Buffer.from('%PDF'))).toBe(false);
  await stranger.dispose();
  // A person outside of the weekend does not even learn that the document exists.
  const outsider = await createPerson(api, 'Fremd');
  const outside = await request.newContext({ baseURL: BASE_URL });
  const token = new URL(outsider.inviteUrl).hash.slice(1);
  expect(
    (await outside.post('/api/auth/invite/session', { data: { token } })).status(),
  ).toBeLessThan(300);
  expect((await outside.get(url)).status()).toBe(404);
  await outside.dispose();

  // F6.11: organizers see who still lacks one; F6.6 they provide it for the person.
  const orgaPage = await device(browser, info, organizer);
  await documentsPage(orgaPage, info);
  const lacking = orgaPage.locator('.ui-card', { hasText: 'Fehlt noch' });
  await expect(lacking).toContainText(hotelTitle);
  await lacking.locator('.button-row', { hasText: hotelTitle }).click();
  const dialog = orgaPage.getByRole('dialog');
  await expect(dialog.getByText('Persönliche Dokumente je Person')).toBeVisible();
  const benRow = dialog.locator('.list > li', { hasText: ben.person.name });
  await expect(benRow).toContainText('fehlt');
  await benRow.locator('input[type=file]').setInputFiles({
    name: 'ben.pdf',
    mimeType: 'application/pdf',
    buffer: samplePdf('Ben hotel'),
  });
  await expect(benRow).toContainText('bereit');
  // Replaced in place: one personal document per person and item (F6.6).
  await benRow
    .locator('input[type=file]')
    .setInputFiles({ name: 'ben2.png', mimeType: 'image/png', buffer: PNG });
  await expect(benRow).toContainText('bereit');
  const after = (await (await api.get(`${base}/program`)).json()) as Json;
  expect(
    after.documents.filter((d: Json) => d.itemId === hotel.id && d.personId === ben.person.id),
  ).toHaveLength(1);
  // A participant uploads her own, a wrong kind of file is refused.
  await benPage.reload();
  await programPage(benPage, info);
  await benPage.locator('.entry', { hasText: farTitle }).click();
  const benDialog = benPage.getByRole('dialog');
  await benDialog
    .getByLabel('Eigenes Dokument hochladen')
    .setInputFiles({ name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('no') });
  await expect(benDialog.getByRole('alert')).toContainText('Nur PDF, JPEG, PNG oder WebP');
  await benDialog
    .getByLabel('Eigenes Dokument hochladen')
    .setInputFiles({ name: 'p.pdf', mimeType: 'application/pdf', buffer: samplePdf('Ben far') });
  await expect(benDialog.getByRole('button', { name: /Bordkarte anzeigen/ })).toBeVisible();
  // He sees neither the controls for the other persons nor for the shared documents.
  await expect(benDialog.getByText('Persönliche Dokumente je Person')).toHaveCount(0);
  await expect(benDialog.getByLabel('Dokument für alle hochladen')).toHaveCount(0);
});

test('F10.1, F10.7: program and preloaded documents open without connection, signing out deletes them', async ({
  page,
  context,
}, info) => {
  const { api, anna, ben, base } = await team();
  const title = unique('Flug');
  const flight = await addItem(api, base, {
    kind: 'flight',
    title,
    startsAt: new Date(Date.now() + 12 * 3_600_000).toISOString(),
    timeZone: 'Europe/Zurich',
  });
  await addDocument(api, base, flight.id, 'Buchung', samplePdf('Buchung'));
  await addDocument(
    api,
    base,
    flight.id,
    'Bordkarte',
    samplePdf('Anna'),
    'application/pdf',
    anna.person.id,
  );
  await addDocument(
    api,
    base,
    flight.id,
    'Bordkarte',
    samplePdf('Ben'),
    'application/pdf',
    ben.person.id,
  );

  await context.addInitScript(WAKE);
  await signIn(page, anna.inviteUrl);
  expect(await controlled(page)).toBe(true);
  const files = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve, reject) => {
          const request = indexedDB.open('hangover');
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains('file')) return resolve(0);
            const count = db.transaction('file').objectStore('file').count();
            count.onsuccess = () => {
              db.close();
              resolve(count.result);
            };
          };
        }),
    );
  // F10.7: after the sync the shared and the own document are on the device, Ben's is not.
  await expect.poll(files, { timeout: 20_000 }).toBe(2);
  await documentsPage(page, info);
  await expect(page.locator('#content .ui-badge--ok')).toHaveCount(2);
  // The service worker keeps the PDF reader in the background; offline needs it as well.
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const names = (await (await caches.open('hangover-reader')).keys()).map(
            (r) => new URL(r.url).pathname,
          );
          return [
            names.some((n) => /\/assets\/pdf\.worker\.min-.*\.mjs$/.test(n)),
            names.some((n) => /\/assets\/pdf-.*\.js$/.test(n)),
            names.some((n) => n.startsWith('/pdfjs/standard_fonts/')),
          ];
        }),
      { timeout: 30_000 },
    )
    .toEqual([true, true, true]);

  // F10.1: no connection, the page still stands and both documents open.
  await connected(context, false);
  await page.reload();
  await expect(page.locator('.ui-app')).toBeVisible();
  await expect(
    page.locator('#content .button-row', { hasText: `Bordkarte: ${title}` }),
  ).toBeVisible();
  // The restart without connection knows which files are on the device.
  await expect(page.locator('#content .ui-badge--ok')).toHaveCount(2);
  await expect(page.locator('#content .ui-badge', { hasText: 'lädt' })).toHaveCount(0);
  await page.locator('#content .button-row', { hasText: `Bordkarte: ${title}` }).click();
  await expectPdfDrawn(page);
  await page.locator('dialog.full-size').getByRole('button', { name: 'Schliessen' }).last().click();
  await page.locator('#content .button-row', { hasText: `Buchung: ${title}` }).click();
  await expectPdfDrawn(page);
  await page.locator('dialog.full-size').getByRole('button', { name: 'Schliessen' }).last().click();
  await programPage(page, info);
  await expect(page.locator('.entry', { hasText: title })).toBeVisible();
  await open(page, info, 'Übersicht');
  await expect(page.locator('.quick')).toHaveCount(1);
  await connected(context, true);

  // Signing out deletes the documents with the rest of the local state.
  await frameAction(page, info, 'Abmelden', 'Auf diesem Gerät abmelden');
  await page.getByRole('dialog').getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.locator('.ui-app')).toHaveCount(0);
  await expect.poll(files).toBe(0);
});

test('F6.12: in the archive sign-ups, new entries and documents are locked, the program stays readable', async ({
  page,
}, info) => {
  const api = await adminApi();
  const organizer = await createPerson(api, 'Orga');
  const weekend = await createWeekend(api, {
    startsOn: day(-12),
    endsOn: day(-9),
    destination: 'Porto',
    participants: [{ personId: organizer.person.id, role: 'organizer' }],
  });
  const base = `/api/weekends/${weekend.id}`;
  const title = unique('Bootstour');
  const item = await addItem(api, base, {
    kind: 'excursion',
    title,
    startsAt: at(-11, '16:00'),
    timeZone: 'Etc/UTC',
  });
  await addDocument(api, base, item.id, 'Buchung', samplePdf('Buchung'));
  expect((await api.post(`${base}/close`)).status()).toBe(200);
  expect(
    (
      await api.post(`${base}/program/items`, {
        data: { kind: 'flight', title: 'x', startsAt: at(-11, '08:00') },
      })
    ).status(),
  ).toBe(409);

  await signIn(page, organizer.inviteUrl);
  await programPage(page, info);
  await expect(page.getByRole('button', { name: 'Neuer Eintrag' })).toBeDisabled();
  await page.locator('.entry', { hasText: title }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Dabei', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Nicht dabei' })).toBeDisabled();
  await expect(dialog.getByText('Buchung', { exact: false }).first()).toBeVisible();
});

test('F6.8: the pdf reader and its fonts come from the app itself, under the Content-Security-Policy @browsers', async ({
  page,
}, info) => {
  const { api, anna, base } = await team();
  const flight = await addItem(api, base, {
    kind: 'flight',
    title: unique('Flug'),
    startsAt: new Date(Date.now() + 12 * 3_600_000).toISOString(),
    timeZone: 'Europe/Zurich',
  });
  await addDocument(
    api,
    base,
    flight.id,
    'Bordkarte',
    samplePdf('Anna'),
    'application/pdf',
    anna.person.id,
  );
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) violations.push(message.text());
  });
  const requested: string[] = [];
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));
  await signIn(page, anna.inviteUrl);
  await page.locator('.quick').click();
  await expectPdfDrawn(page);
  expect(violations).toEqual([]);
  expect(requested.some((p) => /\/assets\/pdf\.worker\.min-.*\.mjs$/.test(p))).toBe(true);
  expect(requested.some((p) => p.startsWith('/pdfjs/standard_fonts/'))).toBe(true);
  expect(info.project.name).toBeTruthy();
});
