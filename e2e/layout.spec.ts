// Layout of the views on the phone and the desktop: nothing wider than the window, buttons inside
// it, rows in fixed columns, card and buttons of the preliminary round between the bars, colours of
// the system bars (N4, N5, N6, N7, N8, F4.1, F4.2, F4.27, F5.2, F6.1, F6.5).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';
import {
  adminApi,
  asAdmin,
  contextOptions,
  createPerson,
  createWeekend,
  day,
  isPhone,
  open,
  ROOT,
  signIn,
  unique,
  type Created,
} from './support.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Size = { width: number; height: number };

/**
 * Phone formats of the UI draft (docs/02-spec-ui.html, Design rules), the app area between the system
 * bars with three-button navigation: the narrow phone of N5, upright and across; the desktop uses
 * its own.
 */
const PHONE: Size[] = [
  { width: 320, height: 658 },
  { width: 360, height: 698 },
  { width: 740, height: 320 },
];
const sizes = (phone: boolean): Size[] => (phone ? PHONE : [{ width: 1280, height: 800 }]);
/** Fact rows the swipe card shows per window size (container queries on the height of the card, F4.27). */
const factRowsOnTheCard: Record<string, number> = {
  '320 x 658': 2,
  '360 x 698': 3,
  '740 x 320': 2,
  '1280 x 800': 6,
};

const reference = (): { destinations: Json[] } =>
  JSON.parse(readFileSync(path.join(ROOT, 'shared/fixtures/shortlist-2027.json'), 'utf8')) as {
    destinations: Json[];
  };

/** Shortlist with the long name of Sarajevo and a few more. */
const shortlist = () => {
  const all = reference().destinations;
  const long = all.find((z) => z.city === 'Sarajevo')!;
  return { destinations: [long, ...all.filter((z) => z !== long).slice(0, 4)] };
};

/** Screenshots into the folder of `UI_SHOTS`, to compare before and after a change. */
async function shot(page: Page, name: string) {
  const dir = process.env.UI_SHOTS;
  if (!dir) return;
  const { width } = page.viewportSize()!;
  await page.screenshot({ path: path.join(dir, `${name}-${width}.png`), fullPage: false });
}

/** Document no wider than the window; the buttons of an open dialog and the frame inside the window. */
async function fits(page: Page, label: string) {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  const result = await page.evaluate(() => {
    const width = window.innerWidth;
    const outside = [...document.querySelectorAll('dialog[open] button, dialog[open] .ui-btn')]
      .filter(
        (e) => (e as HTMLElement).offsetParent !== null || getComputedStyle(e).position === 'fixed',
      )
      .map((e) => ({
        text: (e.textContent || e.getAttribute('aria-label') || '').trim(),
        dialog: Math.round(e.closest('dialog')!.getBoundingClientRect().width),
        r: e.getBoundingClientRect(),
      }))
      .filter(({ r }) => r.width > 0 && (r.left < -0.5 || r.right > width + 0.5))
      .map(
        ({ text, r, dialog }) =>
          `${text} ${Math.round(r.left)}..${Math.round(r.right)} in dialog ${dialog}`,
      );
    return { overflow: document.documentElement.scrollWidth - width, width, outside };
  });
  expect(result.overflow, `${label}: document wider than ${result.width} px`).toBeLessThanOrEqual(
    0,
  );
  expect(result.outside, `${label}: buttons outside the window`).toEqual([]);
}

/** Opens a dialog by its trigger, checks it, closes it with Escape. */
async function dialogFits(page: Page, label: string, trigger: Locator) {
  await trigger.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await shot(page, `dialog-${label.replace(/\W+/g, '-')}`);
  await fits(page, label);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

type Who = {
  organizer: Created;
  others: Created[];
  base: string;
  weekendId: string;
  api: APIRequestContext;
};

/** Organizer and further persons with long names, all confirmed; with or without date and destination. */
async function scene(opts: {
  dated: boolean;
  destination?: string;
  notes?: boolean;
}): Promise<Who> {
  const api = await adminApi();
  const organizer = await createPerson(api, 'Orga');
  const others = [
    await createPerson(api, 'Annalena Musterfrau'),
    await createPerson(api, 'Ben'),
    await createPerson(api, 'Christoph von Hohenlohe-Langenburg'),
  ];
  const weekend = await createWeekend(api, {
    ...(opts.dated ? { startsOn: day(10), endsOn: day(13) } : {}),
    ...(opts.destination ? { destination: opts.destination } : {}),
    participants: [
      { personId: organizer.person.id, role: 'organizer' },
      ...others.map((p) => ({ personId: p.person.id, role: 'participant' as const })),
    ],
  });
  const base = `/api/weekends/${weekend.id}`;
  if (opts.dated) {
    for (const [i, who] of [organizer, ...others].entries()) {
      const response = await api.patch(`${base}/responses/${who.person.id}`, {
        data: {
          answer: i === 2 ? 'maybe' : i === 3 ? 'no' : 'yes',
          ...(opts.notes && i === 1
            ? { note: 'Komme etwas später, weil ich zuerst noch arbeiten muss' }
            : {}),
        },
      });
      expect(response.status()).toBe(200);
    }
  }
  return { organizer, others, base, weekendId: weekend.id, api };
}

const card = (page: Page, title: string) => page.locator('.ui-card').filter({ hasText: title });
const centre = (r: { y: number; height: number }) => r.y + r.height / 2;

test('F5.2, N8: answers sit in fixed columns on one line, with or without a pencil', async ({
  page,
}, info) => {
  const t = await scene({ dated: true, notes: true });
  await signIn(page, t.organizer.inviteUrl);
  await open(page, info, 'Planung');
  await page.getByRole('tab', { name: 'Zusagen' }).click();
  const rows = card(page, 'Alle Antworten').locator('.list > li');
  await expect(rows).toHaveCount(4);
  for (const size of sizes(isPhone(info))) {
    await page.setViewportSize(size);
    await fits(page, `Zusagen ${size.width}`);
    await shot(page, 'zusagen');
    const boxes = await rows.evaluateAll((items) =>
      items.map((li) => {
        const box = (e: Element | null) => e?.getBoundingClientRect();
        const name = li.querySelector('b')!;
        return {
          initials: box(li.querySelector('.initials'))!.toJSON() as DOMRect,
          name: box(name)!.toJSON() as DOMRect,
          nameCut: name.scrollWidth > name.clientWidth,
          badge: box(li.querySelector('.ui-badge'))!.toJSON() as DOMRect,
          pen: box(li.querySelector('button'))?.toJSON() as DOMRect | undefined,
          row: box(li)!.toJSON() as DOMRect,
          // Without the border, which the last row lacks.
          inner: li.clientHeight,
        };
      }),
    );
    for (const [i, b] of boxes.entries()) {
      const label = `row ${i} at ${size.width}`;
      expect(b.badge.x, `${label}: status column`).toBeCloseTo(boxes[0]!.badge.x, 0);
      // With or without a pencil every row is equally high.
      expect(b.inner, `${label}: height`).toBe(boxes[0]!.inner);
      expect(b.badge.width, `${label}: status width`).toBeCloseTo(boxes[0]!.badge.width, 0);
      // The status column is 88 px wide (docs/02-spec-ui.html, Design rules).
      expect(b.badge.width, `${label}: status 88 px`).toBeCloseTo(88, 0);
      expect(b.name.x, `${label}: name column`).toBeCloseTo(boxes[0]!.name.x, 0);
      expect(b.initials.x, `${label}: initials column`).toBeCloseTo(boxes[0]!.initials.x, 0);
      // Initials, name and status share one line.
      expect(Math.abs(centre(b.name) - centre(b.badge)), `${label}: name and status`).toBeLessThan(
        2,
      );
      expect(Math.abs(centre(b.initials) - centre(b.badge)), `${label}: initials`).toBeLessThan(2);
      if (b.pen) {
        expect(Math.abs(centre(b.pen) - centre(b.badge)), `${label}: pencil`).toBeLessThan(2);
        const pens = boxes.filter((x) => x.pen).map((x) => x.pen!.x);
        expect(b.pen.x, `${label}: pencil column`).toBeCloseTo(pens[0]!, 0);
        expect(b.pen.x + b.pen.width, `${label}: pencil inside`).toBeLessThanOrEqual(
          b.row.right + 0.5,
        );
      }
      expect(b.badge.x + b.badge.width, `${label}: status inside`).toBeLessThanOrEqual(
        b.row.right + 0.5,
      );
    }
    // The row of the organizer has no pencil: the status of the others stays on its x position.
    expect(boxes.filter((x) => !x.pen).length).toBeGreaterThan(0);
    // The name stays readable from 320 px.
    expect(boxes[0]!.name.width, `name at ${size.width}`).toBeGreaterThanOrEqual(70);
  }
});

test('N5, F4.1, F4.2: shortlist, preview and profile fit the window and hold their columns', async ({
  page,
}, info) => {
  const t = await scene({ dated: true });
  await signIn(page, t.organizer.inviteUrl);
  await open(page, info, 'Planung');
  await page.getByRole('tab', { name: 'Ziel' }).click();
  const phone = isPhone(info);

  // Template and answer field.
  for (const size of sizes(phone)) {
    await page.setViewportSize(size);
    await fits(page, `Ziel input ${size.width}`);
  }

  // Preview: long names do not push the pencils out; the three buttons stand in order (F4.1).
  expect((await t.api.put(`${t.base}/shortlist/preview`, { data: shortlist() })).ok()).toBe(true);
  await page.reload();
  await page.getByRole('tab', { name: 'Ziel' }).click();
  const preview = card(page, 'Vorschau');
  await expect(preview).toBeVisible();
  for (const size of sizes(phone)) {
    await page.setViewportSize(size);
    await fits(page, `Vorschau ${size.width}`);
    await shot(page, 'vorschau');
    await columnOfPencils(preview.locator('.list > li'), `Vorschau ${size.width}`);
    await columnOf(preview.locator('.list > li'), /entfernen/, `Vorschau trash ${size.width}`);
    await cutWithEllipsis(
      preview.locator('.list > li'),
      `Vorschau ${size.width}`,
      size.width === 320,
    );
    if (phone)
      await buttonsInOrder(
        preview.locator('.ui-btn', { hasText: /Übernehmen|Zurück/ }),
        `Vorschau ${size.width}`,
      );
  }
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();

  // Taken shortlist: «Vorrunde» card with two buttons, the filters and the cards with the long
  // name (F4.24).
  const list = page.locator('.browse-grid');
  await expect(card(page, 'Alle Ziele')).toBeVisible();
  await expect(list).toBeVisible();
  for (const size of sizes(phone)) {
    await page.setViewportSize(size);
    await fits(page, `Shortlist ${size.width}`);
    await shot(page, 'shortlist');
    for (const item of await list.locator('.browse-card').all())
      await inWindow(page, item, `Karte ${size.width}`);
    const pair = card(page, 'Vorrunde').locator('.ui-btn');
    await expect(pair).toHaveCount(2);
    if (phone) await buttonsInOrder(pair, `Vorrunde ${size.width}`);
    for (const button of await pair.all()) await inWindow(page, button, `Vorrunde ${size.width}`);
  }
  // The place of the error line is not a gap above the buttons.
  const error = card(page, 'Vorrunde').getByRole('alert');
  const buttons = await card(page, 'Vorrunde').locator('.ui-btn').first().boundingBox();
  const errorBox = await error.boundingBox();
  expect(errorBox!.y, 'error line below the buttons').toBeGreaterThan(buttons!.y);

  // Profile of a destination: «Alle Angaben» with the label over its text on the phone (F4.2).
  await list.locator('.browse-card__open', { hasText: 'Sarajevo' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('dt').getByText('Charakter', { exact: true })).toBeVisible();
  for (const size of sizes(phone)) {
    await page.setViewportSize(size);
    await fits(page, `Profil ${size.width}`);
    await shot(page, 'profil');
    const body = (await dialog.locator('.ui-dialog__body').boundingBox())!;
    const pairs = await dialog.locator('.profile__row').evaluateAll((items) =>
      items.map((e) => ({
        dt: e.querySelector('dt')!.getBoundingClientRect().toJSON() as DOMRect,
        dd: e.querySelector('dd')!.getBoundingClientRect().toJSON() as DOMRect,
      })),
    );
    expect(pairs.length).toBeGreaterThan(5);
    for (const { dt, dd } of pairs) {
      if (size.width < 768) {
        expect(dd.x, `text at ${size.width}`).toBeCloseTo(dt.x, 0);
        expect(dd.y, 'label above text').toBeGreaterThanOrEqual(dt.y + dt.height - 0.5);
        // The text is as wide as the dialog less its edge (padding up to 24 px each side).
        expect(dd.width, `text width at ${size.width}`).toBeGreaterThanOrEqual(
          body.width - 2 * 24 - 1,
        );
      } else {
        expect(dd.x, 'two columns').toBeGreaterThan(dt.x + 40);
        expect(Math.abs(dd.y - dt.y), 'same line').toBeLessThan(2);
      }
    }
  }
  await page.keyboard.press('Escape');

  // Edit dialog and the start of the round.
  await list.getByRole('button', { name: /Sarajevo: Angaben und Bild ändern/ }).click();
  await fits(page, 'Bearbeiten');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Vorrunde starten' }).click();
  await expect(page.locator('.round-head')).toContainText('Vorrunde');
  for (const size of sizes(phone)) {
    await page.setViewportSize(size);
    await fits(page, `Vorrunde swipe ${size.width}`);
    await shot(page, 'vorrunde');
    // The swipe card keeps the short form below 768 px too: label beside its text, one line each.
    // A card of less height (F4.27) shows fewer of the rows, as the container queries in styles.css
    // define: the desktop all six; 360 x 698 leaves the card 275 px, three rows; 320 x 658 leaves
    // 235 px and 740 x 320 the least height of 220 px, two rows each.
    const facts = await page.locator('.destination-card--top .profile__row').evaluateAll((rows) =>
      rows
        .filter((row) => row.querySelector('dt')!.getClientRects().length > 0)
        .map((row) =>
          [row.querySelector('dt')!, row.querySelector('dd')!].map((e) => ({
            box: e.getBoundingClientRect().toJSON() as DOMRect,
            wrap: getComputedStyle(e).whiteSpace,
            overflow: getComputedStyle(e).textOverflow,
          })),
        ),
    );
    expect(facts.length, `swipe card ${size.width} x ${size.height}`).toBe(
      factRowsOnTheCard[`${size.width} x ${size.height}`],
    );
    for (const [dt, dd] of facts) {
      const label = `swipe card ${size.width}`;
      expect(Math.abs(dd!.box.y - dt!.box.y), `${label}: label beside the text`).toBeLessThan(1);
      expect(dd!.box.x, `${label}: text right of the label`).toBeGreaterThan(dt!.box.x);
      for (const e of [dt!, dd!]) {
        expect(e.wrap, `${label}: one line`).toBe('nowrap');
        expect(e.overflow, `${label}: ellipsis`).toBe('ellipsis');
        expect(e.box.height, `${label}: height of one line`).toBeLessThanOrEqual(27.5);
      }
    }
  }
});

/** A weekend of eight persons in the preliminary round, the first card with the long name of Sarajevo. */
async function roundOfEight() {
  // The largest group (A2): all eight are still missing at the start, the head must not wrap.
  const api = await adminApi();
  const organizer = await createPerson(api, 'Orga');
  const others: Created[] = [];
  for (let i = 0; i < 7; i++) others.push(await createPerson(api, `Person ${i + 1}`));
  const weekend = await createWeekend(api, {
    startsOn: day(10),
    endsOn: day(13),
    participants: [
      { personId: organizer.person.id, role: 'organizer' },
      ...others.map((p) => ({ personId: p.person.id, role: 'participant' as const })),
    ],
  });
  const base = `/api/weekends/${weekend.id}`;
  for (const who of [organizer, ...others]) {
    const answered = await api.patch(`${base}/responses/${who.person.id}`, {
      data: { answer: 'yes' },
    });
    expect(answered.status()).toBe(200);
  }
  expect((await api.put(`${base}/shortlist/preview`, { data: shortlist() })).ok()).toBe(true);
  expect((await api.post(`${base}/shortlist/take`, { data: { start: true } })).ok()).toBe(true);
  return organizer;
}

/** Signs in and opens the destination tab of the round; the first card is shown. */
async function openRound(page: Page, info: TestInfo, organizer: Created) {
  await signIn(page, organizer.inviteUrl);
  await open(page, info, 'Planung');
  await page.getByRole('tab', { name: 'Ziel' }).click();
  await expect(page.locator('.destination-card--top')).toContainText('Sarajevo');
  await expect(page.locator('.round-head .people > *')).toHaveCount(8);
}

/** Where the card, the buttons and the bars of the round stand in the window, in px from its top. */
const votingBands = (page: Page) =>
  page.evaluate(() => {
    const rect = (e: Element) => e.getBoundingClientRect();
    const one = (selector: string) => rect(document.querySelector(selector)!);
    const card = one('.destination-card--top');
    return {
      titleBar: one('.ui-mobilebar').bottom,
      menuBar: { top: one('.ui-bottomnav').top, bottom: one('.ui-bottomnav').bottom },
      card: { top: card.top, bottom: card.bottom, left: card.left, right: card.right },
      buttons: [...document.querySelectorAll('.swipe-buttons .ui-btn')].map((b) => ({
        top: rect(b).top,
        bottom: rect(b).bottom,
      })),
      head: one('.round-head').height,
      tabs: one('.ui-tabs').height,
      scrollY: window.scrollY,
      // Horizontally (N5): the page, the head against its card and the initials against the head.
      across: (() => {
        const head = document.querySelector('.round-head')!;
        const style = getComputedStyle(head);
        return {
          pageWidth: document.documentElement.scrollWidth,
          windowWidth: window.innerWidth,
          headLeft: rect(head).left,
          headRight: rect(head).right,
          headScroll: head.scrollWidth,
          headClient: head.clientWidth,
          // Where the content of the head ends: its right edge less border and padding.
          contentRight:
            rect(head).right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight),
          initialsRight: Math.max(
            ...[...head.querySelectorAll('.people > *')].map((e) => rect(e).right),
          ),
        };
      })(),
    };
  });

/** Two frames: the card measures where it starts when the window changes (F4.27) before they are over. */
const afterLayout = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );

/** Eight initials stay on one line (N8) and so must not push the head or the page wider (N5). */
function keepsWithinWidth(m: Awaited<ReturnType<typeof votingBands>>, label: string) {
  const x = m.across;
  expect(x.pageWidth, `${label}: page not wider than the window`).toBeLessThanOrEqual(
    x.windowWidth,
  );
  expect(x.headLeft, `${label}: head not left of its card`).toBeGreaterThanOrEqual(
    m.card.left - 0.5,
  );
  expect(x.headRight, `${label}: head not right of its card`).toBeLessThanOrEqual(
    m.card.right + 0.5,
  );
  expect(x.headScroll, `${label}: nothing of the head sticks out`).toBeLessThanOrEqual(
    x.headClient,
  );
  expect(x.initialsRight, `${label}: eight initials inside the head`).toBeLessThanOrEqual(
    x.contentRight + 0.5,
  );
}

/**
 * Emulates the wider fonts of the Linux runner (there the English tabs of the planning no longer
 * fit in one row): every glyph gets more room, whatever the font.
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
  test(`F4.27, N8: in the preliminary round the card and the yes and no buttons lie between title bar and menu bar without scrolling${wide ? ', also with wider fonts' : ''}`, async ({
    page,
  }, info) => {
    test.skip(!isPhone(info), 'phone format');
    await openRound(page, info, await roundOfEight());
    if (wide) await widerFonts(page);

    // The upright phone of the UI draft (360 x 698); the narrow one (N5) gets the same.
    const upright = PHONE.filter((s) => s.height > s.width).reverse();
    const between = async (size: Size, language: string) => {
      await page.setViewportSize(size);
      await page.evaluate(() => window.scrollTo(0, 0));
      await afterLayout(page);
      await shot(page, `vorrunde-f427-${language}`);
      const m = await votingBands(page);
      const label = `${wide ? 'wide ' : ''}${language} ${size.width} x ${size.height}`;
      // Values for the report: card and buttons as px from the top of the window.
      info.annotations.push({
        type: label,
        description: `card ${Math.round(m.card.top)} to ${Math.round(m.card.bottom)} (${Math.round(m.card.bottom - m.card.top)} px high), buttons ${Math.round(m.buttons[0]!.top)} to ${Math.round(m.buttons[0]!.bottom)}, tabs ${Math.round(m.tabs)} px high, title bar ends at ${Math.round(m.titleBar)}, menu bar starts at ${Math.round(m.menuBar.top)}, initials end at ${Math.round(m.across.initialsRight)} of ${Math.round(m.across.contentRight)}`,
      });
      expect(m.scrollY, `${label}: page at the top`).toBe(0);
      // The head keeps its height with eight persons missing and a long deadline (N8); with the
      // emulated wider fonts the English deadline may take a third line, and only the fit counts.
      if (!wide) expect(m.head, `${label}: height of the head`).toBeCloseTo(88, 0);
      keepsWithinWidth(m, label);
      expect(m.buttons.length, `${label}: yes and no`).toBe(2);
      expect(m.card.top, `${label}: card below the title bar`).toBeGreaterThanOrEqual(
        m.titleBar - 0.5,
      );
      for (const b of m.buttons) {
        // Not touching the card: a gap of 8 px by design, more than 4 px with the browsers' rounding.
        expect(
          b.top - m.card.bottom,
          `${label}: gap between card and buttons`,
        ).toBeGreaterThanOrEqual(4);
        expect(b.bottom, `${label}: buttons above the menu bar`).toBeLessThanOrEqual(
          m.menuBar.top + 0.5,
        );
      }
    };
    // Wider fonts only at 360 x 698, the format of F4.27: in the pipeline they come on top of the
    // wider Linux fonts, and at 320 x 658 the tabs then wrap and the card reaches its minimum height.
    for (const size of wide ? upright.slice(0, 1) : upright) await between(size, 'de');

    // The English texts are longer: the deadline wraps inside its place and the head stays as high.
    // Only the upright phone: at 320 px the three tabs of the English page wrap to a second line.
    await open(page, info, 'Mehr');
    await page.locator('#content').getByRole('button', { name: 'English' }).click();
    await page
      .locator('.ui-bottomnav')
      .getByRole('link', { name: 'Planning', exact: true })
      .click();
    await page.getByRole('tab', { name: 'Destination' }).click();
    await expect(page.locator('.destination-card--top')).toContainText('Sarajevo');
    await between(upright[0]!, 'en');
    // The longest label of the missing persons, at the narrow width: the head holds all eight initials.
    const narrow = upright[1]!;
    await page.setViewportSize(narrow);
    await page.evaluate(() => window.scrollTo(0, 0));
    keepsWithinWidth(await votingBands(page), `en ${narrow.width} x ${narrow.height}`);
  });
}

test('F4.27, N4, N8: with a bottom system inset (gesture navigation) the card, the buttons and the dialog keep clear of the system bar', async ({
  page,
  browserName,
}, info) => {
  test.skip(!isPhone(info), 'phone format');
  // Only Chromium can set the safe area (CDP); WebKit does not, see docs/05-test.md.
  test.skip(browserName !== 'chromium', 'safe area inset only in Chromium');
  const inset = 24;
  await openRound(page, info, await roundOfEight());
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: inset } });
  // With gesture navigation the app has the height of the display less the status bar (34 px).
  await page.setViewportSize({ width: 360, height: 746 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, 'vorrunde-inset');

  const m = await votingBands(page);
  expect(m.menuBar.bottom, 'menu bar reaches the bottom of the window').toBeCloseTo(746, 0);
  expect(m.menuBar.bottom - m.menuBar.top, 'menu bar grows by the inset').toBeCloseTo(
    64 + inset,
    0,
  );
  const items = await page
    .locator('.ui-bottomnav__item')
    .evaluateAll((all) => all.map((e) => e.getBoundingClientRect().bottom));
  for (const bottom of items)
    expect(bottom, 'items above the inset').toBeLessThanOrEqual(746 - inset + 0.5);
  expect(m.card.top, 'card below the title bar').toBeGreaterThanOrEqual(m.titleBar - 0.5);
  for (const b of m.buttons) {
    expect(b.top, 'buttons below the card').toBeGreaterThanOrEqual(m.card.bottom - 0.5);
    expect(b.bottom, 'buttons above the menu bar').toBeLessThanOrEqual(m.menuBar.top + 0.5);
  }

  // The sticky buttons stay a gap above the menu bar when the page scrolls on.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const scrolled = await votingBands(page);
  for (const b of scrolled.buttons) {
    expect(b.bottom, 'buttons above the menu bar when scrolled').toBeLessThanOrEqual(
      scrolled.menuBar.top - 7.5,
    );
  }

  // The end of a page keeps a gap above the menu bar, not hidden below it.
  await open(page, info, 'Verwaltung');
  await expect(page.locator('#content .list > li').nth(7)).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  expect(await page.evaluate(() => window.scrollY), 'the page scrolls').toBeGreaterThan(0);
  const last = await page.evaluate(() => {
    const content = document.querySelector('#content')!;
    const e = [...content.querySelectorAll('*')].reduce(
      (max, el) => Math.max(max, el.getBoundingClientRect().bottom),
      0,
    );
    return {
      bottom: e,
      menuBar: document.querySelector('.ui-bottomnav')!.getBoundingClientRect().top,
    };
  });
  expect(last.bottom, 'end of the page above the menu bar').toBeLessThanOrEqual(last.menuBar - 8);

  // A dialog is a sheet from the bottom: its buttons stay above the system bar.
  await open(page, info, 'Übersicht');
  await page.getByRole('button', { name: 'Weekend wechseln' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await shot(page, 'dialog-inset');
  for (const button of await dialog.getByRole('button').all()) {
    const box = (await button.boundingBox())!;
    expect(box.y + box.height, 'dialog buttons above the system bar').toBeLessThanOrEqual(
      746 - inset + 0.5,
    );
  }
});

/** Pencils of all rows stand on one x position, inside the row. */
async function columnOfPencils(rows: Locator, label: string) {
  await columnOf(rows, /ändern/, label);
}

/** The buttons of all rows whose label matches stand on one x position, inside the row (N5). */
async function columnOf(rows: Locator, name: RegExp, label: string) {
  const xs = await rows.evaluateAll(
    (items, source) =>
      items.flatMap((li) => {
        const button = [...li.querySelectorAll('button')].find((b) =>
          new RegExp(source).test(b.getAttribute('aria-label') || ''),
        );
        if (!button) return [];
        const r = button.getBoundingClientRect();
        return [{ left: r.left, right: r.right, rowRight: li.getBoundingClientRect().right }];
      }),
    name.source,
  );
  expect(xs.length, `${label}: buttons`).toBeGreaterThan(1);
  for (const x of xs) {
    expect(x.left, `${label}: column`).toBeCloseTo(xs[0]!.left, 0);
    expect(x.right, `${label}: inside`).toBeLessThanOrEqual(x.rowRight + 0.5);
  }
}

/**
 * Name and second line of every row on one line each, cut with an ellipsis before the buttons
 * (N5); with `cut` at least one of them is too long and really cut.
 */
async function cutWithEllipsis(rows: Locator, label: string, cut: boolean) {
  const lines = await rows.evaluateAll((items) =>
    items.flatMap((li) => {
      const center = li.querySelector('.center')!.getBoundingClientRect();
      const buttons = [...li.querySelectorAll('button')].map((b) => b.getBoundingClientRect().left);
      return [li.querySelector('.center > b')!, li.querySelector('.center > .ui-note')!].map(
        (e) => ({
          text: e.textContent,
          wrap: getComputedStyle(e).whiteSpace,
          overflow: getComputedStyle(e).textOverflow,
          cut: e.scrollWidth > e.clientWidth,
          right: e.getBoundingClientRect().right,
          limit: Math.min(center.right, ...buttons),
        }),
      );
    }),
  );
  expect(lines.length, label).toBeGreaterThan(2);
  for (const line of lines) {
    expect(line.wrap, `${label}: ${line.text} on one line`).toBe('nowrap');
    expect(line.overflow, `${label}: ${line.text} with ellipsis`).toBe('ellipsis');
    expect(line.right, `${label}: ${line.text} before the buttons`).toBeLessThanOrEqual(
      line.limit + 0.5,
    );
  }
  if (cut)
    expect(
      lines.some((line) => line.cut),
      `${label}: a long line is cut`,
    ).toBe(true);
}

async function inWindow(page: Page, button: Locator, label: string) {
  const box = (await button.boundingBox())!;
  const width = page.viewportSize()!.width;
  expect(box.x, `${label}: left edge`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${label}: right edge`).toBeLessThanOrEqual(width);
}

/** Buttons of a group stand equally wide one below the other or in one line, never offset (F4.1, N8). */
async function buttonsInOrder(buttons: Locator, label: string) {
  const boxes = (await buttons.evaluateAll((items) =>
    items.map((e) => e.getBoundingClientRect().toJSON()),
  )) as DOMRect[];
  expect(boxes.length, label).toBeGreaterThan(1);
  const first = boxes[0]!;
  const stacked = boxes.every(
    (b) => Math.abs(b.x - first.x) < 1 && Math.abs(b.width - first.width) < 1,
  );
  const lined = boxes.every(
    (b) => Math.abs(b.y - first.y) < 1 && Math.abs(b.height - first.height) < 1,
  );
  expect(
    stacked || lined,
    `${label}: ${JSON.stringify(boxes.map((b) => [Math.round(b.x), Math.round(b.y), Math.round(b.width)]))}`,
  ).toBe(true);
  if (lined) {
    const widths = boxes.map((b) => Math.round(b.width));
    expect(Math.max(...widths) - Math.min(...widths), `${label}: equal widths`).toBeLessThanOrEqual(
      1,
    );
  }
  // The main action comes first: on top when stacked, on the left in one line.
  const main = await buttons.evaluateAll((items) =>
    items.findIndex((e) => e.classList.contains('ui-btn--primary')),
  );
  expect(main, `${label}: main action`).toBeGreaterThanOrEqual(0);
  const place = (b: DOMRect) => (lined ? b.x : b.y);
  expect(place(boxes[main]!), `${label}: main action first`).toBeLessThanOrEqual(
    Math.min(...boxes.map(place)) + 0.5,
  );
}

test('N5, F4.1: poll, answers, results and the other views fit the window', async ({
  page,
}, info) => {
  const t = await scene({ dated: false });
  for (const [from, to] of [
    ['2027-09-16', '2027-09-19'],
    ['2027-09-23', '2027-09-26'],
  ]) {
    expect(
      (await t.api.post(`${t.base}/dates/options`, { data: { startsOn: from, endsOn: to } })).ok(),
    ).toBe(true);
  }
  await signIn(page, t.organizer.inviteUrl);
  await open(page, info, 'Planung');
  const phone = isPhone(info);

  // Poll with the card «Termin festlegen»: nothing sticks out before fixing (known finding).
  await expect(card(page, 'Termin festlegen')).toBeVisible();
  for (const size of sizes(phone)) {
    await page.setViewportSize(size);
    await fits(page, `Termin ${size.width}`);
    await shot(page, 'termin');
    const fixCard = (await card(page, 'Termin festlegen').boundingBox())!;
    expect(fixCard.x + fixCard.width, `card inside at ${size.width}`).toBeLessThanOrEqual(
      size.width,
    );
    for (const trash of await page.getByRole('button', { name: /Vorschlag .* löschen/ }).all()) {
      await inWindow(page, trash, `trash at ${size.width}`);
    }
  }

  // The tab «Termin» is as high with the tick as without (N8): compare it with the tab «Zusagen».
  const tabs = page.getByRole('tab');
  const heights = async () =>
    (await tabs.evaluateAll((items) =>
      items.map((e) => e.getBoundingClientRect().height),
    )) as number[];
  const without = await heights();
  expect(new Set(without).size, 'tabs without ticks').toBe(1);
  await page.getByRole('tab', { name: 'Zusagen' }).click();
  await expect(page.getByRole('heading', { name: 'Noch kein Termin' })).toBeVisible();
  await fits(page, 'Zusagen without date');

  // Everybody answers, then the date is fixed: the tick appears and the tab keeps its height.
  const fix = await page.getByRole('tab', { name: 'Termin' }).boundingBox();
  await page.getByRole('tab', { name: 'Termin' }).click();
  await page.getByRole('button', { name: 'Festlegen' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Festlegen' }).click();
  await expect(page.getByRole('status')).toHaveText('Termin festgelegt');
  await expect(page.locator('.ui-tab .tick svg').first()).toBeVisible();
  const withTick = await heights();
  expect(new Set(withTick).size, 'tabs with a tick').toBe(1);
  expect(withTick[0], 'height with and without tick').toBeCloseTo(without[0]!, 0);
  expect(fix!.height).toBeCloseTo(withTick[0]!, 0);

  // Further views of the signed-in app.
  for (const size of sizes(phone)) {
    await page.setViewportSize(size);
    for (const view of [
      'Übersicht',
      'Planung',
      'Weekends',
      'Verwaltung',
      ...(phone ? ['Mehr'] : []),
    ]) {
      await open(page, info, view);
      await fits(page, `${view} ${size.width}`);
      await shot(page, view.toLowerCase());
    }
    await open(page, info, 'Übersicht');
    await dialogFits(
      page,
      `Weekend wechseln ${size.width}`,
      page.getByRole('button', { name: 'Weekend wechseln' }),
    );
  }
});

test('N5, F6.1, F6.5, N4: program, expenses, photos and every dialog fit; the foot of the dialog of an item wraps', async ({
  page,
}, info) => {
  // Many formats and dialogs: in WebKit on the phone under the load of six workers close to 30 s.
  test.setTimeout(60_000);
  const t = await scene({ dated: true, destination: 'Porto' });
  const item = await t.api.post(`${t.base}/program/items`, {
    data: {
      kind: 'excursion',
      title: 'Abendessen mit langem Namen im Hafenviertel',
      startsAt: `${day(10)}T12:00:00.000Z`,
      timeZone: 'Europe/Zurich',
      place: 'Restaurante Ribeira, Rua da Alfândega, Porto',
    },
  });
  expect(item.status()).toBe(201);
  const expense = await t.api.put(`${t.base}/expenses/items/${crypto.randomUUID()}`, {
    data: {
      title: 'Znacht im Hafenviertel mit langem Namen',
      date: day(0),
      amount: 24_000,
      currency: 'CHF',
      category: 'Restaurants',
      payers: [{ personId: t.organizer.person.id }],
      shares: [t.organizer, ...t.others].map((p) => ({ personId: p.person.id })),
    },
  });
  expect(expense.status()).toBe(200);
  await signIn(page, t.organizer.inviteUrl);
  const phone = isPhone(info);

  for (const size of sizes(phone)) {
    await page.setViewportSize(size);
    for (const view of ['Übersicht', 'Planung', 'Programm', 'Ausgaben']) {
      await open(page, info, view);
      await fits(page, `${view} ${size.width}`);
      await shot(page, `reise-${view.toLowerCase()}`);
    }
    // Buttons of a pair: «Neue Zahlung» and «Neue Ausgabe» (F4.1 rule), «Zum Programm» and «Im Chat teilen».
    await open(page, info, 'Ausgaben');
    if (phone)
      await buttonsInOrder(page.locator('.ui-pagehead__actions .ui-btn'), `Ausgaben ${size.width}`);
    await open(page, info, 'Übersicht');
    const share = page
      .locator('.button-pair')
      .filter({ has: page.getByRole('button', { name: 'Im Chat teilen' }) });
    if (phone) await buttonsInOrder(share.locator('.ui-btn'), `Übersicht ${size.width}`);
    // Documents (title bar on the phone, side bar on the desktop) and photos (under «Mehr» on the phone).
    if (phone) {
      await page.getByRole('button', { name: 'Dokumente' }).click();
    } else {
      await page.locator('.ui-side').getByRole('link', { name: 'Dokumente' }).click();
    }
    await fits(page, `Dokumente ${size.width}`);
    if (phone) {
      await open(page, info, 'Mehr');
      await page.locator('#content').getByRole('button', { name: 'Fotos', exact: true }).click();
    } else {
      await page.locator('.ui-side').getByRole('link', { name: 'Fotos' }).click();
    }
    await fits(page, `Fotos ${size.width}`);

    // The dialog of an item: four buttons in the foot, each inside the window (F6.1, F6.5, N4).
    await open(page, info, 'Programm');
    await page.getByRole('button', { name: /Abendessen mit langem/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('.ui-dialog__foot .ui-btn')).toHaveCount(4);
    await fits(page, `Item ${size.width}`);
    await shot(page, 'item');
    for (const button of await dialog.locator('.ui-dialog__foot .ui-btn').all()) {
      await inWindow(page, button, `Item foot ${size.width}`);
    }
    await page.keyboard.press('Escape');

    // The other dialogs: new expense, new payment, edit of the item.
    await open(page, info, 'Ausgaben');
    await dialogFits(
      page,
      `Neue Ausgabe ${size.width}`,
      page.getByRole('button', { name: 'Neue Ausgabe' }),
    );
    await dialogFits(
      page,
      `Neue Zahlung ${size.width}`,
      page.getByRole('button', { name: 'Neue Zahlung' }),
    );
    for (const name of ['Salden', 'Ausgaben', 'Abrechnen', 'Kosten']) {
      const tab = page.getByRole('tab', { name, exact: true });
      if (await tab.count()) {
        await tab.click();
        await fits(page, `Ausgaben ${name} ${size.width}`);
      }
    }
    await page.getByRole('tab', { name: 'Ausgaben', exact: true }).click();
    await page
      .getByRole('button', { name: /Znacht im Hafenviertel/ })
      .first()
      .click();
    await fits(page, `Ausgabe ${size.width}`);
    await page.keyboard.press('Escape');
    await open(page, info, 'Programm');
    await page.getByRole('button', { name: /Abendessen mit langem/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Bearbeiten' }).click();
    await fits(page, `Item form ${size.width}`);
    await page.keyboard.press('Escape');
    if (phone) await open(page, info, 'Mehr');
    await fits(page, `Mehr ${size.width}`);
    for (const name of [/Anmeldecode/, /abmelden/i]) {
      const trigger = phone
        ? page.locator('#content').getByRole('button', { name })
        : page.locator('.ui-side').getByRole('button', { name });
      await dialogFits(page, `${String(name)} ${size.width}`, trigger.first());
    }
  }
});

test('N6, F12.2: the foot of the side bar holds its buttons for every name, the name cut and in full as a hint', async ({
  page,
  browser,
}, info) => {
  test.skip(isPhone(info), 'the side bar is only there from 768 px');
  const check = async (target: Page, label: string) => {
    const foot = target.locator('.ui-side__foot');
    await expect(foot).toBeVisible();
    await shot(target, `seitenleiste-${label}`);
    const side = (await target.locator('.ui-side').boundingBox())!;
    const content = (await target.locator('.ui-main').boundingBox())!;
    const buttons = (await foot
      .locator('.ui-btn')
      .evaluateAll((items) => items.map((e) => e.getBoundingClientRect().toJSON()))) as DOMRect[];
    // The name ends inside the side bar, cut with an ellipsis.
    const person = (await foot.locator('.side-person').boundingBox())!;
    expect(person.x + person.width, `${label}: name inside the side bar`).toBeLessThanOrEqual(
      side.x + side.width,
    );
    expect(buttons.length, label).toBe(4);
    for (const b of buttons) {
      expect(b.x, `${label}: left`).toBeGreaterThanOrEqual(side.x);
      expect(b.x + b.width, `${label}: right`).toBeLessThanOrEqual(side.x + side.width);
      expect(b.x + b.width, `${label}: not in the content`).toBeLessThanOrEqual(content.x);
      expect(b.width, `${label}: width`).toBeCloseTo(buttons[0]!.width, 0);
      expect(b.height, `${label}: height`).toBeCloseTo(buttons[0]!.height, 0);
      // As large as the small icon button of the style: never squeezed.
      expect(b.width, `${label}: no shrinking`).toBeGreaterThanOrEqual(26);
    }
    return buttons[0]!.width;
  };
  await asAdmin(page.context());
  await page.goto('/');
  const wide = await check(page, 'Administrator');
  await expect(page.locator('.ui-side__foot')).toContainText('Administrator');

  const api = await adminApi();
  const person = await createPerson(api, 'Christoph von Hohenlohe-Langenburg');
  const other = await browser.newContext(contextOptions(info));
  const second = await other.newPage();
  await signIn(second, person.inviteUrl);
  expect(await check(second, 'Christoph'), 'same size for every name').toBeCloseTo(wide, 0);
  // The full name stays reachable as a hint.
  await expect(second.locator('.ui-side__foot [title]').first()).toHaveAttribute(
    'title',
    person.person.name,
  );
  // Initials and name on one line, the long name cut with an ellipsis.
  const name = await second.locator('.side-person .truncate').evaluate((e) => ({
    cut: e.scrollWidth > e.clientWidth,
    overflow: getComputedStyle(e).textOverflow,
    box: e.getBoundingClientRect().toJSON() as DOMRect,
    initials: e.previousElementSibling!.getBoundingClientRect().toJSON() as DOMRect,
  }));
  expect(name.cut, 'long name cut').toBe(true);
  expect(name.overflow, 'ellipsis').toBe('ellipsis');
  expect(Math.abs(centre(name.box) - centre(name.initials)), 'one line').toBeLessThan(2);
  await other.close();
});

test('N7: the colour of the system bars follows the chosen scheme', async ({ page }, info) => {
  // The system is light; the choice of the app decides, not the system.
  await page.emulateMedia({ colorScheme: 'light' });
  const t = await scene({ dated: false });
  await signIn(page, t.organizer.inviteUrl);
  const colour = () =>
    page.evaluate(() => ({
      count: document.querySelectorAll('meta[name="theme-color"]').length,
      content: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
      scheme: document.documentElement.dataset.theme,
      bar: getComputedStyle(document.querySelector('.ui-mobilebar, .ui-side') as Element)
        .backgroundColor,
    }));
  const toggle = async (label: string) => {
    if (isPhone(info)) {
      await open(page, info, 'Mehr');
      await page
        .locator('#content')
        .getByRole('button', { name: /Farbschema/ })
        .click();
    } else {
      await page.locator('.ui-side').getByRole('button', { name: label }).click();
    }
  };
  const first = await colour();
  expect(first.count).toBe(1);
  const toDark = first.scheme === 'light';
  await toggle(toDark ? 'Dunkles Farbschema' : 'Helles Farbschema');
  const second = await colour();
  expect(second.scheme).toBe(toDark ? 'dark' : 'light');
  expect(second.count).toBe(1);
  expect(second.content).toBe(toDark ? '#292927' : '#fcfcfb');
  // After a reload the chosen scheme sets the colour before the app runs.
  await page.reload();
  await expect(page.locator('.ui-app')).toBeVisible();
  const reloaded = await colour();
  expect(reloaded.scheme).toBe(second.scheme);
  expect(reloaded.content).toBe(second.content);
  // Back, with a scheme of the system that differs from the choice.
  await toggle(toDark ? 'Helles Farbschema' : 'Dunkles Farbschema');
  expect((await colour()).content).toBe(first.content);
});

test('N7: the colour of the manifest is the dark colour of the menu bar, which the navigation bar of Android takes in both schemes', async ({
  page,
}, info) => {
  // The manifest knows one colour. The navigation bar of the installed app takes it in both
  // schemes, so it has to be the dark colour the app itself sets in the dark scheme.
  const manifest = (await (await page.request.get('/manifest.webmanifest')).json()) as {
    theme_color: string;
  };
  await page.emulateMedia({ colorScheme: 'dark' });
  const t = await scene({ dated: false });
  await signIn(page, t.organizer.inviteUrl);
  const phone = isPhone(info);
  const dark = await page.evaluate(
    (phone) => ({
      scheme: document.documentElement.dataset.theme,
      meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
      // The menu bar exists on the phone only; the side bar has the same surface colour.
      bar: getComputedStyle(document.querySelector(phone ? '.ui-bottomnav' : '.ui-side')!)
        .backgroundColor,
    }),
    phone,
  );
  expect(dark.scheme).toBe('dark');
  expect(manifest.theme_color, 'manifest and theme-color in the dark scheme').toBe(dark.meta);
  const [r, g, b] = dark.bar.match(/\d+/g)!.map(Number);
  const hex = '#' + [r, g, b].map((n) => n!.toString(16).padStart(2, '0')).join('');
  expect(manifest.theme_color, 'manifest and background of the menu bar').toBe(hex);
});

test('F7.1, F7.3, F7.11, F7.14, N4, N8: the dialog «Neue Ausgabe» is compact and reaches the main fields without scrolling', async ({
  page,
}, info) => {
  const t = await scene({ dated: true, destination: 'Porto' });
  await signIn(page, t.organizer.inviteUrl);
  await open(page, info, 'Ausgaben');
  await page.getByRole('button', { name: 'Neue Ausgabe' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  for (const size of sizes(isPhone(info))) {
    await page.setViewportSize(size);
    await fits(page, `Neue Ausgabe ${size.width}`);
    await shot(page, 'neue-ausgabe');
    const body = (await dialog.locator('.ui-dialog__body').boundingBox())!;
    const inside = async (locator: Locator, label: string) => {
      const box = (await locator.boundingBox())!;
      expect(box.y, `${label}: top`).toBeGreaterThanOrEqual(body.y - 0.5);
      expect(
        box.y + box.height,
        `${label}: bottom, no scrolling at ${size.width} x ${size.height}`,
      ).toBeLessThanOrEqual(body.y + body.height + 0.5);
      expect(box.x + box.width, `${label}: right`).toBeLessThanOrEqual(size.width);
      return box;
    };
    // Landscape (740 x 320) has no room for all of it: the main fields are checked upright and on
    // the desktop.
    if (!(size.width < 768 && size.width > size.height)) {
      await inside(dialog.getByLabel('Titel'), 'Titel');
      await inside(dialog.getByLabel('Betrag', { exact: true }), 'Betrag');
      await inside(dialog.getByLabel('Bezahlt von'), 'Bezahlt von');
      const category = await inside(dialog.getByLabel('Kategorie'), 'Kategorie');
      const date = await inside(dialog.getByLabel('Datum'), 'Datum');
      expect(Math.abs(category.y - date.y), 'category and date in one line').toBeLessThan(2);
      const save = (await dialog.getByRole('button', { name: 'Speichern' }).boundingBox())!;
      expect(save.y + save.height).toBeLessThanOrEqual(size.height);
    }
    // The same size of text in inputs and selects.
    const sizeOf = (locator: Locator) => locator.evaluate((e) => getComputedStyle(e).fontSize);
    expect(await sizeOf(dialog.getByLabel('Bezahlt von'))).toBe(
      await sizeOf(dialog.getByLabel('Titel')),
    );
    expect(await sizeOf(dialog.getByLabel('Kategorie'))).toBe(
      await sizeOf(dialog.getByLabel('Titel')),
    );
    // The line for a note: one text line on the desktop, room for two on the phone.
    const note = (await dialog.locator('.ui-form > p.hint').first().boundingBox())!;
    expect(note.height, 'note line').toBeLessThanOrEqual(size.width < 768 ? 32.5 : 20);
    // The receipt is a small button.
    const receipt = (await dialog.locator('.receipt--new').boundingBox())!;
    expect(receipt.height, 'receipt button').toBeLessThanOrEqual(48);
    expect(receipt.width, 'receipt button').toBeLessThanOrEqual(200);
  }

  // Percent and amount per person show after «Ungleich aufteilen», names give way to them.
  await expect(dialog.getByLabel(/^Prozent für /)).toHaveCount(0);
  await dialog.getByLabel('Betrag', { exact: true }).fill('100');
  await dialog.getByLabel('Betrag', { exact: true }).press('Enter');
  await dialog.getByRole('button', { name: 'Ungleich aufteilen' }).click();
  await expect(dialog.getByRole('button', { name: 'Gleichmässig' })).toBeVisible();
  for (const size of sizes(isPhone(info))) {
    await page.setViewportSize(size);
    await fits(page, `Ungleich ${size.width}`);
    await shot(page, 'neue-ausgabe-ungleich');
    const rows = await dialog.locator('.shares > li').evaluateAll((items) =>
      items.map((li) => {
        const label = li.querySelector('.ui-check')!.getBoundingClientRect();
        const percent = li.querySelector('input[aria-label^="Prozent"]')!.getBoundingClientRect();
        return { labelRight: label.right, percentLeft: percent.left, width: label.width };
      }),
    );
    expect(rows.length).toBe(4);
    for (const r of rows) {
      expect(r.labelRight, 'name does not cover the percent field').toBeLessThanOrEqual(
        r.percentLeft + 0.5,
      );
      expect(r.width, 'name keeps some room').toBeGreaterThan(40);
    }
  }
  await dialog.getByRole('button', { name: 'Gleichmässig' }).click();
  await expect(dialog.getByLabel(/^Prozent für /)).toHaveCount(0);

  // On the phone the fields below the note keep their place for an empty, a short and a long note.
  if (isPhone(info)) {
    const note = dialog.locator('.ui-form > p.hint').first();
    const amountField = dialog.getByLabel('Betrag', { exact: true });
    const currencyField = dialog.getByLabel('Währung');
    for (const size of PHONE.filter((s) => s.width < 400)) {
      await page.setViewportSize(size);
      const place = async () => (await dialog.getByLabel('Bezahlt von').boundingBox())!.y;
      await currencyField.selectOption('CHF');
      await expect(note).toHaveText('');
      const empty = await place();
      await amountField.fill('186.50');
      await amountField.press('Enter');
      await currencyField.selectOption('EUR');
      await expect(note).toContainText(/^Tageskurs .*, ergibt /);
      expect(await place(), `short note at ${size.width}`).toBeCloseTo(empty, 0);
      await amountField.fill('12345.60');
      await amountField.press('Enter');
      await expect(note).toContainText(/ergibt \d+.\d{3}\.\d{2} CHF/);
      expect(await place(), `long note at ${size.width}`).toBeCloseTo(empty, 0);
      await currencyField.selectOption('ALL');
      await expect(note).toHaveText(/^Kurs fehlt\./);
      expect(await place(), `missing rate at ${size.width}`).toBeCloseTo(empty, 0);
      // The full text stays reachable as a hint.
      await expect(note).toHaveAttribute('title', /^Kurs fehlt\. Ein Organisator/);
      await shot(page, 'neue-ausgabe-hinweis-lang');
    }
    await currencyField.selectOption('CHF');
    await amountField.fill('100');
    await amountField.press('Enter');
  }

  // An ordinary expense: title, amount, save (F7.1).
  await dialog.getByLabel('Titel').fill('Znacht');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page
    .getByRole('tab', { name: 'Ausgaben', exact: true })
    .click()
    .catch(() => undefined);
  await expect(page.getByText('Znacht').first()).toBeVisible();
});

/**
 * Margins above and below the rows of every list or table in a card, and the median space between
 * two of its rows. A row counts with what one sees of it: text, icons, fields, boxes with a
 * background or border, and the line it keeps for a note.
 */
async function cardSpacing(page: Page) {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  return page.evaluate(() => {
    const lists = '.list, .history, .rank, .shares, .payers, .refused, .ui-table';
    const visible = (r: DOMRect) => r.width > 0 && r.height > 0;
    /** Union of what one sees of a row: text, icons, fields and boxes with a background or border. */
    const content = (row: Element) => {
      let top = Infinity;
      let bottom = -Infinity;
      const add = (r: DOMRect) => {
        if (!visible(r)) return;
        top = Math.min(top, r.top);
        bottom = Math.max(bottom, r.bottom);
      };
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.nodeType === Node.TEXT_NODE) {
          if (!n.textContent!.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          add(range.getBoundingClientRect());
          continue;
        }
        const e = n as Element;
        const s = getComputedStyle(e);
        if (s.visibility === 'hidden') continue;
        if (/^(TR|TD|TH)$/.test(e.tagName)) continue;
        const boxed =
          /^(svg|IMG|INPUT|SELECT|TEXTAREA)$/.test(e.tagName) ||
          e.matches('.ui-note') ||
          !/(rgba\(.*, 0\)|transparent)$/.test(s.backgroundColor) ||
          (parseFloat(s.borderTopWidth) > 0 &&
            !/(rgba\(.*, 0\)|transparent)$/.test(s.borderTopColor));
        if (boxed) add(e.getBoundingClientRect());
      }
      return { top, bottom };
    };
    const out: {
      card: string;
      kind: string;
      top: number;
      between: number;
      bottom: number;
      rows: number;
    }[] = [];
    for (const card of document.querySelectorAll('.ui-card')) {
      if (!visible(card.getBoundingClientRect())) continue;
      for (const list of card.querySelectorAll(lists)) {
        if (list.parentElement!.closest(lists)) continue;
        if (!visible(list.getBoundingClientRect())) continue;
        const rows = [
          ...(list.matches('.ui-table')
            ? list.querySelectorAll(':scope > * > tr')
            : list.querySelectorAll(':scope > li')),
        ].filter((r) => visible(r.getBoundingClientRect()));
        if (rows.length < 2) continue;
        const cs = getComputedStyle(card);
        const box = card.getBoundingClientRect();
        let above = box.top + parseFloat(cs.borderTopWidth);
        let below = box.bottom - parseFloat(cs.borderBottomWidth);
        for (let e: Element = list; e !== card; e = e.parentElement!) {
          for (let s = e.previousElementSibling; s; s = s.previousElementSibling) {
            const r = s.getBoundingClientRect();
            if (visible(r)) above = Math.max(above, r.bottom);
          }
          for (let s = e.nextElementSibling; s; s = s.nextElementSibling) {
            const r = s.getBoundingClientRect();
            if (visible(r)) below = Math.min(below, r.top);
          }
        }
        const boxes = rows.map(content);
        const gaps = boxes
          .slice(1)
          .map((b, i) => b.top - boxes[i]!.bottom)
          .sort((a, b) => a - b);
        const between = gaps[Math.floor((gaps.length - 1) / 2)]!;
        const round = (x: number) => Math.round(x * 10) / 10;
        out.push({
          card: (card.querySelector('.ui-card__title')?.textContent ?? '').trim() || '(no title)',
          kind: list.className,
          top: round(boxes[0]!.top - above),
          between: round(between),
          bottom: round(below - boxes.at(-1)!.bottom),
          rows: rows.length,
        });
      }
    }
    return out;
  });
}

const SPACING: Size[] = [
  { width: 320, height: 658 },
  { width: 360, height: 698 },
];

test('N4, N8: a list or table in a card keeps above and below at most the space between two of its rows', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90_000);
  const phone = isPhone(info);
  const seen = new Set<string>();
  const check = async (target: Page, label: string) => {
    await target.mouse.move(0, 0);
    for (const m of await cardSpacing(target)) {
      seen.add(m.card);
      const what = `${label} «${m.card}» (${m.kind})`;
      expect(m.top, `${what}: top ${m.top} > between ${m.between}`).toBeLessThanOrEqual(
        m.between + 0.5,
      );
      expect(m.bottom, `${what}: bottom ${m.bottom} > between ${m.between}`).toBeLessThanOrEqual(
        m.between + 0.5,
      );
    }
    // The rows keep their height (N8).
    const rows = await target
      .locator('.ui-card .list:not(.list--responses) > li')
      .evaluateAll((items) => items.map((li) => li.getBoundingClientRect().height));
    for (const height of rows) expect(height, `${label}: row height`).toBeGreaterThanOrEqual(52);
  };
  const views = phone ? SPACING : sizes(false);

  // Participants, answers and balances of a weekend with date and destination.
  const t = await scene({ dated: true, destination: 'Porto' });
  await signIn(page, t.organizer.inviteUrl);
  for (const size of views) {
    await page.setViewportSize(size);
    for (const view of ['Übersicht', 'Planung', 'Ausgaben']) {
      await open(page, info, view);
      if (view === 'Planung') await page.getByRole('tab', { name: 'Zusagen' }).click();
      await expect(page.locator('.ui-card .list > li').first()).toBeVisible();
      await check(page, `${view} ${size.width}`);
    }
  }

  // The table of the date poll and the list for fixing the date.
  const poll = await scene({ dated: false });
  for (const [from, to] of [
    ['2027-09-16', '2027-09-19'],
    ['2027-09-23', '2027-09-26'],
  ]) {
    const response = await poll.api.post(`${poll.base}/dates/options`, {
      data: { startsOn: from, endsOn: to },
    });
    expect(response.ok()).toBe(true);
  }
  await signIn(page, poll.organizer.inviteUrl);
  for (const size of views) {
    await page.setViewportSize(size);
    await open(page, info, 'Planung');
    await expect(page.locator('.ui-card .ui-table')).toBeVisible();
    await check(page, `Termin ${size.width}`);
  }

  // Persons, categories and keys of the administrator.
  const api = await adminApi();
  for (const name of [unique('KI Abstand'), unique('KI Abstand')]) {
    expect((await api.post('/api/keys', { data: { name, access: 'read' } })).status()).toBe(201);
  }
  const context = await browser.newContext(contextOptions(info));
  await asAdmin(context);
  const admin = await context.newPage();
  await admin.goto('/');
  for (const size of views) {
    await admin.setViewportSize(size);
    await open(admin, info, 'Verwaltung');
    await expect(
      admin.locator('.ui-card').filter({ hasText: 'KI-Zugriff' }).locator('li').first(),
    ).toBeVisible();
    await check(admin, `Verwaltung ${size.width}`);
  }
  await context.close();

  for (const title of [
    'Teilnehmer',
    'Alle Antworten',
    'Salden',
    'Termin festlegen',
    'Personen und Einladungen',
    'KI-Zugriff',
  ]) {
    expect([...seen], `card «${title}» measured`).toContain(title);
  }
});

test('N4, N8: the dialog «Neue Ausgabe» is tighter and its fields keep their place', async ({
  page,
}, info) => {
  const t = await scene({ dated: true, destination: 'Porto' });
  await signIn(page, t.organizer.inviteUrl);
  await open(page, info, 'Ausgaben');
  await page.getByRole('button', { name: 'Neue Ausgabe' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const phone = isPhone(info);
  for (const size of phone ? SPACING : sizes(false)) {
    await page.setViewportSize(size);
    await shot(page, 'neue-ausgabe-eng');
    // Content of the body: before this rule 616 px on the phone and 480 px on the desktop; the gaps
    // between the ticks for whom (6 px a row) and the line of its own for «Beleg» (22 px) are gone.
    const content = await dialog.locator('.ui-dialog__body').evaluate((e) => e.scrollHeight);
    expect(content, `content of the dialog at ${size.width}`).toBeLessThanOrEqual(
      phone ? 590 : 462,
    );
    // Ticks for whom: rows without gaps, each one a touch target, every box equally big.
    const rows = await dialog.locator('.shares > li').evaluateAll((items) =>
      items.map((li) => {
        const r = li.getBoundingClientRect();
        const box = li.querySelector('input')!.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height, box: box.width };
      }),
    );
    const tops = [...new Set(rows.map((r) => Math.round(r.top)))].sort((a, b) => a - b);
    for (let i = 1; i < tops.length; i++) {
      const above = rows.find((r) => Math.round(r.top) === tops[i - 1])!;
      expect(tops[i]! - above.bottom, 'no gap between the rows').toBeLessThan(1);
    }
    for (const r of rows) {
      if (phone) expect(r.height, 'row of a tick').toBeGreaterThanOrEqual(44);
      expect(r.box, 'box of a tick').toBeCloseTo(rows[0]!.box, 1);
    }
    // «Beleg» and its button in one line.
    const caption = (await dialog.locator('.caption').boundingBox())!;
    const receipt = (await dialog.locator('.receipt--new').boundingBox())!;
    expect(Math.abs(centre(caption) - centre(receipt)), '«Beleg» beside its button').toBeLessThan(
      2,
    );
  }

  // Nothing moves when a person is taken out, an amount is entered or an error shows.
  const fields = [
    dialog.getByLabel('Titel'),
    dialog.getByLabel('Betrag', { exact: true }),
    dialog.getByLabel('Bezahlt von'),
    dialog.getByLabel('Kategorie'),
    dialog.getByLabel('Datum'),
    dialog.locator('.receipt--new'),
    dialog.getByRole('button', { name: 'Speichern' }),
  ];
  const places = async () => Promise.all(fields.map(async (f) => (await f.boundingBox())!.y));
  const before = await places();
  await dialog.locator('.shares input[type=checkbox]').first().uncheck();
  expect(await places(), 'after taking a person out').toEqual(before);
  await dialog.getByLabel('Betrag', { exact: true }).fill('84.20');
  await dialog.getByLabel('Betrag', { exact: true }).press('Tab');
  expect(await places(), 'after the amount').toEqual(before);
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog.locator('.ui-field__error')).toHaveText(/Titel/);
  expect(await places(), 'with an error').toEqual(before);
});
