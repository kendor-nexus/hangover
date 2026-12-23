// Enter in a form dialog sends it, except from fields where Enter does something else (docs/04-impl.md, UI).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, request, test, type APIRequestContext } from '@playwright/test';
import {
  adminApi,
  asAdmin,
  BASE_URL,
  createPerson,
  createWeekend,
  day,
  open,
  ROOT,
  signIn,
  unique,
  type Created,
} from './support.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** API in the name of a person, signed in with her invitation link. */
async function apiOf(who: Created): Promise<APIRequestContext> {
  const api = await request.newContext({ baseURL: BASE_URL });
  const token = new URL(who.inviteUrl).hash.slice(1);
  expect((await api.post('/api/auth/invite/session', { data: { token } })).ok()).toBe(true);
  return api;
}

test('N4: Enter submits the form dialogs of the frame', async ({ page }, info) => {
  const api = await adminApi();
  const own = await createPerson(api, 'Enter');
  await asAdmin(page.context());
  await page.goto('/');

  // Neues Weekend: Enter in the title creates it, with only the own person.
  await open(page, info, 'Weekends');
  await page.getByRole('button', { name: 'Neues Weekend' }).click();
  let dialog = page.getByRole('dialog', { name: 'Neues Weekend' });
  await expect(dialog.getByRole('button', { name: 'Anlegen' })).toBeEnabled();
  const checked = dialog.getByRole('checkbox', { checked: true });
  while (await checked.count()) await checked.first().uncheck();
  await dialog.getByRole('checkbox', { name: own.person.name }).check();
  const title = unique('Weekend Enter');
  await dialog.getByLabel('Titel').fill(title);
  await dialog.getByLabel('Titel').press('Enter');
  await expect(page.getByRole('status')).toHaveText('Weekend angelegt');
  await expect(page.getByRole('heading', { name: title })).toBeVisible();

  // Neue Person: Enter in the name saves her and shows the invitation.
  await open(page, info, 'Verwaltung');
  await page.getByRole('button', { name: 'Person', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Neue Person' });
  const name = unique('Enter');
  await dialog.getByLabel('Name').fill(name);
  const role = dialog.getByRole('group', { name: 'Rolle' });
  if (await role.count()) await role.getByRole('button', { name: 'Nicht dabei' }).click();
  await dialog.getByLabel('Name').press('Enter');
  dialog = page.getByRole('dialog', { name: `Einladung für ${name}` });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Schliessen' }).click();
  await expect(dialog).toBeHidden();

  // «Schlüssel für eine KI»: Enter in the name creates the key.
  const keys = page.locator('.ui-card', { has: page.getByRole('heading', { name: 'KI-Zugriff' }) });
  await keys.getByRole('button', { name: 'Schlüssel', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Schlüssel für eine KI' });
  const keyName = unique('Enter');
  await dialog.getByLabel('Name').fill(keyName);
  await dialog.getByLabel('Name').press('Enter');
  dialog = page.getByRole('dialog', { name: 'Schlüssel erstellt' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Schliessen' }).click();
  const { keys: list } = (await (await api.get('/api/keys')).json()) as Json;
  const key = (list as Json[]).find((k) => k.name === keyName)!;
  expect((await api.delete(`/api/keys/${key.id}`)).ok()).toBe(true);

  // Neue Kategorie: the field saved with Enter before the form did; it still saves just once.
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/expense-categories')
      posts.push(r.url());
  });
  const categories = page.locator('.ui-card').filter({ hasText: /^\s*Kategorien/ });
  await categories.getByRole('button', { name: 'Kategorie', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Neue Kategorie' });
  const category = unique('Enter');
  await dialog.getByLabel('Name').fill(category);
  await dialog.getByLabel('Name').press('Enter');
  await expect(dialog).toBeHidden();
  await expect(categories.locator('.list > li').filter({ hasText: category })).toHaveCount(1);
  expect(posts).toHaveLength(1);
  const { categories: all } = (await (await api.get('/api/expense-categories')).json()) as Json;
  const created = (all as Json[]).find((c) => c.name === category)!;
  expect((await api.delete(`/api/expense-categories/${created.id}`)).ok()).toBe(true);
});

test('F11.7, N8: the hint on withdrawing the administrator flag holds its line from the start', async ({
  page,
}, info) => {
  const api = await adminApi();
  const name = unique('Admin Hinweis');
  const response = await api.post('/api/persons', { data: { name, isAdmin: true } });
  expect(response.status()).toBe(201);
  const { person } = (await response.json()) as Created;
  await asAdmin(page.context());
  await page.goto('/');
  await open(page, info, 'Verwaltung');
  await page.locator('.button-row').filter({ hasText: name }).click();
  const dialog = page.getByRole('dialog', { name });
  const flag = dialog.getByRole('checkbox', { name: 'Administrator' });
  await expect(flag).toBeChecked();
  const hint = dialog.getByText(`Mit dem Kennzeichen verliert ${name} die Schlüssel`);
  await expect(hint).toBeHidden();
  const place = async () => {
    const box = (await dialog.boundingBox())!;
    const save = (await dialog.getByRole('button', { name: 'Speichern' }).boundingBox())!;
    return { top: box.y, height: box.height, save: save.y };
  };
  const before = await place();
  await flag.uncheck();
  await expect(hint).toBeVisible();
  expect(await place(), 'with the hint').toEqual(before);
  await flag.check();
  await expect(hint).toBeHidden();
  expect(await place(), 'without the hint again').toEqual(before);
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dialog).toBeHidden();
  const reset = await api.patch(`/api/persons/${person.id}`, { data: { name, isAdmin: false } });
  expect(reset.ok()).toBe(true);
});

test('N4: Enter submits the dialogs of the date poll, a note takes a new line', async ({
  page,
}, info) => {
  const api = await adminApi();
  const organizer = await createPerson(api, 'Orga');
  const ben = await createPerson(api, 'Ben');
  await createWeekend(api, {
    participants: [
      { personId: organizer.person.id, role: 'organizer' },
      { personId: ben.person.id, role: 'participant' },
    ],
  });
  await signIn(page, organizer.inviteUrl);
  await open(page, info, 'Planung');

  // «Vorschlag hinzufügen»: Enter in a date field adds it.
  await page.getByRole('button', { name: 'Vorschlag hinzufügen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Vorschlag hinzufügen' });
  await dialog.getByLabel('Beginn').fill(day(100));
  await dialog.getByLabel('Ende').fill(day(103));
  await dialog.getByLabel('Ende').press('Enter');
  await expect(page.getByRole('status')).toHaveText('Vorschlag hinzugefügt');

  // The answer of another person: Enter in the note is a new line, the dialog stays.
  await page
    .locator('.ui-card')
    .filter({ hasText: 'Termin festlegen' })
    .getByRole('button', { name: 'Festlegen' })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Festlegen' }).click();
  await expect(page.getByRole('status')).toHaveText('Termin festgelegt');
  const row = page.locator('.list > li').filter({ hasText: ben.person.name });
  await row.getByRole('button', { name: /Antwort von .* eintragen/ }).click();
  const proxy = page.getByRole('dialog', { name: `Antwort von ${ben.person.name}` });
  const note = proxy.getByLabel('Bemerkung');
  await note.fill('Per Telefon');
  await note.press('Enter');
  await note.pressSequentially('zugesagt');
  await expect(note).toHaveValue('Per Telefon\nzugesagt');
  await expect(proxy).toBeVisible();
  await proxy.getByRole('button', { name: 'Speichern' }).click();
  await expect(row).toContainText('Per Telefon');
});

test('N4: Enter submits the dialogs of program and expenses, not from the amount', async ({
  page,
}, info) => {
  const api = await adminApi();
  const organizer = await createPerson(api, 'Orga');
  const anna = await createPerson(api, 'Anna');
  const weekend = await createWeekend(api, {
    startsOn: day(20),
    endsOn: day(23),
    destination: 'Porto',
    participants: [
      { personId: organizer.person.id, role: 'organizer' },
      { personId: anna.person.id, role: 'participant' },
    ],
  });
  const overview = async () =>
    (await (await api.get(`/api/weekends/${weekend.id}/expenses`)).json()) as Json;
  await signIn(page, organizer.inviteUrl);

  // Neuer Eintrag: Enter in the remark is a new line, Enter in the title saves.
  await open(page, info, 'Programm');
  await page.getByRole('button', { name: 'Neuer Eintrag' }).click();
  let dialog = page.getByRole('dialog', { name: 'Neuer Eintrag' });
  const remark = dialog.getByLabel('Bemerkung');
  await remark.fill('Treffpunkt');
  await remark.press('Enter');
  await expect(remark).toHaveValue('Treffpunkt\n');
  const title = unique('Stadtrundgang');
  await dialog.getByLabel('Titel').fill(title);
  await dialog.locator('input[type=time]').first().fill('09:15');
  await dialog.getByLabel('Titel').press('Enter');
  await expect(page.getByRole('status')).toHaveText('Eintrag angelegt');
  await expect(page.locator('.entry', { hasText: title })).toBeVisible();

  // Neue Ausgabe: Enter in the amount takes it and saves nothing; Enter in the title saves.
  await open(page, info, 'Ausgaben');
  await page.getByRole('button', { name: 'Neue Ausgabe' }).first().click();
  dialog = page.getByRole('dialog', { name: 'Neue Ausgabe' });
  await dialog.getByLabel('Titel').fill('Apéro');
  const amount = dialog.getByLabel('Betrag', { exact: true });
  await amount.fill('42');
  await amount.press('Enter');
  await expect(amount).toHaveValue('42.00');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveText('');
  await dialog.getByLabel('Titel').press('Enter');
  await expect(dialog).toBeHidden();
  await expect.poll(async () => ((await overview()).expenses as Json[]).length).toBe(1);
  expect(((await overview()).expenses as Json[])[0]).toMatchObject({
    title: 'Apéro',
    amount: 4200,
  });

  // Neue Zahlung: Enter in the amount saves, since there it takes nothing.
  await page.getByRole('button', { name: 'Neue Zahlung' }).click();
  dialog = page.getByRole('dialog', { name: 'Neue Zahlung' });
  await dialog.getByLabel('Betrag in CHF').fill('15');
  await dialog.getByLabel('Betrag in CHF').press('Enter');
  await expect(dialog).toBeHidden();
  await expect.poll(async () => ((await overview()).payments as Json[]).length).toBe(1);
  expect(((await overview()).payments as Json[])[0]).toMatchObject({
    fromId: organizer.person.id,
    toId: anna.person.id,
    amount: 1500,
  });
});

test('N4: Enter submits the dialogs of the destination finding', async ({ page }, info) => {
  const api = await adminApi();
  const team = [
    await createPerson(api, 'Orga'),
    await createPerson(api, 'Anna'),
    await createPerson(api, 'Ben'),
  ];
  const weekend = await createWeekend(api, {
    startsOn: day(200),
    endsOn: day(203),
    participants: team.map((who, i) => ({
      personId: who.person.id,
      role: i === 0 ? ('organizer' as const) : ('participant' as const),
    })),
  });
  const base = `/api/weekends/${weekend.id}`;
  for (const who of team) {
    const confirmed = await api.patch(`${base}/responses/${who.person.id}`, {
      data: { answer: 'yes' },
    });
    expect(confirmed.status()).toBe(200);
  }
  const apis = await Promise.all(team.map(apiOf));
  const reference = JSON.parse(
    readFileSync(path.join(ROOT, 'shared/fixtures/shortlist-2027.json'), 'utf8'),
  ) as { destinations: Json[] };
  const preview = await apis[0]!.put(`${base}/shortlist/preview`, {
    data: { destinations: reference.destinations.slice(0, 3) },
  });
  expect(preview.ok()).toBe(true);
  await signIn(page, team[0]!.inviteUrl);
  await open(page, info, 'Planung');
  await page.getByRole('tab', { name: 'Ziel' }).click();

  // Editing a destination of the preview: Enter in a field saves.
  const row = page.locator('.list > li').filter({ hasText: 'Budapest,' });
  await row.getByRole('button', { name: 'Budapest: Angaben und Bild ändern' }).click();
  let dialog = page.getByRole('dialog', { name: 'Budapest bearbeiten' });
  await dialog.getByLabel('Total bis').fill('999');
  await dialog.getByLabel('Total bis').press('Enter');
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('680 bis 999 CHF');

  // «Frist verlängern»: Enter in the date field extends it.
  await page.getByRole('button', { name: 'Übernehmen und Vorrunde starten' }).click();
  await page.getByRole('button', { name: 'Frist verlängern' }).click();
  dialog = page.getByRole('dialog', { name: 'Frist verlängern' });
  await dialog.getByLabel('Neue Frist').fill(day(12));
  await dialog.getByLabel('Neue Frist').press('Enter');
  await expect(page.getByRole('status')).toHaveText('Frist verlängert');

  // Everybody wants only the first destination; it cannot be booked: Enter in the reason gives it up.
  let view = (await (await apis[0]!.get(`${base}/destination-finding`)).json()) as Json;
  for (const who of apis) {
    const round = (view.rounds as Json[]).at(-1)!;
    const answers = Object.fromEntries(
      (view.shortlist as Json[]).map((d, i) => [d.id as string, i === 0]),
    );
    const saved = await who.put(`${base}/rounds/${round.id}/ballot`, { data: { answers } });
    expect(saved.ok()).toBe(true);
    view = (await saved.json()) as Json;
  }
  await page.reload();
  await page.getByRole('button', { name: 'Nicht buchbar, Ziel aufheben' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Grund').fill('Flüge ausgebucht');
  await dialog.getByLabel('Grund').press('Enter');
  await expect(page.getByRole('status')).toHaveText('Ziel aufgehoben');
});

test('N4: Enter in the fields of further payers and shares takes the value and sends nothing', async ({
  page,
}, info) => {
  const api = await adminApi();
  const organizer = await createPerson(api, 'Orga');
  const anna = await createPerson(api, 'Anna');
  const weekend = await createWeekend(api, {
    startsOn: day(20),
    endsOn: day(23),
    destination: 'Porto',
    participants: [
      { personId: organizer.person.id, role: 'organizer' },
      { personId: anna.person.id, role: 'participant' },
    ],
  });
  const expenses = async () =>
    ((await (await api.get(`/api/weekends/${weekend.id}/expenses`)).json()) as Json)
      .expenses as Json[];
  const [orga, other] = [organizer.person.name, anna.person.name];
  await signIn(page, organizer.inviteUrl);
  await open(page, info, 'Ausgaben');
  await page.getByRole('button', { name: 'Neue Ausgabe' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Neue Ausgabe' });
  await dialog.getByLabel('Titel').fill('Fondue');
  await dialog.getByLabel('Betrag', { exact: true }).fill('100');
  await dialog.getByLabel('Betrag', { exact: true }).press('Enter');

  // A further payer: Enter takes his amount, the first one carries the rest.
  await dialog.getByLabel('Bezahlt von').selectOption('*');
  await dialog.locator('.payers').getByRole('checkbox', { name: other }).check();
  const pays = dialog.getByLabel(`Betrag von ${other}`);
  await pays.fill('30');
  await pays.press('Enter');
  await expect(dialog.getByLabel(`Betrag von ${orga}`)).toHaveValue('Rest 70.00');
  await expect(pays).toHaveValue('30.00');
  await expect(dialog).toBeVisible();

  // Shares in percent and in francs: Enter takes each, the other person gets the rest.
  await dialog.getByRole('button', { name: 'Ungleich aufteilen' }).click();
  const percent = dialog.getByLabel(`Prozent für ${other}`);
  await percent.fill('60');
  await percent.press('Enter');
  await expect(dialog.getByLabel(`Betrag für ${other}`)).toHaveValue('60.00');
  await expect(dialog.getByLabel(`Betrag für ${orga}`)).toHaveValue('40.00');
  const share = dialog.getByLabel(`Betrag für ${orga}`);
  await share.fill('45');
  await share.press('Enter');
  await expect(dialog.getByLabel(`Prozent für ${orga}`)).toHaveValue('45 %');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveText('');
  expect(await expenses()).toHaveLength(0);

  // Enter in the title sends the form with all values taken.
  await dialog.getByLabel('Titel').press('Enter');
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await expenses()).length).toBe(1);
  const saved = (await expenses())[0]!;
  expect(saved.payers).toEqual([
    { personId: organizer.person.id, amount: 7_000 },
    { personId: anna.person.id, amount: 3_000 },
  ]);
  expect((saved.shares as Json[]).find((s) => s.personId === organizer.person.id)).toMatchObject({
    amount: 4_500,
    manual: true,
  });
});

test('N4: the question «Link ersetzen?» puts the focus on «Abbrechen», Enter leads back', async ({
  page,
}, info) => {
  const api = await adminApi();
  const { person } = await createPerson(api, 'Fokus');
  await asAdmin(page.context());
  await page.goto('/');
  await open(page, info, 'Verwaltung');
  await page.getByRole('button', { name: `Einladungslink von ${person.name}` }).click();
  const invitation = page.getByRole('dialog', { name: `Einladung für ${person.name}` });
  const question = page.getByRole('dialog', { name: 'Link ersetzen?' });
  await invitation.getByRole('button', { name: 'Link ersetzen' }).click();
  await expect(question.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(invitation.getByRole('button', { name: 'Link ersetzen' })).toBeFocused();

  // Enter asks again; after replacing, the focus stays off the cross that would drop the new link.
  await page.keyboard.press('Enter');
  await expect(question.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  await question.getByRole('button', { name: 'Ersetzen', exact: true }).click();
  await expect(invitation.locator('.code')).toContainText('/e#');
  await expect(invitation.getByRole('button', { name: 'Link ersetzen' })).toBeFocused();
});

// Playwright holds requests that pass a service worker in Chromium only (docs/04-impl.md).
test.describe('without service worker', () => {
  test.use({ serviceWorkers: 'block' });

  test('N4: a second Enter while the dialog sends adds nothing', async ({ page }, info) => {
    const api = await adminApi();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const posts: string[] = [];
    await page.route('**/api/persons', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      posts.push(route.request().postData() ?? '');
      await held;
      await route.continue();
    });
    await asAdmin(page.context());
    await page.goto('/');
    await open(page, info, 'Verwaltung');
    await page.getByRole('button', { name: 'Person', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Neue Person' });
    const name = unique('Zweimal');
    await dialog.getByLabel('Name').fill(name);
    const role = dialog.getByRole('group', { name: 'Rolle' });
    if (await role.count()) await role.getByRole('button', { name: 'Nicht dabei' }).click();
    await dialog.getByLabel('Name').press('Enter');
    await expect(dialog.getByRole('button', { name: 'Speichern' })).toBeDisabled();
    await dialog.getByLabel('Name').press('Enter');
    release();
    await expect(page.getByRole('dialog', { name: `Einladung für ${name}` })).toBeVisible();
    expect(posts).toHaveLength(1);
    const { persons } = (await (await api.get('/api/persons')).json()) as Json;
    expect((persons as Json[]).filter((p) => p.name === name)).toHaveLength(1);
  });
});
