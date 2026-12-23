import { expect, request, test } from '@playwright/test';
import {
  adminApi,
  asAdmin,
  BASE_URL,
  createPerson,
  createWeekend,
  day,
  open,
  signIn,
  unique,
} from './support.ts';

test('F11.3, F11.4: the administrator creates a key shown once and deletes it, which locks it at once', async ({
  page,
  context,
}, info) => {
  await asAdmin(context);
  await page.goto('/');
  await open(page, info, 'Verwaltung');
  const card = page.locator('.ui-card', { has: page.getByRole('heading', { name: 'KI-Zugriff' }) });
  await expect(card.getByText(`${new URL(BASE_URL).host}/mcp`)).toBeVisible();
  await card.getByRole('button', { name: 'Schlüssel', exact: true }).click();

  const name = unique('Claude');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByLabel('Rechte').selectOption({ label: 'nur lesen' });
  await dialog.getByRole('button', { name: 'Erstellen' }).click();
  await expect(dialog.getByRole('heading', { name: 'Schlüssel erstellt' })).toBeVisible();
  const secret = (await dialog.locator('.code').innerText()).trim();
  expect(secret).toMatch(/^hgo_[\w-]{43}$/);
  await dialog.getByRole('button', { name: 'Schliessen' }).click();

  const row = card.locator('li', { hasText: name });
  await expect(row).toContainText('nur lesen · benutzt: noch nie');
  await expect(card).not.toContainText(secret);

  // The key reads as the administrator, changes nothing, and dies with its deletion.
  const ai = await request.newContext({
    baseURL: BASE_URL,
    extraHTTPHeaders: { authorization: `Bearer ${secret}` },
  });
  const me = await ai.get('/api/me');
  expect(me.status()).toBe(200);
  expect((await me.json()).person.name).toBe('Administrator');
  expect((await ai.post('/api/weekends', { data: { title: 'KI' } })).status()).toBe(403);

  await page.reload();
  await expect(row).not.toContainText('noch nie');
  await row.getByRole('button', { name: `Schlüssel ${name} löschen` }).click();
  await expect(dialog).toContainText(`«${name}» verliert sofort den Zugriff über API und MCP.`);
  await dialog.getByRole('button', { name: 'Löschen' }).click();
  await expect(page.getByText('Schlüssel gelöscht')).toBeVisible();
  await expect(row).toHaveCount(0);
  expect((await ai.get('/api/me')).status()).toBe(401);
  await ai.dispose();
});

test('F11.6: an expense entered with a key shows «über KI» in its history', async ({
  page,
}, info) => {
  const api = await adminApi();
  const anna = await createPerson(api, 'Anna');
  const weekend = await createWeekend(api, {
    startsOn: day(20),
    endsOn: day(23),
    participants: [{ personId: anna.person.id, role: 'organizer' }],
  });
  const created = await api.post('/api/keys', { data: { name: unique('KI'), access: 'write' } });
  const { key, secret } = (await created.json()) as { key: { id: string }; secret: string };
  const ai = await request.newContext({
    baseURL: BASE_URL,
    extraHTTPHeaders: { authorization: `Bearer ${secret}` },
  });
  const title = unique('Taxi');
  const put = await ai.put(`/api/weekends/${weekend.id}/expenses/items/${crypto.randomUUID()}`, {
    data: {
      title,
      date: day(0),
      amount: 2400,
      currency: 'CHF',
      payers: [{ personId: anna.person.id }],
      shares: [{ personId: anna.person.id }],
    },
  });
  expect(put.status()).toBe(200);

  await signIn(page, anna.inviteUrl);
  await open(page, info, 'Ausgaben');
  const tab = page.getByRole('tab', { name: 'Ausgaben', exact: true });
  if (await tab.count()) await tab.click();
  await page.locator('#content .list > li').filter({ hasText: title }).click();
  const history = page.getByRole('dialog', { name: 'Ausgabe bearbeiten' }).locator('.history');
  await expect(history).toContainText('über KI');
  await expect(history).toContainText('Administrator: erfasst');
  expect((await api.delete(`/api/keys/${key.id}`)).status()).toBe(204);
  await ai.dispose();
});
