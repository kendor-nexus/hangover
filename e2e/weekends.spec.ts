import { expect, test } from '@playwright/test';
import {
  adminApi,
  asAdmin,
  BASE_URL,
  chosenWeekend,
  createPerson,
  createWeekend,
  day,
  isPhone,
  open,
  signIn,
  unique,
} from './support.ts';

test('F2.8, F2.10, F2.6, F2.3: list by state, archive after closing', async ({ page }, info) => {
  const api = await adminApi();
  const { person, inviteUrl } = await createPerson(api, 'Orga');
  const organizer = [{ personId: person.id, role: 'organizer' as const }];
  const past = await createWeekend(api, {
    title: unique('Porto'),
    startsOn: day(-10),
    endsOn: day(-7),
    destination: 'Porto',
    participants: organizer,
  });
  const next = await createWeekend(api, {
    startsOn: day(200),
    endsOn: day(203),
    participants: organizer,
  });
  const open_ = await createWeekend(api, { participants: organizer });
  await signIn(page, inviteUrl);

  // F2.10: without a running weekend the one in settlement comes first.
  await expect(chosenWeekend(page, info)).toContainText(past.title);

  await open(page, info, 'Weekends');
  const current = page.locator('.ui-card').filter({ hasText: 'Aktuell' });
  const archive = page.locator('.ui-card').filter({ hasText: 'Archiv' }).last();
  await expect(current.getByRole('button', { name: past.title })).toContainText('· Porto');
  await expect(current.getByRole('button', { name: past.title })).toContainText('Abrechnung');
  await expect(current.getByRole('button', { name: next.title })).toContainText('Zusagen');
  await expect(current.getByRole('button', { name: next.title })).toContainText(
    /\d\d\.\d\d\. bis \w\w \d\d\.\d\d\.\d{4}/,
  );
  await expect(current.getByRole('button', { name: open_.title })).toContainText('Termin offen');
  await expect(archive).toContainText('Noch kein Weekend abgeschlossen.');

  await current.getByRole('button', { name: past.title }).click();
  await open(page, info, 'Ausgaben');
  // As in the draft the organizers close the weekend under «Abrechnen» (F2.6).
  await page.getByRole('tab', { name: 'Abrechnen' }).click();
  await page.getByRole('button', { name: 'Weekend abschliessen' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Abschliessen' }).click();
  await expect(page.getByRole('status')).toHaveText('Weekend abgeschlossen');

  await open(page, info, 'Weekends');
  await expect(archive.getByRole('button', { name: past.title })).toContainText('Archiv');
  await expect(current.getByRole('button', { name: past.title })).toHaveCount(0);
  // F2.3: the archived weekend keeps its contents.
  await archive.getByRole('button', { name: past.title }).click();
  await expect(page.getByRole('heading', { name: past.title })).toBeVisible();
  await expect(page.locator('.ui-card').getByText('Weekend abgeschlossen')).toBeVisible();
  await expect(page.locator('.ui-card').filter({ hasText: 'Teilnehmer' })).toContainText(
    person.name,
  );
});

test('F2.9: every view names the chosen weekend and switches to another', async ({
  page,
}, info) => {
  const api = await adminApi();
  const { person, inviteUrl } = await createPerson(api, 'Teilnehmer');
  const participant = [{ personId: person.id, role: 'participant' as const }];
  const first = await createWeekend(api, {
    startsOn: day(40),
    endsOn: day(43),
    participants: participant,
  });
  const second = await createWeekend(api, {
    startsOn: day(400),
    endsOn: day(403),
    participants: participant,
  });
  await signIn(page, inviteUrl);
  for (const view of ['Übersicht', 'Planung', 'Programm', 'Ausgaben', 'Weekends']) {
    await open(page, info, view);
    await expect(chosenWeekend(page, info)).toContainText(first.title);
  }
  await page.getByRole('button', { name: 'Weekend wechseln' }).click();
  await page.getByRole('dialog').getByRole('button', { name: second.title }).click();
  await expect(page.getByRole('heading', { name: second.title })).toBeVisible();
  await expect(chosenWeekend(page, info)).toContainText(second.title);
  await open(page, info, 'Planung');
  await expect(chosenWeekend(page, info)).toContainText(second.title);
});

test('F2.5, F2.2: current step and who is missing when a step runs outside', async ({
  page,
}, info) => {
  const api = await adminApi();
  const { person, inviteUrl } = await createPerson(api, 'Zora');
  await createWeekend(api, {
    startsOn: day(60),
    endsOn: day(63),
    participants: [{ personId: person.id, role: 'organizer' }],
  });
  await signIn(page, inviteUrl);
  const steps = page.getByRole('list', { name: 'Schritte' }).getByRole('listitem');
  await expect(steps).toHaveText(
    ['Termin', 'Zusagen', 'Ziel', 'Reise', 'Weekend', 'Abrechnung'].map((s, i) =>
      i === 0 ? s : new RegExp(`${i + 1}${s}`),
    ),
  );
  await expect(page.locator('.steps li[aria-current="step"]')).toContainText('Zusagen');
  await expect(page.locator('.steps li.done')).toHaveCount(1);
  await expect(page.getByText('Zu- oder Absage eintragen')).toBeVisible();
  // The responses module reports who has not answered yet (F2.5).
  await expect(page.getByTitle(`${person.name}, fehlt noch`)).toBeVisible();

  await open(page, info, 'Verwaltung');
  await page
    .getByRole('group', { name: 'Zu- und Absagen' })
    .getByRole('button', { name: 'Ausserhalb' })
    .click();
  await expect(page.getByRole('status')).toHaveText('Gespeichert');
  await open(page, info, 'Übersicht');
  await expect(page.getByText('Zusagen eintragen')).toBeVisible();
  await expect(page.getByTitle(`${person.name}, fehlt noch`)).toBeVisible();
});

test('F2.2: planning has the tabs date, responses and destination; program, expenses and photos are views of their own', async ({
  page,
}, info) => {
  const api = await adminApi();
  const { person, inviteUrl } = await createPerson(api, 'Mara');
  await createWeekend(api, {
    startsOn: day(60),
    endsOn: day(63),
    participants: [{ personId: person.id, role: 'organizer' }],
  });
  await signIn(page, inviteUrl);
  const heading = page.locator('.ui-pagehead__title');

  await open(page, info, 'Planung');
  await expect(heading).toHaveText('Planung');
  const tabs = page.getByRole('tablist').getByRole('tab');
  await expect(tabs).toHaveText([/^Termin/, /^Zusagen/, /^Ziel/]);
  for (const name of ['Termin', 'Zusagen', 'Ziel']) {
    await tabs.filter({ hasText: new RegExp(`^${name}`) }).click();
    await expect(tabs.filter({ hasText: new RegExp(`^${name}`) })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(tabs.and(page.locator('[aria-selected="true"]'))).toHaveCount(1);
  }

  for (const title of ['Programm', 'Ausgaben', 'Fotos']) {
    await open(page, info, title);
    await expect(heading).toHaveText(title);
  }
});

test('F2.11, F2.7: the administrator creates a weekend with the participants of the last one', async ({
  page,
}, info) => {
  await asAdmin(page.context());
  await page.goto('/');
  await open(page, info, 'Weekends');
  await page.getByRole('button', { name: 'Neues Weekend' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Teilnehmer, vom letzten Weekend übernommen')).toBeVisible();
  // Other tests run in parallel: their persons stay out of this weekend; one person must remain (F2.1).
  for (const box of await dialog.getByRole('checkbox', { checked: true }).all())
    await box.uncheck();
  await dialog.getByRole('checkbox', { name: /Administrator/ }).check();
  const title = unique('Weekend 2028');
  await dialog.getByLabel('Titel').fill(title);
  await dialog.getByLabel('Beginn, falls bekannt').fill(day(300));
  await dialog.getByLabel('Ende, falls bekannt').fill(day(297));
  await dialog.getByRole('button', { name: 'Anlegen' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Das Ende liegt vor dem Beginn.');
  await dialog.getByLabel('Ende, falls bekannt').fill(day(303));
  await dialog.getByRole('button', { name: 'Anlegen' }).click();
  await expect(page.getByRole('status')).toHaveText('Weekend angelegt');
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(chosenWeekend(page, info)).toContainText(title);
});

test('F9.1: ready text with link for the group chat', async ({ page }, info) => {
  const api = await adminApi();
  const { person, inviteUrl } = await createPerson(api, 'Chat');
  const weekend = await createWeekend(api, {
    startsOn: '2031-09-18',
    endsOn: '2031-09-21',
    participants: [{ personId: person.id, role: 'participant' }],
  });
  // The clipboard of the test machine stays untouched: the test reads what the app copies.
  await page.addInitScript(() => {
    const w = window as Window & { copied?: string };
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void (w.copied = text) },
    });
  });
  await signIn(page, inviteUrl);
  await page
    .locator('.ui-card')
    .filter({ hasText: 'Jetzt dran' })
    .getByRole('button', { name: 'Im Chat teilen' })
    .click();
  const expected = `${weekend.title} findet vom 18.09. bis 21.09.2031 statt. Wer ist dabei?\n${BASE_URL}`;
  await expect(page.getByRole('dialog').locator('.code')).toHaveText(expected);
  if (isPhone(info)) {
    // On the phone the same dialog opens from the title bar.
    await page.getByRole('dialog').getByRole('button', { name: 'Schliessen' }).click();
    await page.locator('.ui-mobilebar').getByRole('button', { name: 'Im Chat teilen' }).click();
  }
  await page.getByRole('dialog').getByRole('button', { name: 'Kopieren' }).click();
  await expect(page.getByRole('status')).toHaveText('Text kopiert');
  expect(await page.evaluate(() => (window as Window & { copied?: string }).copied)).toBe(expected);
});
