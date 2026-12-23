import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import {
  adminApi,
  asAdmin,
  BASE_URL,
  chosenWeekend,
  contextOptions,
  createPerson,
  createWeekend,
  day,
  frameAction,
  linkPath,
  open,
  signIn,
} from './support.ts';

/** The app on the home screen: display mode standalone, as iOS and Android report it (F1.5). */
async function homeScreenApp(browser: Browser, info: TestInfo): Promise<Page> {
  const context = await browser.newContext(contextOptions(info));
  await context.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string) =>
      query.includes('display-mode: standalone')
        ? ({ ...original(query), matches: true, media: query } as MediaQueryList)
        : original(query);
  });
  return context.newPage();
}

test('F1.3: without access the start page shows neither name, place nor date', async ({ page }) => {
  const api = await adminApi();
  const person = await createPerson(api, 'Geheim');
  await createWeekend(api, {
    title: 'Geheimes Weekend',
    startsOn: day(30),
    endsOn: day(33),
    destination: 'Porto',
    participants: [{ personId: person.person.id, role: 'participant' }],
  });
  for (const path of ['/', '/weekends', '/admin']) {
    await page.goto(path);
    await expect(page.getByText('Zugang nur mit persönlicher Einladung')).toBeVisible();
    const text = await page.locator('body').innerText();
    expect(text).not.toMatch(/\d/);
    expect(text).not.toContain('Geheim');
    expect(text).not.toContain('Porto');
  }
});

type Watched = { cspViolations: string[] };

test('the built UI loads under its Content-Security-Policy @browsers', async ({ page }, info) => {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as Watched).cspViolations = seen;
    document.addEventListener('securitypolicyviolation', (e) =>
      seen.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  const violations = () => page.evaluate(() => (window as unknown as Watched).cspViolations);
  const start = await page.goto('/');
  expect(start?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(start?.headers()['referrer-policy']).toBe('no-referrer');
  await expect(page.getByText('Zugang nur mit persönlicher Einladung')).toBeVisible();
  // The inline script of index.html has run: it chooses the colour scheme.
  await expect(page.locator('html')).toHaveAttribute('data-theme', /^(light|dark)$/);
  expect(await violations()).toEqual([]);

  const api = await adminApi();
  const { person, inviteUrl } = await createPerson(api, 'Strikt');
  await createWeekend(api, { participants: [{ personId: person.id, role: 'organizer' }] });
  await page.goto(linkPath(inviteUrl));
  await expect(page.getByRole('heading', { name: `Einladung für ${person.name}` })).toBeVisible();
  expect(await violations()).toEqual([]);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(chosenWeekend(page, info)).toBeVisible();
  await open(page, info, 'Verwaltung');
  await expect(page.getByRole('heading', { name: 'Teilnehmer' })).toBeVisible();
  expect(await violations()).toEqual([]);
});

test('F1.1: the invitation link signs in only with «Anmelden», without password', async ({
  page,
}) => {
  const api = await adminApi();
  const { person, inviteUrl } = await createPerson(api, 'Rasko');
  await page.goto(linkPath(inviteUrl));
  await expect(page.getByRole('heading', { name: `Einladung für ${person.name}` })).toBeVisible();
  expect((await page.request.get('/api/me')).status()).toBe(401);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.locator('.ui-app')).toBeVisible();
  expect(
    ((await (await page.request.get('/api/me')).json()) as { person: { name: string } }).person
      .name,
  ).toBe(person.name);
});

test('F1.2: the session stays after a restart of the browser @browsers', async ({
  page,
  browser,
}, info) => {
  const api = await adminApi();
  const { inviteUrl } = await createPerson(api, 'Sandor');
  await signIn(page, inviteUrl);
  const cookie = (await page.context().cookies()).find((c) => c.name === 'hangover_session');
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe('Lax');
  // A persistent cookie survives closing the browser: 400 days, WebKit on Linux keeps at most 365.
  expect(cookie!.expires * 1000).toBeGreaterThan(Date.now() + 364 * 86_400_000);
  const restarted = await browser.newContext({
    ...contextOptions(info),
    storageState: await page.context().storageState(),
  });
  const again = await restarted.newPage();
  await again.goto('/');
  await expect(again.locator('.ui-app')).toBeVisible();
  await restarted.close();
});

test('F1.4: replacing the link locks the old link and its devices', async ({
  page,
  browser,
}, info) => {
  const api = await adminApi();
  const { person, inviteUrl } = await createPerson(api, 'Renzo');
  await signIn(page, inviteUrl);

  const adminContext = await browser.newContext(contextOptions(info));
  await asAdmin(adminContext);
  const admin = await adminContext.newPage();
  await admin.goto('/');
  await open(admin, info, 'Verwaltung');
  await admin.getByRole('button', { name: `Einladungslink von ${person.name}` }).click();
  const dialog = admin.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Link ersetzen' }).click();
  await dialog.getByRole('button', { name: 'Ersetzen' }).click();
  const newLink = (await dialog.locator('.code').innerText()).trim();
  expect(newLink).toMatch(new RegExp(`^${BASE_URL}/e#[\\w-]{43}$`));
  await adminContext.close();

  await page.reload();
  await expect(page.getByText('Zugang nur mit persönlicher Einladung')).toBeVisible();
  await page.goto(linkPath(inviteUrl));
  await expect(page.getByText('Dieser Einladungslink gilt nicht mehr')).toBeVisible();
  await signIn(page, newLink);
});

test('F1.5: the app on the home screen signs in with a code of a signed-in device @browsers', async ({
  page,
  browser,
}, info) => {
  const api = await adminApi();
  const { person, inviteUrl } = await createPerson(api, 'Pöl');
  await signIn(page, inviteUrl);

  const app = await homeScreenApp(browser, info);
  await app.goto('/');
  await expect(app.getByText('Die abgelegte App ist noch nicht angemeldet')).toBeVisible();
  await app.getByLabel('Anmeldecode').fill('AAAA-AAAA');
  await app.getByRole('button', { name: 'Anmelden' }).click();
  await expect(app.getByText('Der Code gilt nicht oder ist abgelaufen.')).toBeVisible();

  await frameAction(page, info, 'Anmeldecode', 'Anmeldecode für die abgelegte App');
  const shown = page.getByRole('dialog').getByLabel('Anmeldecode');
  await expect(shown).toHaveText(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  await app.getByLabel('Anmeldecode').fill((await shown.innerText()).toLowerCase());
  await app.getByRole('button', { name: 'Anmelden' }).click();
  await expect(app.locator('.ui-app')).toBeVisible();
  const me = (await (await app.request.get('/api/me')).json()) as { person: { name: string } };
  expect(me.person.name).toBe(person.name);
  await app.context().close();
});

test('F1.5: the page of the invitation link shows a code for the app on the home screen @browsers', async ({
  page,
  browser,
}, info) => {
  const api = await adminApi();
  const { person, inviteUrl } = await createPerson(api, 'Mattis');
  await page.goto(linkPath(inviteUrl));
  await page.getByRole('button', { name: 'Anmeldecode für die abgelegte App' }).click();
  const code = page.getByLabel('Anmeldecode');
  await expect(code).toHaveText(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);

  const app = await homeScreenApp(browser, info);
  await app.goto('/');
  await app.getByLabel('Anmeldecode').fill(await code.innerText());
  await app.getByRole('button', { name: 'Anmelden' }).click();
  await expect(app.locator('.ui-app')).toBeVisible();
  const me = (await (await app.request.get('/api/me')).json()) as { person: { name: string } };
  expect(me.person.name).toBe(person.name);
  await app.context().close();
});

test('signing out on this device leads to the neutral page', async ({ page }, info) => {
  const api = await adminApi();
  const { person, inviteUrl } = await createPerson(api, 'Gast');
  await createWeekend(api, { participants: [{ personId: person.id, role: 'participant' }] });
  await signIn(page, inviteUrl);
  await expect(chosenWeekend(page, info)).toBeVisible();
  await frameAction(page, info, 'Abmelden', 'Auf diesem Gerät abmelden');
  await page.getByRole('dialog').getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByText('Zugang nur mit persönlicher Einladung')).toBeVisible();
  await page.goto('/');
  await expect(page.getByText('Zugang nur mit persönlicher Einladung')).toBeVisible();
});
