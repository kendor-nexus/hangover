import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, request, test, type Page } from '@playwright/test';
import {
  adminApi,
  asAdmin,
  BASE_URL,
  contextOptions,
  createPerson,
  createTeam,
  createWeekend,
  day,
  frameAction,
  isPhone,
  open,
  rects,
  ROOT,
  signIn,
  unique,
  type Created,
} from './support.ts';

/** Sums layout shifts of the frame from now on; only Chromium reports them, WebKit relies on the rects. */
async function watchShifts(page: Page) {
  await page.evaluate(() => {
    const w = window as Window & { shift?: number };
    w.shift = 0;
    type Shift = PerformanceEntry & { value: number; sources?: { node?: Node }[] };
    // The chevron after the title of the weekend follows the length of that title: content, no shift.
    const inFrame = (node?: Node) =>
      node instanceof Element &&
      Boolean(node.closest('.ui-side, .ui-mobilebar, .ui-bottomnav')) &&
      !node.closest('.weekend-title > span');
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Shift[]) {
          if ((entry.sources ?? []).some((source) => inFrame(source.node))) w.shift! += entry.value;
        }
      }).observe({ type: 'layout-shift' });
    } catch {
      // Not supported in this browser.
    }
  });
}
const shifts = (page: Page) =>
  page.evaluate(() => (window as Window & { shift?: number }).shift ?? 0);

async function organizerWithWeekends(page: Page) {
  const api = await adminApi();
  const { person, inviteUrl } = await createPerson(api, 'Rahmen');
  const organizer = [{ personId: person.id, role: 'organizer' as const }];
  const first = await createWeekend(api, {
    startsOn: day(50),
    endsOn: day(53),
    participants: organizer,
  });
  const second = await createWeekend(api, {
    startsOn: day(450),
    endsOn: day(453),
    participants: organizer,
  });
  await signIn(page, inviteUrl);
  return { person, first, second };
}

test('N6: side bar from 768 px, several columns from 1024 px', async ({ page }, info) => {
  test.skip(isPhone(info), 'the desktop projects set the widths');
  await organizerWithWeekends(page);
  const side = page.locator('.ui-side');
  const bottom = page.locator('.ui-bottomnav');
  await page.setViewportSize({ width: 767, height: 800 });
  await expect(side).toBeHidden();
  await expect(bottom).toBeVisible();
  await expect(page.locator('.ui-mobilebar')).toBeVisible();
  await page.setViewportSize({ width: 768, height: 800 });
  await expect(side).toBeVisible();
  await expect(bottom).toBeHidden();
  await expect(page.locator('.ui-mobilebar')).toBeHidden();

  const columns = page.locator('.columns--main > .stack');
  await page.setViewportSize({ width: 1023, height: 800 });
  let [left, right] = await rects(columns);
  expect(right![1]).toBeGreaterThanOrEqual(left![1] + left![3]);
  await page.setViewportSize({ width: 1024, height: 800 });
  [left, right] = await rects(columns);
  expect(right![0]).toBeGreaterThanOrEqual(left![0] + left![2]);
  expect(right![1]).toBe(left![1]);
});

test('N5: portrait and landscape from 320 px without scrolling sideways', async ({
  page,
}, info) => {
  test.skip(!isPhone(info), 'the phone projects turn the phone');
  await organizerWithWeekends(page);
  for (const size of [
    { width: 360, height: 698 },
    { width: 740, height: 320 },
    { width: 320, height: 658 },
  ]) {
    await page.setViewportSize(size);
    for (const view of ['Übersicht', 'Planung', 'Weekends', 'Verwaltung', 'Mehr']) {
      await open(page, info, view);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `${view} at ${size.width} px`).toBeLessThanOrEqual(0);
      await expect(page.locator('.ui-bottomnav')).toBeVisible();
    }
    await page.getByRole('button', { name: 'Weekend wechseln' }).click();
    const box = await page.getByRole('dialog').boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(size.width);
    await page.getByRole('dialog').getByRole('button', { name: 'Schliessen' }).click();
  }
});

test('N8: answering, switching and scrolling move no other element', async ({
  page,
  browserName,
}, info) => {
  const { second } = await organizerWithWeekends(page);
  await watchShifts(page);

  // Answering: the flow of each step in the Manage view. Measured within its card, since the list
  // of persons above grows with the persons of tests running in parallel.
  await open(page, info, 'Verwaltung');
  const flow = page
    .locator('.ui-card')
    .filter({ has: page.getByRole('group', { name: 'Terminfindung' }) });
  const parts = flow.locator('.ui-card__head, .choice, .choice button, .ui-check');
  const within = async () => {
    const [card] = await rects(flow);
    return [
      [0, 0, card![2], card![3]],
      ...(await rects(parts)).map(([x, y, w, h]) => [x - card![0], y - card![1], w, h]),
    ];
  };
  const before = await within();
  const dates = page.getByRole('group', { name: 'Terminfindung' });
  await dates.getByRole('button', { name: 'Ausserhalb' }).click();
  await expect(dates.getByRole('button', { name: 'Ausserhalb' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(await within()).toEqual(before);
  await dates.getByRole('button', { name: 'In der App' }).click();
  await page.getByRole('checkbox', { name: 'Ja in der Terminumfrage gilt als Zusage' }).check();
  await expect(page.getByRole('status')).toBeVisible();
  expect(await within()).toEqual(before);

  // Switching pages, weekends and the colour scheme keeps the frame in place.
  const frame = page.locator(
    isPhone(info)
      ? '.ui-mobilebar, .ui-bottomnav__item'
      : '.ui-brand, .weekend-picker, .ui-nav__item, .ui-side__foot',
  );
  const framed = await rects(frame);
  for (const view of ['Übersicht', 'Planung', 'Weekends', 'Verwaltung', 'Übersicht']) {
    await open(page, info, view);
    expect(await rects(frame), view).toEqual(framed);
  }
  await page.getByRole('button', { name: 'Weekend wechseln' }).click();
  await page.getByRole('dialog').getByRole('button', { name: second.title }).click();
  await expect(page.getByRole('heading', { name: second.title })).toBeVisible();
  expect(await rects(frame)).toEqual(framed);
  if (isPhone(info)) {
    await open(page, info, 'Mehr');
    await page
      .locator('#content')
      .getByRole('button', { name: /Farbschema/ })
      .click();
  } else {
    await page
      .locator('.ui-side')
      .getByRole('button', { name: /Farbschema/ })
      .click();
  }
  expect(await rects(frame)).toEqual(framed);

  if (browserName === 'chromium') expect(await shifts(page)).toBe(0);

  // Scrolling the overview keeps side bar, title bar and bottom navigation where they are.
  await open(page, info, 'Übersicht');
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 });
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await watchShifts(page);
  const bars = page.locator('.ui-mobilebar, .ui-bottomnav, .ui-side');
  const atTop = (await rects(bars)).filter((r) => r[2] > 0);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect((await rects(bars)).filter((r) => r[2] > 0)).toEqual(atTop);
  if (browserName === 'chromium') expect(await shifts(page)).toBe(0);
});

test('N4: persons, links, weekends and the frame work on the phone as on the desktop', async ({
  page,
  browser,
}, info) => {
  await asAdmin(page.context());
  await page.goto('/');
  await open(page, info, 'Verwaltung');
  await page.getByRole('button', { name: 'Person', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const name = unique('Neu');
  await dialog.getByLabel('Name').fill(name);
  const role = dialog.getByRole('group', { name: 'Rolle' });
  if (await role.count()) await role.getByRole('button', { name: 'Nicht dabei' }).click();
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog.getByRole('heading', { name: `Einladung für ${name}` })).toBeVisible();
  const link = (await dialog.locator('.code').innerText()).trim();
  await dialog.getByRole('button', { name: 'Schliessen' }).click();
  await expect(page.locator('#content .button-row', { hasText: name })).toContainText(
    'noch nicht angemeldet',
  );

  // The new person signs in on her phone, switches the colour scheme and signs out again.
  const other = await browser.newContext(contextOptions(info));
  const phone = await other.newPage();
  await signIn(phone, link);
  await expect(phone.getByText('Noch kein Weekend')).toBeVisible();
  const scheme = await phone.evaluate(() => document.documentElement.dataset.theme);
  await frameAction(
    phone,
    info,
    scheme === 'dark' ? 'Helles Farbschema' : 'Dunkles Farbschema',
    'Farbschema',
  );
  await expect(phone.locator('html')).toHaveAttribute(
    'data-theme',
    scheme === 'dark' ? 'light' : 'dark',
  );
  await phone.reload();
  await expect(phone.locator('html')).toHaveAttribute(
    'data-theme',
    scheme === 'dark' ? 'light' : 'dark',
  );
  await frameAction(phone, info, 'Abmelden', 'Auf diesem Gerät abmelden');
  await phone.getByRole('dialog').getByRole('button', { name: 'Abmelden' }).click();
  await expect(phone.getByText('Zugang nur mit persönlicher Einladung')).toBeVisible();
  await other.close();

  await page.reload();
  await open(page, info, 'Verwaltung');
  await expect(page.locator('#content .button-row', { hasText: name })).toContainText(
    'noch nicht angemeldet',
  );
});

/** API in the name of a person, signed in with her invitation link. */
async function apiOf(who: Created) {
  const api = await request.newContext({ baseURL: BASE_URL });
  // The secret of the link is its fragment (docs/03-arch.md, Sign-in).
  const token = new URL(who.inviteUrl).hash.slice(1);
  expect((await api.post('/api/auth/invite/session', { data: { token } })).ok()).toBe(true);
  return api;
}

test('F2.5, F4.21: after a preliminary round without a yes, «Up next» says so instead of the vote', async ({
  page,
  browser,
}, info) => {
  const { organizer, anna, ben, base } = await createTeam(await adminApi(), {
    startsOn: day(200),
    endsOn: day(203),
    confirmed: true,
  });
  const apis = [await apiOf(organizer), await apiOf(anna), await apiOf(ben)];
  const reference = JSON.parse(
    readFileSync(path.join(ROOT, 'shared/fixtures/shortlist-2027.json'), 'utf8'),
  ) as { destinations: unknown[] };
  const [orga] = apis;
  const preview = await orga!.put(`${base}/shortlist/preview`, {
    data: { destinations: reference.destinations.slice(0, 3) },
  });
  expect(preview.ok()).toBe(true);
  const taken = await orga!.post(`${base}/shortlist/take`, { data: { start: true } });
  expect(taken.ok()).toBe(true);
  type Finding = { stage: string; shortlist: { id: string }[]; rounds: { id: string }[] };
  let view = (await taken.json()) as Finding;
  // Everyone answers no to every destination; the last ballot ends the round.
  for (const api of apis) {
    const saved = await api.put(`${base}/rounds/${view.rounds.at(-1)!.id}/ballot`, {
      data: { answers: Object.fromEntries(view.shortlist.map((d) => [d.id, false])) },
    });
    expect(saved.ok()).toBe(true);
    view = (await saved.json()) as Finding;
  }
  expect(view.stage).toBe('noYes');

  // The organizer is asked to act, without the list of who still owes a vote.
  await signIn(page, organizer.inviteUrl);
  const upNext = page.locator('.ui-card').filter({ hasText: 'Jetzt dran' });
  await expect(upNext.locator('b').first()).toHaveText('Kein Ziel hat ein Ja');
  await expect(upNext).toContainText('Starte eine neue Vorrunde oder trage das Ziel ein.');
  await expect(upNext).not.toContainText('warten auf die Abstimmung');
  await upNext.getByRole('button', { name: 'Zum Ziel' }).click();
  await expect(page).toHaveURL(/\/planning$/);

  // A participant learns that an organizer takes the next step.
  const context = await browser.newContext(contextOptions(info));
  const annaPage = await context.newPage();
  await signIn(annaPage, anna.inviteUrl);
  const annaNext = annaPage.locator('.ui-card').filter({ hasText: 'Jetzt dran' });
  await expect(annaNext.locator('b').first()).toHaveText('Kein Ziel hat ein Ja');
  await expect(annaNext).toContainText(
    'Ein Organisator startet eine neue Vorrunde oder trägt das Ziel ein.',
  );
  await context.close();
  await Promise.all(apis.map((api) => api.dispose()));
});
