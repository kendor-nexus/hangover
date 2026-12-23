import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  expect,
  request,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';
import {
  adminApi,
  BASE_URL,
  connected,
  controlled,
  createTeam,
  day,
  isPhone,
  open,
  rects,
  ROOT,
  signIn,
  type Created,
  type TeamOptions,
} from './support.ts';

type Finding = {
  stage: string;
  shortlist: {
    id: string;
    city: string;
    costs: { totalMax: number };
    images: { title: string; chosen: boolean }[];
  }[];
  rounds: { id: string; kind: string; entries: { destinationId: string }[] }[];
  myBallot: Record<string, unknown> | null;
};
type Shortlist = { destinations: Record<string, unknown>[] };

const reference = (): Shortlist =>
  JSON.parse(
    readFileSync(path.join(ROOT, 'shared/fixtures/shortlist-2027.json'), 'utf8'),
  ) as Shortlist;

/** API in the name of a person, signed in with her invitation link. */
async function apiOf(who: Created): Promise<APIRequestContext> {
  const api = await request.newContext({ baseURL: BASE_URL });
  // The secret of the link is its fragment (docs/03-arch.md, Sign-in).
  const token = new URL(who.inviteUrl).hash.slice(1);
  expect((await api.post('/api/auth/invite/session', { data: { token } })).ok()).toBe(true);
  return api;
}

/** Orga organizes, Anna and Ben take part; all three have confirmed (D1). */
async function team(settings: TeamOptions['settings'] = {}) {
  const { organizer, anna, ben, base } = await createTeam(await adminApi(), {
    startsOn: day(200),
    endsOn: day(203),
    settings,
    confirmed: true,
  });
  return {
    organizer,
    anna,
    ben,
    base,
    api: { organizer: await apiOf(organizer), anna: await apiOf(anna), ben: await apiOf(ben) },
  };
}
type Team = Awaited<ReturnType<typeof team>>;

/** The first `n` destinations of the reference, taken with the preliminary round started. */
async function started(t: Team, n: number): Promise<Finding> {
  const shortlist = { destinations: reference().destinations.slice(0, n) };
  expect((await t.api.organizer.put(`${t.base}/shortlist/preview`, { data: shortlist })).ok()).toBe(
    true,
  );
  const taken = await t.api.organizer.post(`${t.base}/shortlist/take`, { data: { start: true } });
  expect(taken.ok()).toBe(true);
  return (await taken.json()) as Finding;
}

/** Saves a ballot over the API and returns the new state. */
async function vote(t: Team, api: APIRequestContext, view: Finding, ballot: object) {
  const saved = await api.put(`${t.base}/rounds/${view.rounds.at(-1)!.id}/ballot`, {
    data: ballot,
  });
  expect(saved.ok()).toBe(true);
  return (await saved.json()) as Finding;
}

const yesTo = (view: Finding, indexes: number[]) => ({
  answers: Object.fromEntries(view.shortlist.map((d, i) => [d.id, indexes.includes(i)])),
});

async function openDestination(page: Page, info: TestInfo) {
  await open(page, info, 'Planung');
  await page.getByRole('tab', { name: 'Ziel' }).click();
}

/** Drags with the pointer like a finger or a mouse would. */
async function drag(page: Page, target: Locator, dx: number, dy: number) {
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + Math.min(box.height / 2, 200);
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x + (dx * i) / 10, y + (dy * i) / 10);
  await page.mouse.up();
}

test('F4.9, F4.11, F4.10, F4.12, F4.13: paste, check, edit and take the reference shortlist', async ({
  page,
}, info) => {
  const t = await team();
  await signIn(page, t.organizer.inviteUrl);
  await openDestination(page, info);

  // F4.9: the template asks for 20 destinations unless another number is chosen.
  const template = page.getByLabel('Vorlage');
  await expect(template).toContainText('Ermittle 20 Reiseziele');
  await expect(template).toContainText('3 Personen');
  await page.getByLabel('Anzahl Ziele').fill('35');
  await expect(template).toContainText('Ermittle 35 Reiseziele');

  // F4.11: no JSON, or a destination without a mandatory field, takes nothing.
  const answer = page.getByLabel('Antwort der KI');
  const alert = page
    .locator('.ui-card')
    .filter({ hasText: '2. Antwort einfügen' })
    .getByRole('alert');
  await answer.fill('Hier sind die Ziele: Porto, Budapest');
  await page.getByRole('button', { name: 'Vorschau' }).click();
  await expect(alert).toHaveText('Die Antwort ist kein lesbares JSON. Übernommen wird nichts.');
  const broken = reference();
  delete broken.destinations[2]!.nightlife;
  await answer.fill(JSON.stringify(broken));
  await page.getByRole('button', { name: 'Vorschau' }).click();
  await expect(alert).toHaveText(
    'Ziel 3 (Belgrad): Das Feld «nightlife» fehlt. Übernommen wird nichts.',
  );

  // F4.10: all 35 in the preview; F4.12, F4.13: pictures from the fake, none for Skopje.
  await answer.fill(JSON.stringify(reference()));
  await page.getByRole('button', { name: 'Vorschau' }).click();
  const preview = page.locator('.ui-card').filter({ hasText: 'Vorschau: 35 Ziele' });
  const row = (city: string) => preview.locator('.list > li').filter({ hasText: `${city},` });
  await expect(row('Budapest').locator('img')).toBeVisible();
  // The picture loads from the API, also under the Content-Security-Policy.
  await expect
    .poll(() =>
      row('Budapest')
        .locator('img')
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBeGreaterThan(0);
  await expect(row('Skopje')).toContainText('2 h 12');
  await expect(row('Skopje').locator('img')).toHaveCount(0);

  await row('Budapest').getByRole('button', { name: 'Budapest: Angaben und Bild ändern' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Total bis').fill('999');
  const second = dialog.getByRole('button', { name: /^Bild Budapest 2 / });
  await second.click();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(row('Budapest')).toContainText('680 bis 999 CHF');
  await row('Skopje').getByRole('button', { name: 'Skopje entfernen' }).click();
  await expect(page.getByText('Vorschau: 34 Ziele')).toBeVisible();

  // F4.1: taking it starts the preliminary round.
  await page.getByRole('button', { name: 'Übernehmen und Vorrunde starten' }).click();
  await expect(page.locator('.round-head')).toContainText('Vorrunde');
  await expect(page.getByText('Ziel 1 von 34')).toBeVisible();
  const view = (await (await t.api.anna.get(`${t.base}/destination-finding`)).json()) as Finding;
  expect(view.shortlist).toHaveLength(34);
  expect(view.shortlist[0]!.costs.totalMax).toBe(999);
  expect(view.shortlist[0]!.images.find((i) => i.chosen)?.title).toBe('Budapest 2');
});

test('F4.1: taking without start leaves the shortlist without a round until it is started', async ({
  page,
}, info) => {
  const t = await team();
  const shortlist = { destinations: reference().destinations.slice(0, 3) };
  expect((await t.api.organizer.put(`${t.base}/shortlist/preview`, { data: shortlist })).ok()).toBe(
    true,
  );
  await signIn(page, t.organizer.inviteUrl);
  await openDestination(page, info);

  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Shortlist übernommen');
  await expect(page.locator('.browse-count')).toHaveText('3 von 3 Zielen');
  const taken = (await (await t.api.anna.get(`${t.base}/destination-finding`)).json()) as Finding;
  expect(taken.shortlist).toHaveLength(3);
  expect(taken.rounds).toHaveLength(0);

  await page.getByRole('button', { name: 'Vorrunde starten' }).click();
  await expect(page.locator('.round-head')).toContainText('Vorrunde');
  const view = (await (await t.api.anna.get(`${t.base}/destination-finding`)).json()) as Finding;
  expect(view.rounds).toHaveLength(1);
});

test('F4.3, F4.2, F4.16, N8: one destination after the other by swiping, buttons or arrow keys', async ({
  page,
}, info) => {
  const t = await team();
  const view = await started(t, 6);
  await signIn(page, t.anna.inviteUrl);
  await openDestination(page, info);

  // F4.2: the card shows up to six parts of the profile, «Alle Angaben» everything. A card of less
  // height, such as on the upright phone where it shares the window with the buttons (F4.27), keeps
  // the first three rows.
  const card = page.locator('.destination-card--top');
  await expect(card).toHaveAttribute('aria-label', 'Budapest');
  await expect(card).toContainText('Partystadt mit Thermalbädern');
  const labels = ['Flug', 'Kosten', 'Ausgang', 'Essen', 'Ausflug', 'Wetter'];
  const full = (await card.boundingBox())!.height >= 340;
  for (const [i, label] of labels.entries()) {
    const row = card.locator('dt').getByText(label, { exact: true });
    if (full || i < 3) await expect(row).toBeVisible();
    else await expect(row).toBeHidden();
  }
  await card.getByRole('button', { name: 'Alle Angaben' }).click();
  const details = page.getByRole('dialog');
  for (const label of ['Charakter', 'Tagesausflüge', 'Anlässe', 'Hinweise']) {
    await expect(details.locator('dt').getByText(label, { exact: true })).toBeVisible();
  }
  await expect(details).toContainText('Szentendre');
  await details.locator('.ui-dialog__foot').getByRole('button', { name: 'Schliessen' }).click();

  // N8: swiping and voting move none of the other elements.
  const steady = () =>
    rects(page.locator('.round-head, .ui-tab, .swipe-head, .card-field, .swipe-buttons .ui-btn'));
  const before = await steady();
  await drag(page, card, 160, 0);
  await expect(page.getByText('Ziel 2 von 6')).toBeVisible();
  await expect(card).toHaveAttribute('aria-label', 'Prag');
  expect(await steady(), 'after swiping right').toEqual(before);
  await drag(page, card, -160, 0);
  await expect(page.getByText('Ziel 3 von 6')).toBeVisible();
  // A short drag is no vote.
  await drag(page, card, 40, 0);
  await expect(page.getByText('Ziel 3 von 6')).toBeVisible();
  if (isPhone(info)) {
    await page.getByRole('button', { name: 'Ja', exact: true }).click();
    await expect(page.getByText('Ziel 4 von 6')).toBeVisible();
    await page.getByRole('button', { name: 'Nein', exact: true }).click();
  } else {
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText('Ziel 4 von 6')).toBeVisible();
    await page.keyboard.press('ArrowLeft');
  }
  await expect(page.getByText('Ziel 5 von 6')).toBeVisible();
  expect(await steady(), 'after buttons or keys').toEqual(before);

  // The previous destination once more: Sofia becomes a yes, then on with Bukarest.
  await page.getByRole('button', { name: 'Letztes Ziel nochmals' }).click();
  await expect(card).toHaveAttribute('aria-label', 'Sofia');
  await page.getByRole('button', { name: 'Ja', exact: true }).click();
  await expect(card).toHaveAttribute('aria-label', 'Bukarest');
  await page.getByRole('button', { name: 'Ja', exact: true }).click();
  await expect(card).toHaveAttribute('aria-label', 'Riga');
  await page.getByRole('button', { name: 'Nein', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Abgestimmt');

  // Own answers stay changeable; Anna is no longer missing (F4.16).
  const mine = page.locator('.ui-card').filter({ hasText: 'Meine Bewertung' });
  await mine.getByRole('group', { name: 'Belgrad' }).getByRole('button', { name: 'Ja' }).click();
  await expect(page.locator('.round-head .initials')).toHaveCount(2);
  const ids = view.shortlist.map((d) => d.id);
  await expect
    .poll(
      async () =>
        ((await (await t.api.anna.get(`${t.base}/destination-finding`)).json()) as Finding)
          .myBallot,
    )
    .toEqual({
      answers: {
        [ids[0]!]: true,
        [ids[1]!]: false,
        [ids[2]!]: true,
        [ids[3]!]: true,
        [ids[4]!]: true,
        [ids[5]!]: false,
      },
    });
});

test('F4.3: quick keys or taps during the swipe animation all count, one card after the other @browsers', async ({
  page,
}, info) => {
  const t = await team();
  const view = await started(t, 6);
  await signIn(page, t.anna.inviteUrl);
  await openDestination(page, info);
  await expect(page.getByText('Ziel 1 von 6')).toBeVisible();
  const yes = page.getByRole('button', { name: 'Ja', exact: true });
  const no = page.getByRole('button', { name: 'Nein', exact: true });
  // Yes, no, yes, no, yes, no without waiting for the next card.
  for (let i = 0; i < 6; i++) {
    if (isPhone(info)) await (i % 2 ? no : yes).click();
    else await page.keyboard.press(i % 2 ? 'ArrowLeft' : 'ArrowRight');
  }
  await expect(page.getByRole('status')).toHaveText('Abgestimmt');
  await expect
    .poll(
      async () =>
        ((await (await t.api.anna.get(`${t.base}/destination-finding`)).json()) as Finding)
          .myBallot,
    )
    .toEqual({ answers: Object.fromEntries(view.shortlist.map((d, i) => [d.id, i % 2 === 0])) });
});

test('F4.5, F4.20, F4.18, F4.6, F4.19, N8: ranking with veto, runoff, winner, next destination', async ({
  page,
}, info) => {
  const t = await team();
  let view = await started(t, 6);
  const ids = view.shortlist.map((d) => d.id);
  view = await vote(t, t.api.anna, view, yesTo(view, [0, 1, 2, 3, 4]));
  view = await vote(t, t.api.ben, view, yesTo(view, [0, 1, 2, 3]));
  view = await vote(t, t.api.organizer, view, yesTo(view, [0, 1, 2]));
  expect(view.rounds.at(-1)!.kind).toBe('final');

  await signIn(page, t.organizer.inviteUrl);
  await openDestination(page, info);
  const ranking = page.locator('.rank > li');
  await expect(ranking).toHaveCount(5);
  await expect(ranking.first()).toContainText('Budapest');
  const steady = () =>
    rects(page.locator('.round-head, .rank > li, .rank-foot .ui-btn, .ui-card__head'));
  const before = await steady();

  // Belgrad to the top: by dragging on the phone, with the arrows on the desktop.
  if (isPhone(info)) {
    await drag(page, ranking.nth(2).locator('.handle'), 0, -144);
  } else {
    await page.getByRole('button', { name: 'Belgrad nach oben' }).click();
    await page.getByRole('button', { name: 'Belgrad nach oben' }).click();
  }
  await expect(ranking.first()).toContainText('Belgrad');
  await expect(ranking.first()).toContainText('4 Punkte');
  await page.getByRole('button', { name: 'Veto gegen Bukarest' }).click();
  await expect(page.locator('.rank-foot .ui-note')).toHaveText('Veto gegen Bukarest');
  await page.getByRole('button', { name: 'Veto gegen Prag' }).click();
  await expect(page.getByRole('button', { name: 'Veto gegen Bukarest' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await page.getByRole('button', { name: 'Veto gegen Bukarest' }).click();
  // F4.24: browsing all destinations loses neither the ranking nor the veto.
  await page.getByRole('button', { name: 'Alle Ziele' }).click();
  await expect(page.locator('.browse-card')).toHaveCount(6);
  await expect(ranking.first()).toBeHidden();
  await page.getByRole('button', { name: 'Zurück', exact: true }).click();
  await expect(ranking.first()).toContainText('Belgrad');
  await expect(page.getByRole('button', { name: 'Veto gegen Bukarest' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Abstimmen' }).click();
  await expect(page.getByRole('status')).toHaveText('Abgestimmt');
  await expect(page.locator('.voted')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await steady(), 'after ranking and voting').toEqual(before);
  view = (await (await t.api.organizer.get(`${t.base}/destination-finding`)).json()) as Finding;
  expect(view.myBallot).toEqual({
    ranking: [ids[2], ids[0], ids[1], ids[3], ids[4]],
    veto: ids[4],
  });

  // Anna ranks Budapest first, Ben does not vote: the organizer ends the round (F4.20, F4.22).
  await vote(t, t.api.anna, view, {
    ranking: [ids[0], ids[2], ids[1], ids[3], ids[4]],
    veto: ids[4],
  });
  await page.reload();
  await page.getByRole('button', { name: 'Runde beenden' }).click();
  await expect(page.getByRole('dialog')).toContainText('Es fehlen noch 1 Stimme');
  await page.getByRole('dialog').getByRole('button', { name: 'Beenden' }).click();

  // F4.18: Budapest and Belgrad have 7 points each and no vetoes.
  await expect(page.locator('.round-head')).toContainText('Stichwahl');
  await expect(page.locator('.round-head')).toContainText(
    'Budapest und Belgrad liegen an der Spitze gleichauf.',
  );
  await page.getByRole('button', { name: 'Belgrad wählen' }).click();
  await page.getByRole('button', { name: 'Abstimmen' }).click();
  await expect(page.getByRole('status')).toHaveText('Abgestimmt');
  view = (await (await t.api.anna.get(`${t.base}/destination-finding`)).json()) as Finding;
  await vote(t, t.api.anna, view, { picks: [ids[0]] });
  await vote(t, t.api.ben, view, { picks: [ids[2]] });

  // F4.6: Belgrad wins and becomes the destination of the weekend.
  await page.reload();
  const winner = page.locator('.winner-card');
  await expect(winner).toContainText('Sieger');
  await expect(winner).toContainText('Belgrad');
  const result = page.locator('.ui-card').filter({ hasText: 'Ergebnis des Finales' });
  await expect(result.locator('tbody tr').first()).toContainText('Belgrad');
  await expect(result).toContainText('Einzelne Stimmen sind gelöscht, nur die Summen bleiben.');
  await expect(result.locator('tr').filter({ hasText: 'Bukarest' })).toContainText('ausgeschieden');

  // F4.19: Belgrad cannot be booked, Budapest moves up and everybody sees why.
  await page.getByRole('button', { name: 'Nicht buchbar, nächstes Ziel nehmen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Zu Budapest wechseln?' });
  await dialog.getByLabel('Grund').fill('Flüge ausgebucht');
  await dialog.getByRole('button', { name: 'Wechseln' }).click();
  await expect(winner).toContainText('Nachgerückt');
  await expect(winner).toContainText('Budapest');
  // F4.24: after the decision all destinations open as well.
  await page.getByRole('button', { name: 'Alle Ziele' }).click();
  await expect(page.locator('.browse-card')).toHaveCount(6);
  await expect(winner).toBeHidden();
  await page.getByRole('button', { name: 'Zurück', exact: true }).click();
  await expect(winner).toBeVisible();
  await expect(result.locator('tr').filter({ hasText: 'Belgrad' })).toContainText('nicht buchbar');
  const annaView = await (await t.api.anna.get(t.base)).json();
  expect(annaView.destination).toBe('Budapest');
  await page.goto('/');
  await expect(page.locator('#content')).toContainText('Reise vorbereiten');
});

/** Visible area of the phone between the title bar and the bottom navigation. */
const visibleBand = (page: Page) =>
  page.evaluate(() => ({
    top: document.querySelector('.ui-mobilebar')!.getBoundingClientRect().bottom,
    bottom: document.querySelector('.ui-bottomnav')!.getBoundingClientRect().top,
  }));

/** Top of every row of the ranking relative to the ranking, in the order of the page. */
const rowOffsets = (page: Page) =>
  page.evaluate(() => {
    const top = document.querySelector('.rank')!.getBoundingClientRect().top;
    return [...document.querySelectorAll('.rank > li')].map((li) =>
      Math.round(li.getBoundingClientRect().top - top),
    );
  });

test('F4.5, N8: final with eight destinations, every place reachable by dragging, ranking without shift', async ({
  page,
}, info) => {
  const t = await team();
  let view = await started(t, 8);
  for (const api of [t.api.anna, t.api.ben, t.api.organizer])
    view = await vote(t, api, view, yesTo(view, [0, 1, 2, 3, 4, 5, 6, 7]));
  expect(view.rounds.at(-1)!.kind).toBe('final');
  const ids = view.rounds.at(-1)!.entries.map((e) => e.destinationId);
  expect(ids).toHaveLength(8);

  await signIn(page, t.organizer.inviteUrl);
  await openDestination(page, info);
  const ranking = page.locator('.rank > li');
  await expect(ranking).toHaveCount(8);
  await expect(ranking.first()).toContainText('7 Punkte');
  await expect(ranking.last()).toContainText('0 Punkte');
  const steady = () => rects(page.locator('.round-head, .rank > li, .rank-foot .ui-btn'));
  let before = await steady();
  let expected = ids;

  if (isPhone(info)) {
    // Upright, narrow and across (N5): from where place 8 is visible, place 8 to place 1 by
    // dragging; at the edge the page scrolls along (64 px rows, 8 px gaps).
    for (const size of [
      { width: 360, height: 698 },
      { width: 320, height: 658 },
      { width: 740, height: 320 },
    ]) {
      await page.setViewportSize(size);
      await page.evaluate(() => window.scrollTo(0, 0));
      before = await steady();
      const last = await ranking.last().locator('b').innerText();
      const band = await visibleBand(page);
      const end = (await ranking.last().boundingBox())!;
      await page.evaluate(
        (y) => window.scrollTo(0, y),
        Math.max(0, end.y + end.height + 8 - band.bottom),
      );
      const row = (await ranking.last().boundingBox())!;
      expect(row.y, `place 8 below the title bar at ${size.width}`).toBeGreaterThanOrEqual(
        band.top,
      );
      expect(
        row.y + row.height,
        `place 8 above the navigation at ${size.width}`,
      ).toBeLessThanOrEqual(band.bottom);
      const handle = (await ranking.last().locator('.handle').boundingBox())!;
      const x = handle.x + handle.width / 2;
      await page.mouse.move(x, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(x, band.top + 8, { steps: 10 });
      // While dragging, every other row stands one place lower, the dragged one fully visible on place 1.
      await expect.poll(() => rowOffsets(page)).toEqual([72, 144, 216, 288, 360, 432, 504, 0]);
      await expect
        .poll(async () => (await ranking.last().boundingBox())!.y)
        .toBeGreaterThanOrEqual(band.top);
      await page.mouse.up();
      await expect(ranking.first()).toContainText(last);
      await expect(ranking.first()).toContainText('7 Punkte');
      await expect(ranking.last()).toContainText('0 Punkte');
      await page.evaluate(() => window.scrollTo(0, 0));
      expect(await steady(), `after moving place 8 to place 1 at ${size.width}`).toEqual(before);
      expected = [expected[7]!, ...expected.slice(0, 7)];
    }
  } else {
    // Place 8 to place 1 with the arrows on the desktop.
    const last = await ranking.last().locator('b').innerText();
    for (let i = 0; i < 7; i++)
      await page.getByRole('button', { name: `${last} nach oben` }).click();
    await expect(ranking.first()).toContainText(last);
    await expect(ranking.first()).toContainText('7 Punkte');
    await expect(ranking.last()).toContainText('0 Punkte');
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await steady(), 'after moving place 8 to place 1').toEqual(before);
    expected = [ids[7]!, ...ids.slice(0, 7)];
  }
  await page.getByRole('button', { name: 'Abstimmen' }).click();
  await expect(page.getByRole('status')).toHaveText('Abgestimmt');
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await steady(), 'after voting').toEqual(before);
  view = (await (await t.api.organizer.get(`${t.base}/destination-finding`)).json()) as Finding;
  expect((view.myBallot as { ranking: string[] }).ranking).toEqual(expected);
});

test('F4.6, B4, F4.19: on equal points fewer vetoes win, the note goes when it no longer holds', async ({
  page,
}, info) => {
  const t = await team();
  let view = await started(t, 6);
  const ids = view.shortlist.map((d) => d.id);
  view = await vote(t, t.api.anna, view, yesTo(view, [0, 1, 2, 3, 4]));
  view = await vote(t, t.api.ben, view, yesTo(view, [0, 1, 2, 3]));
  view = await vote(t, t.api.organizer, view, yesTo(view, [0, 1, 2]));
  expect(view.rounds.at(-1)!.kind).toBe('final');
  // Budapest and Prag both get 7 points, Prag one veto; Ben does not vote.
  view = await vote(t, t.api.organizer, view, {
    ranking: [ids[0], ids[1], ids[2], ids[3], ids[4]],
    veto: ids[1],
  });
  await vote(t, t.api.anna, view, {
    ranking: [ids[1], ids[0], ids[2], ids[3], ids[4]],
    veto: ids[4],
  });

  await signIn(page, t.organizer.inviteUrl);
  await openDestination(page, info);
  await page.getByRole('button', { name: 'Runde beenden' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Beenden' }).click();
  const winner = page.locator('.winner-card');
  await expect(winner).toContainText('Sieger');
  await expect(winner).toContainText('Budapest');
  const note = page.getByText('Gleich viele Punkte, weniger Vetos.');
  await expect(note).toBeVisible();

  // F4.19: Prag moves up; it has more vetoes than Budapest, so the note no longer holds.
  await page.getByRole('button', { name: 'Nicht buchbar, nächstes Ziel nehmen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Zu Prag wechseln?' });
  await dialog.getByLabel('Grund').fill('Hotel geschlossen');
  await dialog.getByRole('button', { name: 'Wechseln' }).click();
  await expect(winner).toContainText('Nachgerückt');
  await expect(winner).toContainText('Prag');
  await expect(note).toHaveCount(0);
});

test('F4.17: in the tiebreak everybody picks as many as are missing up to five', async ({
  page,
}, info) => {
  const t = await team();
  // Ten destinations: three are set, seven tie for fifth place, so more than eight would advance.
  let view = await started(t, 10);
  view = await vote(t, t.api.anna, view, yesTo(view, [0, 1, 2, 3, 4]));
  view = await vote(t, t.api.ben, view, yesTo(view, [0, 1, 2, 5, 6]));
  view = await vote(t, t.api.organizer, view, yesTo(view, [0, 1, 7, 8, 9]));
  expect(view.rounds.at(-1)!.kind).toBe('tiebreak');

  await signIn(page, t.organizer.inviteUrl);
  await openDestination(page, info);
  await expect(page.locator('.round-head')).toContainText(
    'Budapest, Prag und Belgrad stehen im Finale. 7 Ziele haben gleich viele Ja, mindestens 2 davon kommen weiter, bei Gleichstand alle, solange es im Finale höchstens acht sind.',
  );
  const save = page.getByRole('button', { name: 'Abstimmen' });
  await page.getByRole('button', { name: 'Sofia wählen' }).click();
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: 'Riga wählen' }).click();
  await expect(page.getByText('2 von 2 gewählt')).toBeVisible();
  await save.click();
  await expect(page.getByRole('status')).toHaveText('Abgestimmt');
  await expect(page.getByRole('button', { name: 'Änderung speichern' })).toBeVisible();
});

test('F4.7, F4.20, F4.22, F4.21: extend the deadline, end with two ballots without a yes, enter the destination', async ({
  page,
}, info) => {
  const t = await team();
  let view = await started(t, 3);
  await signIn(page, t.organizer.inviteUrl);
  await openDestination(page, info);
  await expect(page.locator('.deadline')).toContainText('20:00');

  const later = day(12);
  const [y, m, d] = later.split('-');
  await page.getByRole('button', { name: 'Frist verlängern' }).click();
  await page.getByRole('dialog').getByLabel('Neue Frist').fill(later);
  await page.getByRole('dialog').getByRole('button', { name: 'Verlängern' }).click();
  await expect(page.getByRole('status')).toHaveText('Frist verlängert');
  await expect(page.locator('.deadline')).toContainText(`${d}.${m}.${y} 20:00`);

  // F4.22: before two have voted, «Runde beenden» only says why not.
  await page.getByRole('button', { name: 'Runde beenden' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Beenden geht erst, wenn mindestens zwei abgestimmt haben.');
  await dialog.locator('.ui-dialog__foot').getByRole('button', { name: 'Schliessen' }).click();
  await expect(dialog).toBeHidden();

  view = await vote(t, t.api.anna, view, yesTo(view, []));
  await vote(t, t.api.ben, view, yesTo(view, []));
  await page.reload();
  await page.getByRole('button', { name: 'Runde beenden' }).click();
  await expect(dialog).toContainText('Es fehlen noch 1 Stimme');
  await dialog.getByRole('button', { name: 'Beenden' }).click();
  await expect(page.getByText('Kein Ziel hat ein Ja')).toBeVisible();
  await page.getByLabel('Ziel aus der Shortlist').selectOption({ label: 'Prag' });
  await page.getByRole('button', { name: 'Ziel übernehmen' }).click();
  await expect(page.locator('.winner-card')).toContainText('Eingetragen');
  await expect(page.locator('.winner-card')).toContainText('Prag');
});

test('F4.19, F4.21: a destination without a next placed is given up and the stand is as without a yes', async ({
  page,
}, info) => {
  const t = await team();
  let view = await started(t, 3);
  for (const who of [t.api.organizer, t.api.anna, t.api.ben]) {
    view = await vote(t, who, view, yesTo(view, [0]));
  }
  await signIn(page, t.organizer.inviteUrl);
  await openDestination(page, info);
  await expect(page.locator('.winner-card')).toContainText('Sieger der Vorrunde');

  await page.getByRole('button', { name: 'Nicht buchbar, Ziel aufheben' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Kein anderes Ziel kann nachrücken');
  await dialog.getByLabel('Grund').fill('Flüge ausgebucht');
  await dialog.getByRole('button', { name: 'Ziel aufheben' }).click();
  await expect(page.getByRole('status')).toHaveText('Ziel aufgehoben');
  await expect(page.getByText('Kein Ziel steht mehr fest')).toBeVisible();
  await expect(page.getByText('Flüge ausgebucht')).toBeVisible();
  expect((await (await t.api.anna.get(t.base)).json()).destination).toBeNull();

  await page.getByRole('button', { name: 'Neue Vorrunde starten' }).click();
  await expect(page.getByRole('status')).toHaveText('Vorrunde gestartet');
});

test('F10.4: without connection the destination finding takes no input', async ({
  page,
  context,
}, info) => {
  const t = await team();
  await started(t, 3);
  await signIn(page, t.organizer.inviteUrl);
  await openDestination(page, info);
  const yes = page.getByRole('button', { name: 'Ja', exact: true });
  const end = page.getByRole('button', { name: 'Runde beenden' });
  await expect(yes).toBeEnabled();
  await controlled(page);

  await connected(context, false);
  await expect(page.locator('.offline-bar')).toContainText('Keine Verbindung');
  await expect(yes).toBeDisabled();
  await expect(end).toBeDisabled();
  await page.keyboard.press('ArrowRight');

  await connected(context, true);
  await expect(page.locator('.offline-bar')).toBeHidden();
  await expect(yes).toBeEnabled();
  await expect(end).toBeEnabled();
  // The key during the missing connection rated nothing: still the first card.
  const view = (await (
    await t.api.organizer.get(`${t.base}/destination-finding`)
  ).json()) as Finding;
  expect(view.myBallot?.answers ?? {}).toEqual({});
});

test('F10.11: the destination finding opened without reception shows a hint instead of an empty view', async ({
  page,
  context,
}, info) => {
  const t = await team();
  await started(t, 3);
  await signIn(page, t.organizer.inviteUrl);
  await openDestination(page, info);
  const yes = page.getByRole('button', { name: 'Ja', exact: true });
  await expect(yes).toBeVisible();
  await controlled(page);

  await connected(context, false);
  await expect(page.locator('.offline-bar')).toContainText('Keine Verbindung');
  // Loaded before, the state stays on view (F10.4).
  await expect(yes).toBeVisible();
  await page.getByRole('tab', { name: /Termin/ }).click();
  await page.getByRole('tab', { name: 'Ziel' }).click();
  await expect(page.getByRole('heading', { name: 'Nur mit Empfang verfügbar' })).toBeVisible();
  await expect(
    page.getByText('Die Zielfindung wird nicht auf dem Gerät gespeichert.'),
  ).toBeVisible();
  await expect(yes).toBeHidden();

  await connected(context, true);
  await expect(yes).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nur mit Empfang verfügbar' })).toBeHidden();
});

// Playwright intercepts requests that pass a service worker in Chromium only (docs/04-impl.md).
test.describe('without service worker', () => {
  test.use({ serviceWorkers: 'block' });

  test('F10.11: a load that fails before the device notices shows the hint and loads once reception returns', async ({
    page,
    context,
  }, info) => {
    const t = await team();
    await started(t, 3);
    await signIn(page, t.organizer.inviteUrl);
    // The connection drops for the destination finding only: the device still counts as online.
    await context.route('**/destination-finding', (route) => route.abort('internetdisconnected'));
    await openDestination(page, info);
    const hint = page.getByRole('heading', { name: 'Nur mit Empfang verfügbar' });
    await expect(hint).toBeVisible();
    await expect(page.locator('.offline-bar')).toBeHidden();

    await context.unroute('**/destination-finding');
    await expect(page.getByRole('button', { name: 'Ja', exact: true })).toBeVisible({
      timeout: 10_000,
    });
    await expect(hint).toBeHidden();
  });
});

test('F2.4: a destination found outside is entered by the organizers', async ({ page }, info) => {
  const t = await team({ destinationMode: 'external' });
  await signIn(page, t.organizer.inviteUrl);
  await openDestination(page, info);
  await expect(page.locator('.ui-banner')).toContainText(
    'Die Zielfindung läuft für dieses Weekend ausserhalb der App.',
  );
  await page.getByLabel('Ziel', { exact: true }).fill('Porto');
  await page.getByRole('button', { name: 'Ziel übernehmen' }).click();
  await expect(page.getByRole('status')).toHaveText('Ziel übernommen');
  expect((await (await t.api.anna.get(t.base)).json()).destination).toBe('Porto');
});

test('F4.24, F4.25, F4.26, N8: everybody browses all destinations with filters, order and details', async ({
  page,
}, info) => {
  const t = await team();
  const all = reference().destinations as {
    city: string;
    flight: { airports: string[]; hours: number };
    costs: { totalMin: number };
  }[];
  expect(
    (
      await t.api.organizer.put(`${t.base}/shortlist/preview`, { data: { destinations: all } })
    ).ok(),
  ).toBe(true);
  expect(
    (await t.api.organizer.post(`${t.base}/shortlist/take`, { data: { start: false } })).ok(),
  ).toBe(true);
  await signIn(page, t.anna.inviteUrl);
  await openDestination(page, info);

  // F4.24: a participant sees the cards of all destinations, in order of cost.
  const cards = page.locator('.browse-card');
  const count = page.locator('.browse-count');
  await expect(cards).toHaveCount(35);
  await expect(count).toHaveText('35 von 35 Zielen');
  await expect(cards.first()).toContainText('Cluj-Napoca');
  await expect(cards.first()).toContainText('600 bis 790 CHF');
  await expect(cards.first()).toContainText('2 h, direkt');
  await expect(page.getByRole('button', { name: /Angaben und Bild ändern/ })).toHaveCount(0);

  // F4.25: search ignores case.
  const bar = page
    .locator('.ui-card')
    .first()
    .locator('input, select, .ui-chip, .browse-count, .ui-check, .ui-btn');
  const steady = () => rects(bar);
  const before = await steady();
  await page.getByLabel('Suche').fill('PRAG');
  await expect(count).toHaveText('1 von 35 Zielen');
  await expect(cards).toHaveCount(1);
  expect(await steady(), 'after the search').toEqual(before);
  await page.getByLabel('Suche').fill('');

  // B12: airport, cost limit and order.
  await page.getByRole('button', { name: 'BSL', exact: true }).click();
  await expect(page.getByRole('button', { name: 'BSL', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(await steady(), 'after the airport').toEqual(before);
  const bsl = all.filter((d) => d.flight.airports.includes('BSL'));
  await expect(count).toHaveText(`${bsl.length} von 35 Zielen`);
  await page.getByLabel('Kostenlimit').selectOption({ label: 'bis 700 CHF' });
  const cheap = bsl.filter((d) => d.costs.totalMin <= 700);
  await expect(count).toHaveText(`${cheap.length} von 35 Zielen`);
  await page.getByLabel('Reihenfolge').selectOption({ label: 'Flugzeit' });
  const quickest = [...cheap].sort(
    (a, b) => a.flight.hours - b.flight.hours || a.city.localeCompare(b.city),
  )[0]!;
  await expect(cards.first()).toContainText(quickest.city);
  await expect(cards).toHaveCount(cheap.length);

  // N8: no control of the filter bar moved so far; without a match an empty state.
  expect(await steady(), 'after limit and order').toEqual(before);
  await page.getByLabel('Suche').fill('zzzz');
  await expect(count).toHaveText('0 von 35 Zielen');
  await expect(page.getByRole('heading', { name: 'Kein Ziel passt' })).toBeVisible();
  await expect(cards).toHaveCount(0);
  expect(await steady(), 'without a match').toEqual(before);
  await page.getByLabel('Suche').fill('');
  await expect(cards).toHaveCount(cheap.length);

  // F4.26: details browse the filtered order, by button and arrow key; no wrap at the ends.
  await page.getByRole('button', { name: 'Zurücksetzen', exact: true }).click();
  await expect(count).toHaveText('35 von 35 Zielen');
  await page.getByLabel('Suche').fill('a');
  const shown = await cards.count();
  await cards.first().click();
  const dialog = page.getByRole('dialog');
  const previous = dialog.getByRole('button', { name: 'Voriges Ziel' });
  const next = dialog.getByRole('button', { name: 'Nächstes Ziel' });
  await expect(dialog.locator('.browse-position')).toHaveText(`1 von ${shown}`);
  await expect(previous).toBeDisabled();
  const steadyButtons = () => rects(dialog.locator('.ui-dialog__foot .ui-btn'));
  const buttons = await steadyButtons();
  const first = await dialog.locator('.ui-dialog__title').textContent();
  await next.click();
  await expect(dialog.locator('.browse-position')).toHaveText(`2 von ${shown}`);
  await expect(dialog.locator('.ui-dialog__title')).not.toHaveText(first!);
  expect(await steadyButtons()).toEqual(buttons);
  // N8: across the tens boundary («9 von» to «10 von») the buttons stay put.
  expect(shown).toBeGreaterThan(10);
  for (let i = 3; i <= 10; i++) await next.click();
  await expect(dialog.locator('.browse-position')).toHaveText(`10 von ${shown}`);
  expect(await steadyButtons()).toEqual(buttons);
  for (let i = 9; i >= 2; i--) await previous.click();
  await expect(dialog.locator('.browse-position')).toHaveText(`2 von ${shown}`);
  if (!isPhone(info)) {
    await page.keyboard.press('ArrowRight');
    await expect(dialog.locator('.browse-position')).toHaveText(`3 von ${shown}`);
    await page.keyboard.press('ArrowLeft');
    await expect(dialog.locator('.browse-position')).toHaveText(`2 von ${shown}`);
  }
  await previous.click();
  await expect(dialog.locator('.ui-dialog__title')).toHaveText(first!);
  await expect(previous).toBeDisabled();
  await dialog.locator('.ui-dialog__foot').getByRole('button', { name: 'Schliessen' }).click();

  // F4.25: the choice stays on the device.
  await page.reload();
  await openDestination(page, info);
  await expect(page.getByLabel('Suche')).toHaveValue('a');
  await expect(count).toHaveText(`${shown} von 35 Zielen`);
});

test('F4.24: during a round, "Alle Ziele" opens the cards and "Zurück" returns to the vote', async ({
  page,
}, info) => {
  const t = await team();
  await started(t, 6);
  await signIn(page, t.anna.inviteUrl);
  await openDestination(page, info);
  await expect(page.getByText('Ziel 1 von 6')).toBeVisible();
  await page.getByRole('button', { name: 'Alle Ziele' }).click();
  await expect(page.locator('.browse-card')).toHaveCount(6);
  await expect(page.locator('.browse-count')).toHaveText('6 von 6 Zielen');
  await page.getByRole('button', { name: 'Zurück', exact: true }).click();
  await expect(page.getByText('Ziel 1 von 6')).toBeVisible();
});
