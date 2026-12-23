import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import {
  adminApi,
  contextOptions,
  connected,
  createTeam,
  open,
  rects,
  signIn,
  type Created,
  type TeamOptions,
} from './support.ts';

/** Everything of the Planung page that must stay where it is while somebody answers (N8). */
const steady = (page: Page) =>
  page.locator(
    '#content .ui-card, #content .ui-card__head, #content .ui-tab, #content .choice button, ' +
      '#content .poll th, #content .poll td, #content .list > li, #content textarea, ' +
      '#content .response-badge, #content .ui-btn',
  );

/**
 * Position of `steady` with the page at the top: a button below the edge of the window scrolls the
 * page when it is clicked (360 x 698), which moves every element in the window but is no shift.
 */
const placed = async (page: Page) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  return rects(steady(page));
};

/** A second person signs in on her own device. */
async function device(browser: Browser, info: TestInfo, who: Created): Promise<Page> {
  const context = await browser.newContext(contextOptions(info));
  const page = await context.newPage();
  await signIn(page, who.inviteUrl);
  return page;
}

/** Orga, Anna and Ben in a weekend without date, whose poll turns the answers into responses. */
async function team(settings: TeamOptions['settings'] = {}) {
  return createTeam(await adminApi(), { settings: { pollConfirms: true, ...settings } });
}

const card = (page: Page, title: string) => page.locator('.ui-card').filter({ hasText: title });
const row = (page: Page, name: string) => page.locator('.list > li').filter({ hasText: name });
const answers = (page: Page, option: number, answer: string) =>
  card(page, 'Meine Antwort')
    .locator('.choice')
    .nth(option)
    .getByRole('button', { name: answer, exact: true });

async function propose(page: Page, from: string, to: string) {
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Vorschlag hinzufügen' }).click();
  await dialog.getByLabel('Beginn').fill(from);
  await dialog.getByLabel('Ende').fill(to);
  await dialog.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(page.getByRole('status')).toHaveText('Vorschlag hinzugefügt');
}

test('F3, F5: poll with two proposals, fixing turns the answers into responses', async ({
  page,
  browser,
}, info) => {
  const { organizer, anna, ben } = await team();
  await signIn(page, organizer.inviteUrl);
  await open(page, info, 'Planung');

  // F3.1: the organizer puts two proposals up.
  await expect(page.getByText('Noch keine Vorschläge')).toBeVisible();
  await propose(page, '2027-09-16', '2027-09-19');
  await propose(page, '2027-09-23', '2027-09-26');
  await expect(card(page, 'Meine Antwort').locator('.choice')).toHaveCount(2);

  // F3.2: everybody answers each proposal.
  await answers(page, 0, 'Ja').click();
  await answers(page, 1, 'Wenn nötig').click();
  const annaPage = await device(browser, info, anna);
  await open(annaPage, info, 'Planung');
  await answers(annaPage, 0, 'Nein').click();
  await answers(annaPage, 1, 'Ja').click();
  await expect(answers(annaPage, 0, 'Nein')).toHaveAttribute('aria-pressed', 'true');

  // F3.4: the participant sees all answers, and no controls of the organizer.
  const table = annaPage.locator('.poll');
  await expect(
    table.locator('tr').filter({ hasText: organizer.person.name }).locator('.answer'),
  ).toHaveText(['', '(✓)']);
  await expect(
    table.locator('tr').filter({ hasText: anna.person.name }).locator('.answer'),
  ).toHaveCount(2);
  await expect(
    table.locator('tr').filter({ hasText: ben.person.name }).locator('.answer--open'),
  ).toHaveCount(2);
  await expect(annaPage.getByRole('button', { name: 'Festlegen' })).toHaveCount(0);

  // F3.3: fixing sets the date and ends the poll; the app moves on to the answers.
  await page.reload();
  await card(page, 'Termin festlegen').getByRole('button', { name: 'Festlegen' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Festlegen' }).click();
  await expect(page.getByRole('status')).toHaveText('Termin festgelegt');
  await expect(page.getByRole('tab', { name: /Zusagen/ })).toHaveAttribute('aria-selected', 'true');

  // F5.3: Ja became Dabei, Nein Nicht dabei, no answer stays open.
  await expect(row(page, organizer.person.name)).toContainText('Dabei');
  await expect(row(page, anna.person.name)).toContainText('Nicht dabei');
  await expect(row(page, ben.person.name)).toContainText('Offen');
  await expect(card(page, 'Alle Antworten')).toContainText('1 Ja · 0 Vielleicht · 1 Nein');

  // F5.1: the organizer enters the missing answer for Ben with a note.
  await row(page, ben.person.name)
    .getByRole('button', { name: /Antwort von .* eintragen/ })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Vielleicht' }).click();
  await dialog.getByLabel('Bemerkung').fill('Per Telefon');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(row(page, ben.person.name)).toContainText('Vielleicht');
  await expect(row(page, ben.person.name)).toContainText('Per Telefon');

  // F5.1, F5.2: Anna changes her mind; everybody sees answers and numbers.
  await annaPage.reload();
  await annaPage.getByRole('tab', { name: /Zusagen/ }).click();
  await annaPage
    .getByRole('group', { name: 'Zu- oder Absage' })
    .getByRole('button', { name: 'Ja' })
    .click();
  await annaPage.getByLabel('Bemerkung').fill('Doch, mit Zug');
  await annaPage.getByRole('heading', { name: 'Alle Antworten' }).click();
  await expect(row(annaPage, anna.person.name)).toContainText('Dabei');
  await expect(row(annaPage, anna.person.name)).toContainText('Doch, mit Zug');
  await expect(card(annaPage, 'Alle Antworten')).toContainText('2 Ja · 1 Vielleicht · 0 Nein');
  await expect(annaPage.getByRole('button', { name: /Antwort von .* eintragen/ })).toHaveCount(0);
  await expect(row(annaPage, ben.person.name)).toContainText('Per Telefon');
  await annaPage.context().close();
});

test('N8: answering the poll and the responses moves no other element', async ({
  page,
  browser,
}, info) => {
  const { organizer, anna } = await team();
  await signIn(page, organizer.inviteUrl);
  await open(page, info, 'Planung');
  await propose(page, '2027-10-07', '2027-10-10');
  await propose(page, '2027-10-14', '2027-10-17');
  await expect(card(page, 'Meine Antwort').locator('.choice')).toHaveCount(2);

  const watch = () =>
    page.evaluate(() => {
      const w = window as Window & { shift?: number };
      w.shift = 0;
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries())
            w.shift! += (entry as PerformanceEntry & { value: number }).value;
        }).observe({ type: 'layout-shift' });
      } catch {
        // Not supported in this browser.
      }
    });
  const shifts = () => page.evaluate(() => (window as Window & { shift?: number }).shift ?? 0);
  await watch();

  // Poll: from «offen» to each answer, the table, cards and buttons stay where they are.
  let before = await placed(page);
  for (const [option, answer] of [
    [0, 'Ja'],
    [0, 'Wenn nötig'],
    [1, 'Nein'],
    [0, 'Nein'],
  ] as const) {
    await answers(page, option, answer).click();
    await expect(answers(page, option, answer)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('status')).toBeVisible();
    expect(await placed(page), `poll ${answer}`).toEqual(before);
  }
  await answers(page, 1, 'Ja').click();

  // The answers of others arrive on reload without moving the layout either.
  const annaPage = await device(browser, info, anna);
  await open(annaPage, info, 'Planung');
  await answers(annaPage, 0, 'Wenn nötig').click();
  await annaPage.context().close();
  await page.reload();

  await card(page, 'Termin festlegen').getByRole('button', { name: 'Festlegen' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Festlegen' }).click();
  await expect(card(page, 'Alle Antworten')).toContainText('Ja ·');

  // Responses: each answer, the note and the change of numbers keep layout.
  before = await placed(page);
  const choice = page.getByRole('group', { name: 'Zu- oder Absage' });
  for (const answer of ['Ja', 'Vielleicht', 'Nein']) {
    await choice.getByRole('button', { name: answer }).click();
    await expect(choice.getByRole('button', { name: answer })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await placed(page), `response ${answer}`).toEqual(before);
  }
  await page.getByLabel('Bemerkung').fill('Kurze Notiz');
  await page.getByRole('heading', { name: 'Alle Antworten' }).click();
  await expect(row(page, organizer.person.name)).toContainText('Kurze Notiz');
  expect(await placed(page), 'note').toEqual(before);
  if (info.project.name.startsWith('chromium')) expect(await shifts()).toBe(0);
});

test('F2.4: date and responses found outside are entered by organizers', async ({
  page,
  browser,
}, info) => {
  const { organizer, anna, ben } = await team({ datesMode: 'external', responsesMode: 'external' });
  await signIn(page, organizer.inviteUrl);
  await open(page, info, 'Planung');
  await expect(
    page.getByText('Die Terminfindung läuft für dieses Weekend ausserhalb der App'),
  ).toBeVisible();

  await page.getByLabel('Beginn').fill('2027-09-23');
  await page.getByLabel('Ende').fill('2027-09-26');
  await page.getByRole('button', { name: 'Datum übernehmen' }).click();
  await expect(page.getByRole('status')).toHaveText('Datum übernommen');

  await page.getByRole('tab', { name: /Zusagen/ }).click();
  await expect(
    page.getByText('Die Abfrage der Zu- und Absagen läuft für dieses Weekend ausserhalb'),
  ).toBeVisible();
  for (const who of [anna, ben]) {
    await row(page, who.person.name)
      .getByRole('button', { name: /eintragen/ })
      .click();
    await page.getByRole('dialog').getByRole('button', { name: 'Ja', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
    await expect(row(page, who.person.name)).toContainText('Dabei');
  }
  await page
    .getByRole('group', { name: 'Zu- oder Absage' })
    .getByRole('button', { name: 'Nein' })
    .click();
  await expect(card(page, 'Alle Antworten')).toContainText('2 Ja · 0 Vielleicht · 1 Nein');

  // A participant reads the result, has no card of her own and cannot enter anything.
  const annaPage = await device(browser, info, anna);
  await open(annaPage, info, 'Planung');
  await annaPage.getByRole('tab', { name: /Termin/ }).click();
  await expect(annaPage.getByLabel('Beginn')).toBeDisabled();
  await expect(annaPage.getByRole('button', { name: 'Datum übernehmen' })).toHaveCount(0);
  await annaPage.getByRole('tab', { name: /Zusagen/ }).click();
  await expect(card(annaPage, 'Alle Antworten')).toContainText('2 Ja');
  await expect(card(annaPage, 'Meine Antwort')).toHaveCount(0);
  const denied = await annaPage.request.patch(
    `/api/weekends/${await weekendIdOf(annaPage)}/responses/${anna.person.id}`,
    {
      data: { answer: 'no' },
    },
  );
  expect(denied.status()).toBe(403);
  await annaPage.context().close();
});

async function weekendIdOf(page: Page): Promise<string> {
  const list = (await (await page.request.get('/api/weekends')).json()) as {
    weekends: { id: string }[];
  };
  return list.weekends[0]!.id;
}

test('F3.5, F3.6: the organizer cancels the fixed date, the poll runs again and names who cancelled it', async ({
  page,
  browser,
}, info) => {
  const { organizer, anna, ben } = await team();
  await signIn(page, organizer.inviteUrl);
  await open(page, info, 'Planung');
  await propose(page, '2027-09-16', '2027-09-19');
  await answers(page, 0, 'Ja').click();
  await expect(answers(page, 0, 'Ja')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await card(page, 'Termin festlegen').getByRole('button', { name: 'Festlegen' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Festlegen' }).click();
  await expect(row(page, organizer.person.name)).toContainText('Dabei');

  // Ben's answer entered by hand stays after cancelling.
  await row(page, ben.person.name)
    .getByRole('button', { name: /Antwort von .* eintragen/ })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Vielleicht' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
  await expect(row(page, ben.person.name)).toContainText('Vielleicht');

  // A participant sees the fixed date, but no button to cancel it.
  const annaPage = await device(browser, info, anna);
  await open(annaPage, info, 'Planung');
  await annaPage.getByRole('tab', { name: /Termin/ }).click();
  await expect(annaPage.locator('.ui-banner')).toContainText('ist festgelegt');
  await expect(annaPage.getByRole('button', { name: 'Aufheben' })).toHaveCount(0);
  await annaPage.context().close();

  // Without connection the button is unavailable like the other inputs of the Termin (F10.4).
  await page.getByRole('tab', { name: /Termin/ }).click();
  const cancel = page.locator('.ui-banner').getByRole('button', { name: 'Aufheben' });
  await connected(page.context(), false);
  await expect(cancel).toBeDisabled();
  await connected(page.context(), true);
  await expect(cancel).toBeEnabled();

  // The question first; «Abbrechen» keeps the date.
  await cancel.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Termin aufheben?');
  await expect(dialog).toContainText('von Hand geänderte bleiben');
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page.locator('.ui-banner')).toContainText('ist festgelegt');
  await cancel.click();
  await dialog.getByRole('button', { name: 'Aufheben' }).click();
  await expect(page.getByRole('status')).toHaveText('Termin aufgehoben');

  // The poll is open again with its answers, the date is gone.
  await expect(page.locator('.ui-banner')).toHaveCount(0);
  await expect(answers(page, 0, 'Ja')).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 'Termin festlegen')).toBeVisible();
  // F3.6: above the poll, who cancelled the date and on which day.
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' })
    .format(new Date())
    .split('-')
    .reverse()
    .join('.');
  const unfixed = page.locator('#content').getByText(/^Termin aufgehoben von /);
  await expect(unfixed).toHaveText(`Termin aufgehoben von ${organizer.person.name} am ${day}`);
  await page.getByRole('tab', { name: /Zusagen/ }).click();
  await expect(page.getByText('Noch kein Termin')).toBeVisible();
  // F5.3 undone: the response taken over is open again, the one entered by hand stays.
  const responses = (await (
    await page.request.get(`/api/weekends/${await weekendIdOf(page)}/responses`)
  ).json()) as { responses: { personId: string; answer: string | null }[] };
  const answerOf = (id: string) => responses.responses.find((r) => r.personId === id)?.answer;
  expect(answerOf(organizer.person.id)).toBeNull();
  expect(answerOf(ben.person.id)).toBe('maybe');

  // F3.6: the note stays until a date is fixed again.
  await page.getByRole('tab', { name: /Termin/ }).click();
  await expect(unfixed).toBeVisible();
  await card(page, 'Termin festlegen').getByRole('button', { name: 'Festlegen' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Festlegen' }).click();
  await expect(page.getByRole('status')).toHaveText('Termin festgelegt');
  await page.getByRole('tab', { name: /Termin/ }).click();
  await expect(page.locator('.ui-banner')).toContainText('ist festgelegt');
  await expect(unfixed).toHaveCount(0);
});
