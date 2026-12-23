import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  adminApi,
  connected,
  contextOptions,
  controlled,
  createTeam,
  day,
  open,
  rects,
  signIn,
  unique,
  type Created,
} from './support.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** Organizer, Anna and Ben in a weekend ahead or, with `past`, in settlement. */
async function team(past = false) {
  const api = await adminApi();
  const { organizer, anna, ben, weekend, base } = await createTeam(api, {
    startsOn: past ? day(-10) : day(20),
    endsOn: past ? day(-7) : day(23),
    destination: 'Porto',
  });
  const all = [organizer, anna, ben].map((p) => ({ personId: p.person.id }));
  /** Expense through the API, paid by `payer`, shared by all. */
  const expense = async (title: string, amount: number, payer: Created, extra: Json = {}) => {
    const response = await api.put(`${base}/expenses/items/${crypto.randomUUID()}`, {
      data: {
        title,
        date: day(0),
        amount,
        currency: 'CHF',
        category: 'Restaurants',
        payers: [{ personId: payer.person.id }],
        shares: all,
        ...extra,
      },
    });
    expect(response.status()).toBe(200);
  };
  const overview = async () => (await (await api.get(`${base}/expenses`)).json()) as Json;
  return { api, organizer, anna, ben, weekend, base, expense, overview };
}

const dialogOf = (page: Page) => page.getByRole('dialog');
const row = (page: Page, text: string) =>
  page.locator('#content .list > li').filter({ hasText: text });

/** Tab of the Expenses page; «Salden» stands on the right on the desktop, without tab. */
async function tab(page: Page, name: string) {
  const button = page.getByRole('tab', { name, exact: true });
  if (await button.count()) await button.click();
}

test('F7.1, F7.3, F7.10 to F7.12, F7.18, F7.19, F10.5: several payers, own shares, receipt, history', async ({
  page,
}, info) => {
  const t = await team();
  const [anna, ben, orga] = [t.anna.person.name, t.ben.person.name, t.organizer.person.name];
  await signIn(page, t.anna.inviteUrl);
  await open(page, info, 'Ausgaben');
  await page.getByRole('button', { name: 'Neue Ausgabe' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Neue Ausgabe' });
  // Francs, today and all participants are given (F7.1).
  await expect(dialog.getByLabel('Währung')).toHaveValue('CHF');
  await expect(dialog.getByLabel('Datum')).toHaveValue(day(0));
  for (const name of [anna, ben, orga]) {
    await expect(dialog.locator('.shares').getByRole('checkbox', { name })).toBeChecked();
  }
  await dialog.getByLabel('Titel').fill('Nachtessen');
  await dialog.getByLabel('Betrag', { exact: true }).fill('100');
  await dialog.getByLabel('Betrag', { exact: true }).press('Enter');
  // percent and amount per person show after «Ungleich aufteilen».
  await expect(dialog.getByLabel(`Betrag für ${orga}`)).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Ungleich aufteilen' }).click();
  // B8: the first expense starts with the person created first, the organizer.
  await expect(dialog.getByLabel(`Betrag für ${orga}`)).toHaveValue('33.34');

  // Several payers: the further ones give their amount, the first carries the rest (F7.11).
  await dialog.getByLabel('Bezahlt von').selectOption('*');
  await dialog.locator('.payers').getByRole('checkbox', { name: ben }).check();
  const benPays = dialog.getByLabel(`Betrag von ${ben}`);
  await benPays.fill('120');
  await benPays.press('Enter');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Die weiteren Zahler ergeben 20.00 CHF zu viel.',
  );
  await benPays.fill('30');
  await benPays.press('Enter');
  await expect(dialog.getByLabel(`Betrag von ${anna}`)).toHaveValue('Rest 70.00');

  // A share by hand stays, the others share the rest (F7.10, B11).
  const annaShare = dialog.getByLabel(`Betrag für ${anna}`);
  await annaShare.fill('60');
  await annaShare.press('Enter');
  await expect(dialog.getByLabel(`Betrag für ${ben}`)).toHaveValue('20.00');
  await expect(dialog.getByLabel(`Betrag für ${orga}`)).toHaveValue('20.00');
  await expect(dialog.getByLabel(`Prozent für ${anna}`)).toHaveValue('60 %');

  // Receipt (F7.18): the photo shows at once.
  await dialog.getByLabel('Beleg aufnehmen').setInputFiles({
    name: 'beleg.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await expect(dialog.locator('.receipts img')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog).toHaveCount(0);
  await tab(page, 'Ausgaben');
  await expect(row(page, 'Nachtessen')).toContainText('Mehrere');
  await expect(row(page, 'Nachtessen')).toContainText('100.00 CHF');

  await expect
    .poll(async () => ((await t.overview()).expenses as Json[])[0]?.receipts.length)
    .toBe(1);
  const saved = ((await t.overview()).expenses as Json[])[0]!;
  expect(saved.payers).toEqual([
    { personId: t.anna.person.id, amount: 7_000 },
    { personId: t.ben.person.id, amount: 3_000 },
  ]);
  expect((saved.shares as Json[]).find((s) => s.personId === t.anna.person.id)).toMatchObject({
    amount: 6_000,
    manual: true,
  });

  await row(page, 'Nachtessen').click();
  const again = page.getByRole('dialog', { name: 'Ausgabe bearbeiten' });
  await expect(again.locator('.history')).toContainText(`${anna}: erfasst`);
  await expect(again.locator('.receipts img')).toHaveJSProperty('complete', true);
  expect(
    await again.locator('.receipts img').evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBeGreaterThan(0);
  await again.getByRole('button', { name: 'Abbrechen' }).click();

  // F10.5: the organizer overwrites the change from an older state; Anna gets a notice.
  const overwrite = await t.api.post(`${t.base}/mutations`, {
    data: {
      id: crypto.randomUUID(),
      type: 'expenses.expense',
      baseVersion: 1,
      payload: {
        id: saved.id,
        title: 'Znacht',
        date: saved.date,
        amount: saved.amount,
        currency: saved.currency,
        category: saved.category,
        payers: saved.payers,
        shares: saved.shares,
      },
    },
  });
  expect(overwrite.status()).toBe(200);
  await page.reload();
  const notice = page.locator('.ui-banner').filter({ hasText: 'überschrieben' });
  await expect(notice).toContainText('«Znacht» nach deiner Änderung überschrieben');
  await notice.getByRole('button', { name: 'Meldung schliessen' }).click();
  await expect(notice).toHaveCount(0);
  const own = async () =>
    ((await (await page.request.get(`${t.base}/expenses`)).json()) as Json).notices;
  await expect.poll(own).toEqual([]);
});

test('F7.5 to F7.7, F7.14: rate of the day, «Kurs fehlt», the organizer sets the rate', async ({
  page,
}, info) => {
  const t = await team();
  await signIn(page, t.organizer.inviteUrl);
  await open(page, info, 'Ausgaben');
  const capture = async (title: string, amount: string, currency: string, hint: RegExp) => {
    await page.getByRole('button', { name: 'Neue Ausgabe' }).first().click();
    const dialog = dialogOf(page);
    await dialog.getByLabel('Titel').fill(title);
    await dialog.getByLabel('Betrag', { exact: true }).fill(amount);
    await dialog.getByLabel('Währung').selectOption(currency);
    await expect(dialog.locator('.hint').first()).toHaveText(hint);
    return dialog;
  };
  const rate = 935_000_000 + (Number(day(0).slice(8, 10)) - 1) * 100_000;
  const chf = Math.round((18_650 * rate) / 1e9);
  const francs = `${(chf / 100).toFixed(2)} CHF`;
  let dialog = await capture('Hotel', '186.50', 'EUR', /^Tageskurs 0\.9\d+ vom .*, ergibt /);
  await expect(dialog.locator('.hint').first()).toContainText(francs);
  await dialog.getByRole('button', { name: 'Speichern' }).click();

  // An own category for the weekend (F7.14).
  dialog = await capture('Burek', '450', 'SEK', /^Kurs fehlt\./);
  await dialog.getByLabel('Kategorie').selectOption('Eigene Kategorie …');
  await dialog.getByLabel('Neue Kategorie').fill('Imbiss');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await tab(page, 'Ausgaben');
  await expect(row(page, 'Hotel')).toContainText(francs);
  await expect(row(page, 'Hotel')).toContainText('186.50 EUR');
  await expect(row(page, 'Burek')).toContainText('Kurs fehlt');
  await expect.poll(async () => (await t.overview()).categories).toContain('Imbiss');

  await open(page, info, 'Verwaltung');
  const sek = page.getByLabel('1 SEK in Franken');
  await expect(sek).toHaveValue('');
  await sek.fill('0.085');
  await sek.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Ausgaben neu umgerechnet');
  await expect(page.getByLabel('1 EUR in Franken')).toHaveValue(/^0\.9\d+$/);
  await open(page, info, 'Ausgaben');
  await tab(page, 'Ausgaben');
  await expect(row(page, 'Burek')).toContainText('38.25 CHF');

  // A rate with seven decimals comes back exactly as entered: 450 × 0.0853125 = 38.390625.
  await open(page, info, 'Verwaltung');
  await sek.fill('0.0853125001');
  await sek.press('Enter');
  await expect(page.getByText('Höchstens neun Nachkommastellen.')).toBeVisible();
  await sek.fill('0,0853125');
  await sek.press('Enter');
  await expect(sek).toHaveValue('0.0853125');
  await open(page, info, 'Ausgaben');
  await tab(page, 'Ausgaben');
  await expect(row(page, 'Burek')).toContainText('38.39 CHF');
});

test('F7.15, F7.16, F7.8, F7.9, N8: balances, ticking off moves nothing, costs', async ({
  page,
}, info) => {
  const t = await team();
  await t.expense('Fondue', 30_000, t.anna);
  await signIn(page, t.ben.inviteUrl);
  const [anna, ben, orga] = [t.anna.person.name, t.ben.person.name, t.organizer.person.name];

  // Own balance on the overview.
  await expect(page.locator('.ui-card').filter({ hasText: 'Mein Saldo' })).toContainText(
    '−100.00 CHF',
  );
  await open(page, info, 'Ausgaben');
  await tab(page, 'Salden');
  await page
    .locator('.ui-card')
    .filter({ hasText: 'Salden' })
    .locator('.list > li')
    .filter({ hasText: anna })
    .click();
  const person = page.getByRole('dialog', { name: anna });
  await expect(person).toContainText('200.00 CHF');
  await expect(person.locator('.list').first()).toContainText('Fondue300.00 CHF');
  await expect(person.locator('.list').last()).toContainText('Fondue100.00 CHF');
  await person.getByRole('button', { name: 'Schliessen' }).first().click();

  await tab(page, 'Abrechnen');
  const plan = page.locator('.ui-card').filter({ hasText: 'Ausgleichszahlungen' });
  await expect(plan.locator('.list > li')).toHaveText([
    `${ben} an ${anna}100.00 CHF`,
    `${orga} an ${anna}100.00 CHF`,
  ]);
  const steady = page.locator(
    '.ui-mobilebar > *, .ui-nav__item, .ui-bottomnav__item, #content .ui-card, #content .ui-tab, ' +
      '#content .list > li, #content .ui-btn',
  );
  const before = await rects(steady);
  await plan.getByRole('checkbox').first().check();
  await expect(page.getByRole('status')).toHaveText('Zahlung verbucht');
  await expect(plan.locator('.list > li').first()).toHaveClass('ticked-off');
  expect(await rects(steady), 'ticked').toEqual(before);
  await expect.poll(async () => ((await t.overview()).payments as Json[]).length).toBe(1);
  const [payment] = (await t.overview()).payments as Json[];
  expect(payment).toMatchObject({
    fromId: t.ben.person.id,
    toId: t.anna.person.id,
    amount: 10_000,
  });
  await plan.getByRole('checkbox').first().uncheck();
  await expect(page.getByRole('status')).toHaveText('Zahlung entfernt');
  expect(await rects(steady), 'unticked').toEqual(before);
  await expect.poll(async () => ((await t.overview()).payments as Json[]).length).toBe(0);

  await tab(page, 'Kosten');
  const costs = page.locator('.ui-card').filter({ hasText: 'Gesamtausgaben' });
  await expect(costs.locator('.total')).toHaveText('300.00 CHF');
  await expect(costs.locator('.bar > li').filter({ hasText: ben })).toContainText('100.00 CHF');
  await costs.getByRole('button', { name: 'Kategorien' }).click();
  await expect(costs.locator('.bar > li').filter({ hasText: 'Restaurants' })).toContainText(
    '300.00 CHF100 %',
  );
});

test('F7.17: the settlement downloads as PDF and as Excel file @browsers', async ({
  page,
}, info) => {
  const t = await team();
  await t.expense('Fondue', 30_000, t.anna);
  await signIn(page, t.anna.inviteUrl);
  await open(page, info, 'Ausgaben');
  await tab(page, 'Abrechnen');
  for (const [label, start] of [
    ['PDF', '%PDF-'],
    ['Excel', 'PK'],
  ] as const) {
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: label }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^Abrechnung.*\.(pdf|xlsx)$/);
    const bytes = readFileSync((await file.path())!);
    expect(bytes.subarray(0, start.length).toString('latin1')).toBe(start);
  }
});

test('F6.5: an expense for an excursion suggests the persons signed up', async ({ page }, info) => {
  const t = await team();
  const title = unique('Surfkurs');
  const created = await t.api.post(`${t.base}/program/items`, {
    data: { kind: 'excursion', title, startsAt: `${day(21)}T09:00:00.000Z` },
  });
  expect(created.status()).toBe(201);
  const item = ((await created.json()) as Json).items.find((i: Json) => i.title === title);
  await signIn(page, t.anna.inviteUrl);
  const signUp = await page.request.put(`${t.base}/program/items/${item.id}/attendance`, {
    data: { attending: true },
  });
  expect(signUp.status()).toBe(200);
  // The device loads the state with the sign-up.
  await page.reload();
  await open(page, info, 'Programm');
  await page.locator('#content').getByText(title).first().click();
  await dialogOf(page).getByRole('button', { name: 'Ausgabe erfassen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Neue Ausgabe' });
  await expect(dialog.getByLabel('Titel')).toHaveValue(title);
  await expect(dialog.getByLabel('Kategorie')).toHaveValue('Entertainment');
  const shares = dialog.locator('.shares');
  await expect(shares.getByRole('checkbox', { name: t.anna.person.name })).toBeChecked();
  await expect(shares.getByRole('checkbox', { name: t.ben.person.name })).not.toBeChecked();
  await expect(shares.getByRole('checkbox', { name: t.organizer.person.name })).not.toBeChecked();
});

test('F6.5: an expense for an excursion without sign-ups suggests all participants', async ({
  page,
}, info) => {
  const t = await team();
  const title = unique('Stadtführung');
  const created = await t.api.post(`${t.base}/program/items`, {
    data: { kind: 'excursion', title, startsAt: `${day(21)}T09:00:00.000Z` },
  });
  expect(created.status()).toBe(201);
  await signIn(page, t.anna.inviteUrl);
  await open(page, info, 'Programm');
  await page.locator('#content').getByText(title).first().click();
  await dialogOf(page).getByRole('button', { name: 'Ausgabe erfassen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Neue Ausgabe' });
  await expect(dialog.getByLabel('Titel')).toHaveValue(title);
  const shares = dialog.locator('.shares');
  for (const p of [t.anna, t.ben, t.organizer]) {
    await expect(shares.getByRole('checkbox', { name: p.person.name })).toBeChecked();
  }
});

test('F7.3, F7.5: a negative percentage shows a message, every currency of the catalogue is offered', async ({
  page,
}, info) => {
  const t = await team();
  const anna = t.anna.person.name;
  await signIn(page, t.anna.inviteUrl);
  await open(page, info, 'Ausgaben');
  await page.getByRole('button', { name: 'Neue Ausgabe' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Neue Ausgabe' });
  // CHF, EUR, GBP and USD first, then the others by code, also those outside Europe (F7.5).
  const options = await dialog.getByLabel('Währung').locator('option').allTextContents();
  expect(options.slice(0, 5)).toEqual(['CHF', 'EUR', 'GBP', 'USD', 'AED']);
  expect(options).toContain('JPY');
  await dialog.getByLabel('Titel').fill('Nachtessen');
  await dialog.getByLabel('Betrag', { exact: true }).fill('100');
  await dialog.getByLabel('Betrag', { exact: true }).press('Enter');
  await dialog.getByRole('button', { name: 'Ungleich aufteilen' }).click();
  const annaShare = dialog.getByLabel(`Betrag für ${anna}`);
  const before = await annaShare.inputValue();
  const percent = dialog.getByLabel(`Prozent für ${anna}`);
  await percent.fill('-10');
  await percent.press('Enter');
  await expect(dialog.getByRole('alert')).toHaveText('Ein Prozentwert kann nicht negativ sein.');
  await expect(annaShare).toHaveValue(before);
});

test('F10.4: without connection expenses take input, everything else is only readable', async ({
  page,
  context,
}, info) => {
  const t = await team();
  await signIn(page, t.organizer.inviteUrl);
  await open(page, info, 'Ausgaben');
  await controlled(page);
  await connected(context, false);
  await expect(page.locator('.offline-bar')).toHaveText(
    'Keine Verbindung. Ausgaben lassen sich erfassen, alles andere ist nur lesbar.',
  );
  await expect(page.getByRole('button', { name: 'Neue Ausgabe' }).first()).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Neue Zahlung' })).toBeDisabled();
  await tab(page, 'Abrechnen');
  await expect(page.getByRole('button', { name: 'PDF' })).toBeDisabled();
  await open(page, info, 'Planung');
  await page.getByRole('tab', { name: /Zusagen/ }).click();
  for (const answer of ['Ja', 'Vielleicht', 'Nein']) {
    await expect(
      page.getByRole('group', { name: 'Zu- oder Absage' }).getByRole('button', { name: answer }),
    ).toBeDisabled();
  }
  await open(page, info, 'Verwaltung');
  await expect(page.getByLabel('Titel')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Ausserhalb' }).first()).toBeDisabled();
  await connected(context, true);
  await expect(page.getByLabel('Titel')).toBeEnabled();
});

test('D6: in the archive expenses are read only, nothing takes input', async ({ page }, info) => {
  const t = await team(true);
  await t.expense('Fondue', 30_000, t.anna);
  expect((await t.api.post(`${t.base}/close`)).status()).toBe(200);
  await signIn(page, t.anna.inviteUrl);
  await open(page, info, 'Ausgaben');
  await expect(page.getByRole('button', { name: 'Neue Ausgabe' }).first()).toBeDisabled();
  await tab(page, 'Ausgaben');
  await row(page, 'Fondue').click();
  const dialog = page.getByRole('dialog', { name: 'Fondue' });
  await expect(dialog.getByLabel('Titel')).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Speichern' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Löschen' })).toHaveCount(0);
});

test('F7.20: the same settlement payment ticked on two devices counts once', async ({
  page,
  browser,
}, info) => {
  const t = await team();
  await t.expense('Fondue', 30_000, t.anna);
  const [anna, ben] = [t.anna.person.name, t.ben.person.name];
  const other = await browser.newContext(contextOptions(info));
  const second = await other.newPage();
  await signIn(page, t.ben.inviteUrl);
  await signIn(second, t.anna.inviteUrl);
  for (const device of [page, second]) {
    await open(device, info, 'Ausgaben');
    await tab(device, 'Abrechnen');
  }
  const line = (device: Page) =>
    device
      .locator('.ui-card')
      .filter({ hasText: 'Ausgleichszahlungen' })
      .locator('.list > li')
      .filter({ hasText: `${ben} an ${anna}` });
  // Anna's device keeps the state from before Ben's tick: it hears of nothing new meanwhile.
  const { version } = (await (await t.api.get(`${t.base}/snapshot`)).json()) as Json;
  await second.route('**/snapshot*', (route) => route.fulfill({ json: { version } }));
  await line(page).getByRole('checkbox').check();
  await expect.poll(async () => ((await t.overview()).payments as Json[]).length).toBe(1);
  await line(second).getByRole('checkbox').check();
  await expect(second.getByRole('status')).toHaveText('Zahlung verbucht');
  // Her order is confirmed without effect; with the state of the server her line stays ticked.
  await second.unroute('**/snapshot*');
  await second.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(line(second)).toHaveClass('ticked-off');
  await expect(line(second).getByRole('checkbox')).toBeChecked();
  expect(((await t.overview()).payments as Json[]).length).toBe(1);
  await expect(second.locator('#content .ui-banner')).toHaveCount(0);
  await other.close();
});

test('F10.8: an entry the server refuses stays with reason and content until discarded', async ({
  page,
  context,
}, info) => {
  const t = await team(true);
  await signIn(page, t.anna.inviteUrl);
  await open(page, info, 'Ausgaben');
  await controlled(page);
  await connected(context, false);
  await page.getByRole('button', { name: 'Neue Ausgabe' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Neue Ausgabe' });
  await dialog.getByLabel('Titel').fill('Taxi');
  await dialog.getByLabel('Betrag', { exact: true }).fill('48');
  await dialog.getByLabel('Betrag', { exact: true }).press('Enter');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status')).toHaveText('Auf dem Gerät gespeichert');
  // Meanwhile the organizer closes the weekend; the server refuses the expense (D6).
  expect((await t.api.post(`${t.base}/close`)).status()).toBe(200);
  await connected(context, true);
  await expect(page.getByRole('status')).toHaveText('1 Eintrag wurde abgelehnt');
  const note = page.locator('#content .ui-banner').filter({ hasText: 'nicht übernommen' });
  await expect(note).toContainText('1 Eintrag wurde nicht übernommen.');
  // It stays on the device, also after opening the app again.
  await page.reload();
  await note.getByRole('button', { name: 'Ansehen' }).click();
  const list = page.getByRole('dialog', { name: 'Nicht übernommene Einträge' });
  await expect(list).toContainText('Ausgabe «Taxi»');
  await expect(list).toContainText('Das Weekend ist inzwischen abgeschlossen.');
  await expect(list).toContainText('Betrag: 48.00 CHF');
  await expect(list.getByRole('button', { name: 'Kopieren' })).toBeVisible();
  await list.getByRole('button', { name: 'Verwerfen' }).click();
  await expect(list).toContainText('Alle verworfen.');
  await list.getByRole('button', { name: 'Schliessen' }).last().click();
  await expect(note).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.ui-app')).toBeVisible();
  await expect(page.locator('#content .ui-card').first()).toBeVisible();
  await expect(note).toHaveCount(0);
});

test('F10.10: an open form names who changed it meanwhile, saving reports the overwrite', async ({
  page,
  browser,
}, info) => {
  const t = await team();
  await t.expense('Nachtessen', 30_000, t.anna);
  const id = ((await t.overview()).expenses as Json[])[0]!.id as string;
  const all = [t.organizer, t.anna, t.ben].map((p) => ({ personId: p.person.id }));
  // The organizer on a device of his own, beside the administrator of the API.
  const orgaContext = await browser.newContext(contextOptions(info));
  const orgaPage = await orgaContext.newPage();
  await signIn(orgaPage, t.organizer.inviteUrl);
  const change = async (over: Json, by = t.api) => {
    const response = await by.put(`${t.base}/expenses/items/${id}`, {
      data: {
        title: 'Nachtessen',
        date: day(0),
        amount: 30_000,
        currency: 'CHF',
        category: 'Restaurants',
        payers: [{ personId: t.anna.person.id }],
        shares: all,
        ...over,
      },
    });
    expect(response.status()).toBe(200);
  };
  await signIn(page, t.anna.inviteUrl);
  await open(page, info, 'Ausgaben');
  await tab(page, 'Ausgaben');
  await row(page, 'Nachtessen').click();
  const dialog = page.getByRole('dialog', { name: 'Ausgabe bearbeiten' });
  const amount = dialog.getByLabel('Betrag', { exact: true });
  await expect(amount).toHaveValue('300.00');
  const hint = dialog.locator('p.hint.hint--rate');
  const pull = () => page.evaluate(() => window.dispatchEvent(new Event('online')));

  await change({ amount: 36_000 });
  await pull();
  const admin = ((await t.overview()).history as Json[])[0]!.personName as string;
  await expect(hint).toContainText(`${admin} hat die Ausgabe inzwischen geändert.`);
  await hint.getByRole('button', { name: 'Neu laden' }).click();
  await expect(amount).toHaveValue('360.00');
  await expect(hint).toHaveText('');

  // Changed twice more; the hint names the person of the last change.
  await change({ amount: 36_000, title: 'Znacht' });
  await pull();
  await expect(hint).toContainText(`${admin} hat die Ausgabe inzwischen geändert.`);
  await change({ amount: 36_000, title: 'Znacht am See' }, orgaPage.request);
  await pull();
  const orga = t.organizer.person.name;
  await expect(hint).toContainText(`${orga} hat die Ausgabe inzwischen geändert.`);
  // Saving without loading overwrites it and reports it to the organizer (F10.5).
  await dialog.getByLabel('Titel').fill('Nachtessen am See');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect
    .poll(async () => ((await t.overview()).expenses as Json[])[0]!.title)
    .toBe('Nachtessen am See');
  const notices = (await (await orgaPage.request.get(`${t.base}/expenses`)).json()) as Json;
  expect((notices.notices as Json[]).length).toBe(1);
  await orgaContext.close();
});

test('F7.21: closing waits until every expense has a rate', async ({ page }, info) => {
  const t = await team(true);
  await t.expense('Burek', 1_200_000, t.anna, { currency: 'RSD' });
  await signIn(page, t.organizer.inviteUrl);
  await open(page, info, 'Ausgaben');
  await tab(page, 'Abrechnen');
  const card = page.locator('.ui-card').filter({ hasText: 'Weekend abschliessen' });
  const close = card.getByRole('button', { name: 'Weekend abschliessen' });
  await expect(card).toContainText('Kurs fehlt: Burek (12’000.00 RSD)');
  await expect(close).toBeDisabled();
  expect((await t.api.post(`${t.base}/close`)).status()).toBe(409);
  const rate = await t.api.put(`${t.base}/expenses/rates/RSD`, { data: { rate: '0.007809' } });
  expect(rate.status()).toBe(200);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(close).toBeEnabled();
  await expect(card).toContainText('Verschiebt das Weekend ins Archiv');
});
