// Screenshots of the phone app for the README, built from invented data (docs/04-impl.md, Local development).
// Runs only with README_SHOTS set: README_SHOTS=1 npm run test:e2e -- readme.spec.ts --project chromium-phone
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, request, test, type APIRequestContext, type Page } from '@playwright/test';
import { frameEn } from '../web/src/i18n/frame.en.ts';
import { adminApi, BASE_URL, createWeekend, day, linkPath, ROOT } from './support.ts';

// The app follows the colour scheme of the browser until a person switches it.
test.use({ locale: 'en-US', deviceScaleFactor: 2, colorScheme: 'dark' });

const OUT = path.join(ROOT, 'docs/images');

type Who = { person: { id: string }; inviteUrl: string };
type Finding = { shortlist: { id: string; city: string }[]; rounds: { id: string }[] };

/** API in the name of a person, signed in with the invitation link. */
async function sessionOf(who: Who): Promise<APIRequestContext> {
  const own = await request.newContext({ baseURL: BASE_URL });
  const token = new URL(who.inviteUrl).hash.slice(1);
  expect((await own.post('/api/auth/invite/session', { data: { token } })).ok()).toBe(true);
  return own;
}

/** Shows a weekend of the person and a page of it; the app remembers the chosen weekend per tab. */
async function showWeekend(page: Page, id: string, url: string) {
  await page.goto('/');
  await page.evaluate((weekendId) => sessionStorage.setItem('hangover.weekend', weekendId), id);
  await page.goto(url);
}

// Invented shortlist: numbers of the reference, texts in English.
const CITIES: [string, string, string, string, string][] = [
  [
    'Budapest',
    'Hungary',
    'Party city with thermal baths',
    'Ruin bars in the old Jewish quarter, thermal baths against the hangover and hearty food.',
    'Goulash, langos and wines from Eger and Tokaj.',
  ],
  [
    'Porto',
    'Portugal',
    'Port wine and river views',
    'Steep alleys, wine cellars on the Douro and fresh fish at the harbour.',
    'Francesinha, grilled sardines and port wine tastings.',
  ],
  [
    'Split',
    'Croatia',
    'Old town by the sea',
    'A palace turned into a town, boat trips to the islands and long evenings on the waterfront.',
    'Seafood, black risotto and local craft beer.',
  ],
  [
    'Krakow',
    'Poland',
    'Cellar bars and vodka',
    'Medieval centre, lively student quarter and cheap, generous food.',
    'Pierogi, zapiekanka and flavoured vodka.',
  ],
  [
    'Valencia',
    'Spain',
    'Beach, paella and sun',
    'Wide beaches, a futuristic science district and tapas until late.',
    'Paella, horchata and cold beer in the old market.',
  ],
];

function shortlist() {
  const reference = JSON.parse(
    readFileSync(path.join(ROOT, 'shared/fixtures/shortlist-2027.json'), 'utf8'),
  ) as { destinations: Record<string, unknown>[] };
  return {
    destinations: CITIES.map(([city, country, character, summary, food], i) => ({
      ...reference.destinations[i]!,
      city,
      country,
      character,
      summary,
      foodAndDrink: food,
      nightlife: 'Bars and clubs around the old town stay open until the early morning.',
      dayTrips: [
        {
          destination: 'Boat trip',
          description: 'A relaxed half day on the water.',
          travel: 'About 1 hour',
        },
      ],
      weather: {
        minC: 14,
        maxC: 24,
        description: 'Mild and mostly dry, light jacket in the evening.',
      },
      events: '',
      notes: '',
    })),
  };
}

/** A landscape drawn in the browser: sky gradient, sun and layered hills or a skyline. */
async function landscape(page: Page, hue: number, skyline: boolean): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ([h, city]) => {
      const w = 1280;
      const height = 853;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = height;
      const c = canvas.getContext('2d')!;
      const sky = c.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, `hsl(${h as number} 55% 22%)`);
      sky.addColorStop(0.6, `hsl(${(h as number) + 30} 70% 55%)`);
      sky.addColorStop(1, `hsl(${(h as number) + 45} 80% 75%)`);
      c.fillStyle = sky;
      c.fillRect(0, 0, w, height);
      c.fillStyle = 'rgba(255, 244, 200, 0.92)';
      c.beginPath();
      c.arc(w * 0.72, height * 0.38, 70, 0, Math.PI * 2);
      c.fill();
      let seed = (h as number) * 7 + 3;
      const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let layer = 0; layer < 3; layer++) {
        c.fillStyle = `hsl(${h as number} ${30 + layer * 8}% ${28 - layer * 8}%)`;
        const top = height * (0.55 + layer * 0.12);
        if (city) {
          for (let x = 0; x < w; x += 20 + random() * 50) {
            const bw = 40 + random() * 80;
            c.fillRect(x, top - random() * 150 * (1 - layer * 0.25), bw, height);
          }
        } else {
          c.beginPath();
          c.moveTo(0, height);
          for (let x = 0; x <= w; x += 40) {
            c.lineTo(x, top - 60 * Math.sin(x / (160 + layer * 70) + layer * 2) - random() * 20);
          }
          c.lineTo(w, height);
          c.fill();
        }
      }
      const blob = await new Promise<Blob>((resolve) =>
        canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.8),
      );
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return btoa(text);
    },
    [hue, skyline] as const,
  );
  return Buffer.from(base64, 'base64');
}
const at = (offset: number, time: string) => `${day(offset)}T${time}:00.000Z`;

async function person(api: APIRequestContext, name: string) {
  const response = await api.post('/api/persons', { data: { name } });
  expect(response.status()).toBe(201);
  return (await response.json()) as { person: { id: string }; inviteUrl: string };
}

async function shot(page: Page, name: string) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(OUT, name) });
}

test('README screenshots', async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  const api = await adminApi();
  const [cosimo, rasko, renzo, sandor, mattis] = [
    await person(api, 'Cosimo'),
    await person(api, 'Rasko'),
    await person(api, 'Renzo'),
    await person(api, 'Sandor'),
    await person(api, 'Mattis'),
  ];
  const weekend = await createWeekend(api, {
    title: 'Weekend in Ljubljana',
    startsOn: day(20),
    endsOn: day(23),
    destination: 'Ljubljana',
    participants: [
      { personId: cosimo.person.id, role: 'organizer' },
      ...[rasko, renzo, sandor, mattis].map((p) => ({
        personId: p.person.id,
        role: 'participant' as const,
      })),
    ],
  });
  const base = `/api/weekends/${weekend.id}`;
  const answers: [typeof cosimo, string][] = [
    [cosimo, 'yes'],
    [rasko, 'yes'],
    [renzo, 'yes'],
    [sandor, 'yes'],
    [mattis, 'yes'],
  ];
  for (const [who, answer] of answers) {
    const r = await api.patch(`${base}/responses/${who.person.id}`, { data: { answer } });
    expect(r.status()).toBe(200);
  }

  const items = [
    {
      kind: 'flight',
      title: 'Flight to Ljubljana',
      startsAt: at(20, '07:10'),
      endsAt: at(20, '08:35'),
      timeZone: 'Etc/UTC',
      place: 'Zurich ZRH to Ljubljana LJU',
      flightNo: 'LX 1234',
    },
    {
      kind: 'hotel',
      title: 'Hotel Union',
      startsAt: at(20, '12:00'),
      endsAt: at(23, '09:00'),
      timeZone: 'Etc/UTC',
      place: 'Miklosiceva cesta 1',
    },
    {
      kind: 'excursion',
      title: 'Castle and old town',
      startsAt: at(20, '14:00'),
      timeZone: 'Etc/UTC',
      place: 'Ljubljana Castle',
    },
    {
      kind: 'excursion',
      title: 'Canyoning',
      startsAt: at(21, '09:00'),
      timeZone: 'Etc/UTC',
      place: 'Soca Valley',
    },
    {
      kind: 'excursion',
      title: 'Dinner at the river',
      startsAt: at(21, '19:30'),
      timeZone: 'Etc/UTC',
      place: 'Cankarjevo nabrezje',
    },
    {
      kind: 'flight',
      title: 'Flight home',
      startsAt: at(23, '16:40'),
      endsAt: at(23, '18:05'),
      timeZone: 'Etc/UTC',
      place: 'Ljubljana LJU to Zurich ZRH',
      flightNo: 'LX 1235',
    },
  ];
  const excursionIds: string[] = [];
  for (const data of items) {
    const r = await api.post(`${base}/program/items`, { data });
    expect(r.status()).toBe(201);
    const found = ((await r.json()) as { items: { id: string; title: string }[] }).items.find(
      (i) => i.title === data.title,
    )!;
    if (data.kind === 'excursion') excursionIds.push(found.id);
  }
  // Each person signs up for the excursions from a session of their own; Mattis skips the canyoning.
  for (const who of [cosimo, rasko, renzo, sandor, mattis]) {
    const own = await request.newContext({ baseURL: BASE_URL });
    const token = new URL(who.inviteUrl).hash.slice(1);
    expect((await own.post('/api/auth/invite/session', { data: { token } })).ok()).toBe(true);
    for (const [index, id] of excursionIds.entries()) {
      if (who === mattis && index === 1) continue;
      const r = await own.put(`${base}/program/items/${id}/attendance`, {
        data: { attending: true },
      });
      expect(r.status()).toBe(200);
    }
    await own.dispose();
  }

  const everyone = [cosimo, rasko, renzo, sandor, mattis].map((p) => ({ personId: p.person.id }));
  const expenses: [string, number, typeof cosimo, string, number][] = [
    ['Flights', 745, cosimo, 'Transport', -12],
    ['Hotel Union', 1280, rasko, 'Lodging', -9],
    ['Canyoning', 475, renzo, 'Entertainment', -6],
    ['Dinner', 214.5, sandor, 'Restaurants', -3],
    ['Taxi', 38, mattis, 'Transport', -1],
  ];
  for (const [title, amount, payer, category, offset] of expenses) {
    const r = await api.put(`${base}/expenses/items/${crypto.randomUUID()}`, {
      data: {
        title,
        date: day(offset),
        amount: Math.round(amount * 100),
        currency: 'CHF',
        category,
        payers: [{ personId: payer.person.id }],
        shares: everyone,
      },
    });
    expect(r.status(), await r.text()).toBe(200);
  }

  const cast = [cosimo, rasko, renzo, sandor, mattis];
  const participants = cast.map((p, i) => ({
    personId: p.person.id,
    role: i === 0 ? ('organizer' as const) : ('participant' as const),
  }));

  // A second weekend whose date is still open: three proposals, answers of four of five.
  const open = await createWeekend(api, {
    title: 'Summer weekend',
    participants,
    settings: {
      datesMode: 'app',
      responsesMode: 'app',
      destinationMode: 'app',
      pollConfirms: true,
    },
  });
  const openBase = `/api/weekends/${open.id}`;
  const proposals = [
    ['07', '10', '07', '12'],
    ['07', '17', '07', '19'],
    ['08', '14', '08', '16'],
  ];
  const optionIds: string[] = [];
  for (const [m1, d1, m2, d2] of proposals) {
    const r = await api.post(`${openBase}/dates/options`, {
      data: { startsOn: `2028-${m1}-${d1}`, endsOn: `2028-${m2}-${d2}` },
    });
    expect(r.status()).toBe(201);
    const options = ((await r.json()) as { options: { id: string }[] }).options;
    optionIds.push(options.at(-1)!.id);
  }
  const poll: Record<string, string[]> = {
    Cosimo: ['yes', 'ifneeded', 'yes'],
    Renzo: ['yes', 'no', 'ifneeded'],
    Sandor: ['no', 'yes', 'yes'],
    Mattis: ['ifneeded', 'yes', 'no'],
  };
  for (const [name, list] of Object.entries(poll)) {
    const own = await sessionOf(
      cast.find((p, i) => ['Cosimo', 'Rasko', 'Renzo', 'Sandor', 'Mattis'][i] === name)!,
    );
    for (const [i, answer] of list.entries()) {
      const r = await own.put(`${openBase}/dates/options/${optionIds[i]}/answer`, {
        data: { answer },
      });
      expect(r.status()).toBe(200);
    }
    await own.dispose();
  }

  // A third weekend in the preliminary round of the destination finding, with own pictures.
  const finding = await createWeekend(api, {
    title: 'Autumn weekend',
    startsOn: day(120),
    endsOn: day(123),
    participants,
    settings: {
      datesMode: 'app',
      responsesMode: 'app',
      destinationMode: 'app',
      pollConfirms: false,
    },
  });
  const findingBase = `/api/weekends/${finding.id}`;
  for (const p of cast) {
    expect(
      (
        await api.patch(`${findingBase}/responses/${p.person.id}`, { data: { answer: 'yes' } })
      ).status(),
    ).toBe(200);
  }
  const organizer = await sessionOf(cosimo);
  expect(
    (await organizer.put(`${findingBase}/shortlist/preview`, { data: shortlist() })).ok(),
  ).toBe(true);
  const taken = await organizer.post(`${findingBase}/shortlist/take`, { data: { start: true } });
  expect(taken.ok()).toBe(true);
  const view = (await taken.json()) as Finding;
  for (const [i, d] of view.shortlist.entries()) {
    const bytes = await landscape(page, [28, 350, 195, 265, 45][i]!, i === 0 || i === 3);
    const r = await organizer.post(`${findingBase}/destinations/${d.id}/images`, {
      data: bytes,
      headers: { 'content-type': 'image/jpeg' },
    });
    expect(r.ok(), await r.text()).toBe(true);
  }
  // Three of the others have voted; Rasko still has to.
  const ids = view.shortlist.map((d) => d.id);
  const ballots: [Who, number[]][] = [
    [cosimo, [0, 1, 4]],
    [renzo, [1, 2, 4]],
    [mattis, [0, 2, 3]],
  ];
  for (const [who, yes] of ballots) {
    const own = await sessionOf(who);
    const r = await own.put(`${findingBase}/rounds/${view.rounds.at(-1)!.id}/ballot`, {
      data: { answers: Object.fromEntries(ids.map((id, i) => [id, yes.includes(i)])) },
    });
    expect(r.ok(), await r.text()).toBe(true);
    await own.dispose();
  }

  await page.goto(linkPath(rasko.inviteUrl));
  await page.getByRole('button', { name: frameEn.door.signIn, exact: true }).click();
  await expect(page.locator('.ui-app')).toBeVisible();
  await expect(page.locator('#content')).toContainText(frameEn.daysToGo(20));
  await shot(page, 'overview.png');

  await page.goto('/program');
  await expect(page.locator('#content')).toContainText('Canyoning');
  await shot(page, 'program.png');

  await page.goto('/expenses');
  await page.getByRole('tab', { name: 'Expenses' }).click();
  await expect(page.locator('#content')).toContainText('Taxi');
  await shot(page, 'expenses-list.png');
  await page.getByRole('tab', { name: 'Balances' }).click();
  await expect(page.locator('#content')).toContainText('Rasko');
  await shot(page, 'expenses-balances.png');

  await showWeekend(page, open.id, '/planning');
  await expect(page.locator('#content .poll')).toBeVisible();
  await shot(page, 'dates.png');

  await showWeekend(page, finding.id, '/planning');
  await page.getByRole('tab', { name: 'Destination' }).click();
  // Card and buttons lie between the bars without scrolling (F4.27).
  await expect(page.locator('.destination-card--top')).toBeVisible();
  await shot(page, 'vote.png');
  await page.getByRole('button', { name: 'All destinations' }).click();
  // The first card of the list right below the title bar, not a fixed offset, so the picture does not depend on the height of the filters.
  await expect(page.locator('.browse-card').first()).toBeVisible();
  await page.evaluate(() => {
    const bar = document.querySelector('.ui-mobilebar')!.getBoundingClientRect().bottom;
    const card = document.querySelector('.browse-card')!.getBoundingClientRect().top;
    window.scrollTo(0, window.scrollY + card - bar - 12);
  });
  await shot(page, 'destinations.png');
});
