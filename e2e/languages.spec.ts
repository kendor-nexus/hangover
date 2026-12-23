import { expect, test, type Page } from '@playwright/test';
import { formatRange, zonedToUtc } from '../shared/src/dates.ts';
import { commonEn } from '../web/src/i18n/common.en.ts';
import { expensesEn } from '../web/src/i18n/expenses.en.ts';
import { frameEn } from '../web/src/i18n/frame.en.ts';
import { adminApi, createTeam, day, isPhone, linkPath } from './support.ts';

// The other browser tests run in German, the language the texts were written in; the type check
// proves that every English text exists. This test shows each view in English (docs/05-test.md).
test.use({ locale: 'en-US' });

const PAGES = [
  '/',
  '/planning',
  '/program',
  '/documents',
  '/expenses',
  '/photos',
  '/weekends',
  '/admin',
  '/devices',
];
// Words of the German frame, and umlauts and guillemets, which no name of this test has. Manage
// also lists people and categories of other tests, so there only the words count.
const WORDS = /\b(Übersicht|Planung|Programm|Ausgaben|Speichern|Abbrechen|Verwaltung|Abmelden)\b/;
const GERMAN = new RegExp(`[äöüÄÖÜ«»]|${WORDS.source}`);

test('F12.1, F12.2, F12.3: every view in English by the browser, German at once after switching @browsers', async ({
  page,
}, info) => {
  const api = await adminApi();
  const t = await createTeam(api, { startsOn: day(20), endsOn: day(23), confirmed: true });
  await page.goto(linkPath(t.organizer.inviteUrl));
  await page.getByRole('button', { name: frameEn.door.signIn, exact: true }).click();
  await expect(page.locator('.ui-app')).toBeVisible();

  // The browser prefers English, so the app starts in English (F12.1).
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(page.locator('#content')).toContainText(frameEn.daysToGo(20));
  // Dates in English notation (F12.3).
  await expect(page.locator('#content')).toContainText(formatRange(day(20), day(23), true, 'en'));
  for (const path of isPhone(info) ? [...PAGES, '/more'] : PAGES) {
    await page.goto(path);
    await expect(page.locator('#content')).not.toBeEmpty();
    await page.waitForLoadState('networkidle');
    expect(await page.locator('body').innerText(), path).not.toMatch(
      path === '/admin' ? WORDS : GERMAN,
    );
  }

  // Operable in English, amounts in English notation (F12.3).
  await page.goto('/expenses');
  await page.getByRole('button', { name: expensesEn.page.newExpense }).first().click();
  const dialog = page.getByRole('dialog', { name: expensesEn.dialog.new });
  await dialog.getByLabel(expensesEn.dialog.title).fill('Dinner');
  await dialog.getByLabel(expensesEn.dialog.amount, { exact: true }).fill('1234.50');
  await dialog.getByRole('button', { name: commonEn.save }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('tab', { name: expensesEn.page.tabs.list }).click();
  await expect(page.locator('#content')).toContainText('1,234.50 CHF');

  // Switching shows German at once, without reloading, and the device keeps it (F12.2).
  await page.evaluate(() => Object.assign(window, { notReloaded: true }));
  if (isPhone(info)) {
    await page.goto('/more');
    await page.evaluate(() => Object.assign(window, { notReloaded: true }));
    await page.locator('#content').getByRole('button', { name: commonEn.otherLanguage }).click();
    await page
      .locator('.ui-bottomnav')
      .getByRole('link', { name: 'Ausgaben', exact: true })
      .click();
  } else {
    await page.locator('.ui-side').getByRole('button', { name: commonEn.otherLanguage }).click();
  }
  await expect(page.locator('html')).toHaveAttribute('lang', 'de-CH');
  await expect(page.locator(isPhone(info) ? '.ui-bottomnav' : '.ui-side')).toContainText(
    'Übersicht',
  );
  await page.getByRole('tab', { name: 'Ausgaben' }).click();
  await expect(page.locator('#content')).toContainText('1’234.50 CHF');
  expect(await page.evaluate(() => 'notReloaded' in window)).toBe(true);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de-CH');
  await expect(page.locator('#content')).toContainText(formatRange(day(20), day(23), true, 'de'));
});

/** Time column of every entry of the program: text inside it on one line, titles on one x position. */
async function timeColumn(page: Page, label: string) {
  const entries = await page.locator('#content .entry').evaluateAll((items) =>
    items.map((e) => {
      const time = e.querySelector(':scope > .ui-num') as HTMLElement;
      const title = e.querySelector(':scope > span:nth-of-type(2)')!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(time);
      return {
        text: time.textContent,
        overflow: time.scrollWidth - time.clientWidth,
        lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size,
        right: time.getBoundingClientRect().right,
        titleLeft: title.left,
      };
    }),
  );
  expect(entries.length, label).toBe(3);
  for (const e of entries) {
    expect(e.overflow, `${label}: ${e.text} inside its column`).toBeLessThanOrEqual(0);
    expect(e.lines, `${label}: ${e.text} on one line`).toBe(1);
    expect(e.right, `${label}: ${e.text} before the title`).toBeLessThanOrEqual(e.titleLeft);
    expect(e.titleLeft, `${label}: title column`).toBeCloseTo(entries[0]!.titleLeft, 0);
  }
}

/**
 * Emulates the wider fonts of the Linux runner (there «10:45 PM» is wider than the time column of
 * the program was): every glyph gets more room, whatever the font.
 */
const WIDER_FONTS = '* { letter-spacing: 0.06em !important; }';

/** Adds the rule as a constructed style sheet: the content security policy forbids inline styles. */
async function widerFonts(page: Page) {
  await page.evaluate((css) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, WIDER_FONTS);
}

for (const wide of [false, true]) {
  test(`F12.3: times in English with AM and PM, in German on the 24-hour clock; the time column of the program holds from 320 px${wide ? ', also with wider fonts' : ''}`, async ({
    page,
  }, info) => {
    const api = await adminApi();
    const t = await createTeam(api, {
      startsOn: day(20),
      endsOn: day(23),
      destination: 'Porto',
      confirmed: true,
    });
    for (const [time, title] of [
      ['09:05', 'Breakfast'],
      ['14:30', 'City tour'],
      ['22:45', 'Dinner with a long name in the harbour district'],
    ] as const) {
      const created = await api.post(`${t.base}/program/items`, {
        data: {
          kind: 'excursion',
          title,
          startsAt: zonedToUtc(day(21), time, 'Europe/Zurich'),
          timeZone: 'Europe/Zurich',
        },
      });
      expect(created.status()).toBe(201);
    }
    await page.goto(linkPath(t.organizer.inviteUrl));
    await page.getByRole('button', { name: frameEn.door.signIn, exact: true }).click();
    await expect(page.locator('.ui-app')).toBeVisible();
    const width = isPhone(info) ? 320 : 1280;
    await page.setViewportSize({ width, height: isPhone(info) ? 658 : 800 });

    await page.goto('/program');
    if (wide) await widerFonts(page);
    const content = page.locator('#content');
    for (const time of ['9:05 AM', '2:30 PM', '10:45 PM'])
      await expect(content).toContainText(time);
    await timeColumn(page, `English ${width}`);

    // German on the 24-hour clock, without AM and PM.
    if (isPhone(info)) {
      await page.goto('/more');
      await content.getByRole('button', { name: commonEn.otherLanguage }).click();
    } else {
      await page.locator('.ui-side').getByRole('button', { name: commonEn.otherLanguage }).click();
    }
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-CH');
    await page.goto('/program');
    if (wide) await widerFonts(page);
    for (const time of ['09:05', '14:30', '22:45']) await expect(content).toContainText(time);
    await expect(content).not.toContainText(/\b[AP]M\b/);
    await timeColumn(page, `German ${width}`);
  });
}
