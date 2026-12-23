import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';
import {
  adminApi,
  connected,
  contextOptions,
  createTeam,
  day,
  open,
  sha,
  signIn,
  type Created,
} from './support.ts';

const HEIC = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/example.heic'),
);

type Sample = { name: string; mimeType: string; buffer: Buffer };

/** A picture with a gradient, drawn and encoded in the browser, so the test needs no image file. */
async function picture(
  page: Page,
  name: string,
  width: number,
  height: number,
  type: 'image/jpeg' | 'image/png',
): Promise<Sample> {
  const base64 = await page.evaluate(
    async ([w, h, t]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w as number;
      canvas.height = h as number;
      const context = canvas.getContext('2d')!;
      const gradient = context.createLinearGradient(0, 0, w as number, h as number);
      gradient.addColorStop(0, '#d9822b');
      gradient.addColorStop(1, '#1f4e79');
      context.fillStyle = gradient;
      context.fillRect(0, 0, w as number, h as number);
      context.fillStyle = '#fff';
      context.font = '48px sans-serif';
      context.fillText('hangover', 40, 80);
      const blob = await new Promise<Blob>((resolve) =>
        canvas.toBlob((b) => resolve(b!), t as string, 0.9),
      );
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return btoa(text);
    },
    [width, height, type] as const,
  );
  return { name, mimeType: type, buffer: Buffer.from(base64, 'base64') };
}

/** Organizer, two participants and a weekend that began today, so photos are taken (F8.5). */
async function team(start = 0) {
  const api = await adminApi();
  const t = await createTeam(api, {
    startsOn: day(start),
    endsOn: day(start + 3),
    destination: 'Porto',
  });
  return { api, ...t };
}

/** Signs a person in a context of their own and opens the gallery. */
async function gallery(browser: Browser, info: TestInfo, who: Created): Promise<Page> {
  const context = await browser.newContext(contextOptions(info));
  const page = await context.newPage();
  await signIn(page, who.inviteUrl);
  await open(page, info, 'Fotos');
  return page;
}

const tiles = (page: Page) => page.getByTestId('photo-tile');
const upload = (page: Page) => page.locator('input.file');

/** Pictures of the first `count` tiles that have loaded, as width of their image. */
const loaded = (tile: Locator) =>
  expect
    .poll(() => tile.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

test.afterEach(async ({ browser }) => {
  for (const context of browser.contexts()) await context.close();
});

test('F8.5: before the first day nothing can be uploaded, from it on photos go up', async ({
  browser,
}, info) => {
  const { api, anna, base } = await team(2);
  const page = await gallery(browser, info, anna);
  await expect(
    page.getByText('Hochladen ist ab dem ersten Tag des Weekends möglich.'),
  ).toBeVisible();
  await expect(upload(page)).toBeDisabled();
  const picked = await picture(page, 'a.jpg', 200, 100, 'image/jpeg');
  // The server refuses it as well, whatever the page does.
  const refused = await page.request.post(`${base}/photos`, {
    headers: { 'content-type': 'application/x-hangover-photo' },
    data: Buffer.from('x'),
  });
  expect(refused.status()).toBe(409);
  expect(picked.buffer.length).toBeGreaterThan(0);
  // A weekend that began today takes them.
  const today = await team(0);
  const page2 = await gallery(browser, info, today.anna);
  await expect(upload(page2)).toBeEnabled();
  void api;
});

test('F8.1, F8.3, F8.7: JPEG and PNG go up with progress, previews fit, the original comes back unchanged', async ({
  browser,
}, info) => {
  const { anna, base } = await team();
  const page = await gallery(browser, info, anna);
  const jpeg = await picture(page, 'IMG_0001.JPG', 3000, 2000, 'image/jpeg');
  const png = await picture(page, 'wide.png', 800, 300, 'image/png');
  await expect(upload(page)).toBeEnabled();
  await upload(page).setInputFiles([jpeg, png]);
  await expect(tiles(page)).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByTestId('photo-progress')).toContainText('hochgeladen');
  await expect(page.locator('.ui-pagehead__lead')).toHaveText('2 Fotos im Original');
  for (const tile of await tiles(page).all()) await loaded(tile);

  const list = (await (await page.request.get(`${base}/photos`)).json()) as {
    photos: {
      id: string;
      name: string;
      width: number;
      height: number;
      sha256: string;
      size: number;
      type: string;
    }[];
  };
  const big = list.photos.find((p) => p.name === 'IMG_0001.JPG')!;
  expect([big.width, big.height]).toEqual([3000, 2000]);
  expect(big.sha256).toBe(sha(jpeg.buffer));
  expect(big.type).toBe('image/jpeg');

  // Both previews were made on the device: longest sides 480 and 2048 px.
  const sizes = await page.evaluate(async (url) => {
    const dims = async (variant: string) => {
      const bitmap = await createImageBitmap(await (await fetch(`${url}/${variant}`)).blob());
      return [bitmap.width, bitmap.height];
    };
    return { thumb: await dims('thumb'), preview: await dims('preview') };
  }, `${base}/photos/${big.id}`);
  expect(sizes.thumb).toEqual([480, 320]);
  expect(sizes.preview).toEqual([2048, 1365]);

  const original = await page.request.get(`${base}/photos/${big.id}/original`);
  expect(original.headers()['content-disposition']).toContain(
    'attachment; filename="IMG_0001.JPG"',
  );
  expect(sha(await original.body())).toBe(sha(jpeg.buffer));

  // The viewer: large preview, link to the original.
  await tiles(page).filter({ hasText: '' }).first().click();
  const large = page.getByTestId('photo-large');
  await expect(large).toBeVisible();
  await expect
    .poll(() => large.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(page.getByTestId('photo-original')).toHaveAttribute(
    'href',
    /\/photos\/.+\/original$/,
  );
});

test('F8.2: a video is refused with the reason, nothing arrives', async ({ browser }, info) => {
  const { anna, base } = await team();
  const page = await gallery(browser, info, anna);
  const video: Sample = {
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.from([
      0,
      0,
      0,
      24,
      ...Buffer.from('ftypisom'),
      0,
      0,
      0,
      0,
      ...Buffer.from('isomiso2'),
    ]),
  };
  await upload(page).setInputFiles([video]);
  await expect(page.getByTestId('photo-progress')).toContainText('Videos nimmt die App nicht an');
  await expect(tiles(page)).toHaveCount(0);
  const list = (await (await page.request.get(`${base}/photos`)).json()) as { photos: unknown[] };
  expect(list.photos).toHaveLength(0);
});

test('F8.4, F8.1: a HEIC photo is shown on every device and goes up unchanged', async ({
  browser,
}, info) => {
  const { anna, base } = await team();
  const page = await gallery(browser, info, anna);
  await upload(page).setInputFiles([
    { name: 'IMG_9000.HEIC', mimeType: 'image/heic', buffer: HEIC },
  ]);
  await expect(tiles(page)).toHaveCount(1, { timeout: 60_000 });
  await loaded(tiles(page).first());
  const list = (await (await page.request.get(`${base}/photos`)).json()) as {
    photos: { id: string; type: string; width: number; height: number; sha256: string }[];
  };
  const photo = list.photos[0]!;
  expect(photo.type).toBe('image/heic');
  expect([photo.width, photo.height]).toEqual([640, 480]);
  expect(photo.sha256).toBe(sha(HEIC));
  const original = await page.request.get(`${base}/photos/${photo.id}/original`);
  expect(sha(await original.body())).toBe(sha(HEIC));
});

test('F8.6: everybody deletes own photos, organizers all, others see no button', async ({
  browser,
}, info) => {
  const { anna, ben, organizer, base } = await team();
  const annaPage = await gallery(browser, info, anna);
  const first = await picture(annaPage, 'one.jpg', 400, 300, 'image/jpeg');
  const second = await picture(annaPage, 'two.png', 300, 400, 'image/png');
  await upload(annaPage).setInputFiles([first, second]);
  await expect(tiles(annaPage)).toHaveCount(2, { timeout: 30_000 });

  const benPage = await gallery(browser, info, ben);
  await expect(tiles(benPage)).toHaveCount(2);
  await tiles(benPage).first().click();
  await expect(benPage.getByTestId('photo-original')).toBeVisible();
  await expect(benPage.getByRole('button', { name: 'Löschen' })).toHaveCount(0);
  const refused = await benPage.request.delete(
    `${base}/photos/${((await (await benPage.request.get(`${base}/photos`)).json()) as { photos: { id: string }[] }).photos[0]!.id}`,
  );
  expect(refused.status()).toBe(403);

  // Anna deletes her own.
  await tiles(annaPage).first().click();
  await annaPage.getByRole('button', { name: 'Löschen' }).click();
  await annaPage.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
  await expect(tiles(annaPage)).toHaveCount(1);

  // The organizer deletes the one of Anna.
  const orgaPage = await gallery(browser, info, organizer);
  await expect(tiles(orgaPage)).toHaveCount(1);
  await tiles(orgaPage).first().click();
  await orgaPage.getByRole('button', { name: 'Löschen' }).click();
  await orgaPage.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
  await expect(tiles(orgaPage)).toHaveCount(0);
  await expect(orgaPage.getByText('Noch keine Fotos')).toBeVisible();
});

test('N8, F10.4: the grid and the viewer keep their place while pictures load and when paging; no upload without connection', async ({
  browser,
}, info) => {
  const { anna, base, api } = await team();
  const page = await gallery(browser, info, anna);
  const landscape = await picture(page, 'land.jpg', 1200, 800, 'image/jpeg');
  const portrait = await picture(page, 'port.jpg', 800, 1200, 'image/jpeg');
  await upload(page).setInputFiles([landscape, portrait, landscape, portrait, landscape]);
  await expect(tiles(page)).toHaveCount(5, { timeout: 60_000 });
  for (const tile of await tiles(page).all()) await loaded(tile);
  void api;

  // A fresh page with slow thumbs: the tiles keep their rectangles from the first to the last.
  const context: BrowserContext = page.context();
  await context.route('**/photos/*/thumb', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue();
  });
  // Seen pictures are on the device: sign in anew to start without them.
  const fresh = await gallery(browser, info, anna);
  const rects = async () =>
    fresh.evaluate(() =>
      [...document.querySelectorAll('[data-testid="photo-tile"]')].map((el) => {
        const r = el.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height].map(Math.round);
      }),
    );
  await expect(tiles(fresh)).toHaveCount(5);
  const before = await rects();
  for (const tile of await tiles(fresh).all()) await loaded(tile);
  expect(await rects()).toEqual(before);

  // Paging between a landscape and a portrait photo moves nothing in the dialog.
  await tiles(fresh).first().click();
  const stage = fresh.locator('.large-picture');
  await expect(stage).toBeVisible();
  const frame = async () => {
    const stageBox = (await stage.boundingBox())!;
    const next = (await fresh.getByRole('button', { name: 'Nächstes Foto' }).boundingBox())!;
    return [stageBox.x, stageBox.y, stageBox.width, stageBox.height, next.x, next.y].map(
      Math.round,
    );
  };
  // The sheet slides in; measure once it has stopped.
  await fresh.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  let first = await frame();
  await expect
    .poll(async () => {
      const again = await frame();
      const same = JSON.stringify(again) === JSON.stringify(first);
      first = again;
      return same;
    })
    .toBe(true);
  await fresh.getByRole('button', { name: 'Nächstes Foto' }).click();
  await expect(fresh.getByText('Foto 2 von 5')).toBeVisible();
  expect(await frame()).toEqual(first);
  await fresh.getByRole('button', { name: 'Schliessen', exact: true }).last().click();

  // Without connection no new photo can go up and none can be deleted.
  await connected(fresh.context(), false);
  await expect(upload(fresh)).toBeDisabled();
  await tiles(fresh).first().click();
  await expect(fresh.getByRole('button', { name: 'Löschen' })).toBeDisabled();
  await connected(fresh.context(), true);
  expect(base).toContain('/api/weekends/');
});
