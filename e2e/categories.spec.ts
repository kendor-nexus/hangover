// Categories of the expenses in the Manage view (F7.22, F7.14).
import { expect, test, type Page } from '@playwright/test';
import {
  adminApi,
  asAdmin,
  createPerson,
  createWeekend,
  day,
  isPhone,
  open,
  signIn,
  unique,
} from './support.ts';

const card = (page: Page) => page.locator('.ui-card').filter({ hasText: /^\s*Kategorien/ });
const row = (page: Page, name: string) =>
  card(page).locator('.list > li').filter({ hasText: name });

test('F7.22: the administrator adds, renames, orders, hides and removes categories', async ({
  page,
}, info) => {
  const api = await adminApi();
  const orga = await createPerson(api, 'Orga');
  const weekend = await createWeekend(api, {
    startsOn: day(10),
    endsOn: day(13),
    destination: 'Porto',
    participants: [{ personId: orga.person.id, role: 'organizer' }],
  });
  await asAdmin(page.context());
  await page.goto('/');
  await open(page, info, 'Verwaltung');
  await expect(card(page)).toBeVisible();
  // The defaults are there, in this order.
  // A new installation starts with the English defaults (F7.22, migration 0078).
  const defaults = ['Transport', 'Groceries', 'Restaurants', 'Entertainment', 'Lodging'];
  for (const name of defaults) await expect(row(page, name)).toBeVisible();

  // Add. The category goes to the end.
  const first = unique('Getränke');
  await card(page).getByRole('button', { name: 'Kategorie', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(first);
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(row(page, first)).toContainText('unbenutzt');
  const names = () => card(page).locator('.list > li b').allTextContents();
  // Other tests change the list at the same time: places are compared with a neighbour.
  const at = async (name: string) => (await names()).indexOf(name);
  expect(await at(first)).toBeGreaterThan(await at('Lodging'));

  // Order: the arrows of the ends are disabled; up and down.
  const rows = card(page).locator('.list > li');
  await expect(rows.first().getByRole('button', { name: /nach oben$/ })).toBeDisabled();
  await expect(rows.last().getByRole('button', { name: /nach unten$/ })).toBeDisabled();
  const above = (await names())[(await at(first)) - 1]!;
  // A move refused because the list changed meanwhile reloads it; then it is tried again.
  const move = async (direction: 'oben' | 'unten', done: () => Promise<boolean>) =>
    expect(async () => {
      if (!(await done())) {
        await card(page)
          .getByRole('button', { name: `${first} nach ${direction}` })
          .click();
      }
      await expect.poll(done, { timeout: 2_000 }).toBe(true);
    }).toPass();
  await move('oben', async () => (await at(first)) < (await at(above)));
  await move('unten', async () => (await at(first)) > (await at(above)));

  // Rename.
  const second = unique('Mitbringsel');
  await row(page, first).locator('.button-row').click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(second);
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(row(page, second)).toBeVisible();
  await expect(row(page, first)).toHaveCount(0);

  // A name exists once.
  await card(page).getByRole('button', { name: 'Kategorie', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Name').fill(second.toUpperCase());
  await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('schon');
  await page.getByRole('dialog').getByRole('button', { name: 'Abbrechen' }).click();

  // Used by an expense: it can only be hidden, the expense keeps it; renaming follows.
  const base = `/api/weekends/${weekend.id}`;
  const saved = await api.put(`${base}/expenses/items/${crypto.randomUUID()}`, {
    data: {
      title: 'Kategorie-Test',
      date: day(0),
      amount: 1000,
      currency: 'CHF',
      category: second,
      payers: [{ personId: orga.person.id }],
      shares: [{ personId: orga.person.id }],
    },
  });
  expect(saved.status()).toBe(200);
  await page.reload();
  await open(page, info, 'Verwaltung');
  await expect(row(page, second)).toContainText('1 Ausgabe');
  await row(page, second).locator('.button-row').click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Entfernen' })).toHaveCount(0);
  const third = unique('Souvenirs');
  await dialog.getByLabel('Name').fill(third);
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(row(page, third)).toContainText('1 Ausgabe');
  const used = (await (await api.get(`${base}/expenses`)).json()) as {
    expenses: { category: string }[];
    categories: string[];
  };
  expect(used.expenses[0]!.category).toBe(third);
  await row(page, third).locator('.button-row').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Ausblenden' }).click();
  await expect(row(page, third)).toContainText('ausgeblendet');
  // Hidden: the weekend that uses it still shows it, another one does not offer it.
  const own = (await (await api.get(`${base}/expenses`)).json()) as { categories: string[] };
  expect(own.categories).toContain(third);
  const other = await createWeekend(api, {
    participants: [{ personId: orga.person.id, role: 'organizer' }],
  });
  const elsewhere = (await (await api.get(`/api/weekends/${other.id}/expenses`)).json()) as {
    categories: string[];
  };
  expect(elsewhere.categories).not.toContain(third);
  await row(page, third).locator('.button-row').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Einblenden' }).click();
  await expect(row(page, third)).not.toContainText('ausgeblendet');

  // An unused one is removed.
  const spare = unique('Reserve');
  await card(page).getByRole('button', { name: 'Kategorie', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Name').fill(spare);
  await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
  await row(page, spare).locator('.button-row').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Entfernen' }).click();
  await expect(row(page, spare)).toHaveCount(0);

  if (isPhone(info)) {
    for (const [width, height] of [
      [320, 658],
      [360, 698],
    ] as const) {
      await page.setViewportSize({ width, height });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
      for (const button of await card(page).locator('.ui-btn').all()) {
        const box = (await button.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
    }
  }
});

test('F7.22: a device offers a category added in the admin page after its next comparison and no longer a hidden one', async ({
  page,
}, info) => {
  const api = await adminApi();
  const orga = await createPerson(api, 'Orga');
  await createWeekend(api, {
    startsOn: day(10),
    endsOn: day(13),
    destination: 'Porto',
    participants: [{ personId: orga.person.id, role: 'organizer' }],
  });
  await signIn(page, orga.inviteUrl);
  await open(page, info, 'Ausgaben');
  const choice = async () => {
    await page.getByRole('button', { name: 'Neue Ausgabe' }).first().click();
    const select = page.getByRole('dialog').getByLabel('Kategorie');
    const options = await select.locator('option').allTextContents();
    const chosen = await select.inputValue();
    await page.getByRole('dialog').getByRole('button', { name: 'Abbrechen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    return { options, chosen };
  };
  // The proposal comes from the list (Restaurants is never renamed by a test).
  expect((await choice()).chosen).toBe('Restaurants');

  const added = unique('Getränke');
  const created = await api.post('/api/expense-categories', { data: { name: added } });
  expect(created.status()).toBe(200);
  const entry = (
    (await created.json()) as { categories: { id: string; name: string }[] }
  ).categories.find((c) => c.name === added)!;
  // The weekend is unchanged; the stamp of the list makes the device load its state again.
  await page.reload();
  await open(page, info, 'Ausgaben');
  await expect.poll(async () => (await choice()).options).toContain(added);

  await api.patch(`/api/expense-categories/${entry.id}`, { data: { hidden: true } });
  await page.reload();
  await open(page, info, 'Ausgaben');
  await expect.poll(async () => (await choice()).options).not.toContain(added);
  await api.delete(`/api/expense-categories/${entry.id}`);
});

test('F7.22, F7.14: an organizer sees no list of categories; a participant still adds an own one', async ({
  page,
}, info) => {
  const api = await adminApi();
  const orga = await createPerson(api, 'Orga');
  await createWeekend(api, {
    startsOn: day(10),
    endsOn: day(13),
    destination: 'Porto',
    participants: [{ personId: orga.person.id, role: 'organizer' }],
  });
  await signIn(page, orga.inviteUrl);
  await open(page, info, 'Verwaltung');
  await expect(page.getByRole('heading', { name: 'Wechselkurse' })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  expect((await page.request.get('/api/expense-categories')).status()).toBe(403);

  await open(page, info, 'Ausgaben');
  await page.getByRole('button', { name: 'Neue Ausgabe' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Kategorie').selectOption('*');
  const own = unique('Eigene');
  await dialog.getByLabel('Neue Kategorie').fill(own);
  await dialog.getByLabel('Titel').fill('Eigene Kategorie');
  await dialog.getByLabel('Betrag', { exact: true }).fill('10');
  await dialog.getByLabel('Betrag', { exact: true }).press('Enter');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Neue Ausgabe' }).first().click();
  await expect(page.getByRole('dialog').getByLabel('Kategorie')).toContainText(own);
});
