import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  expect,
  request,
  type APIRequestContext,
  type BrowserContext,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';

/** Port of the test server; `E2E_PORT` moves it when several worktrees test at once. */
export const PORT = Number(process.env.E2E_PORT || 3199);
export const BASE_URL = `http://127.0.0.1:${PORT}`;
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const STATE_FILE = path.join(ROOT, 'e2e/test-results/.state.json');

export const adminSession = () =>
  (JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { adminSession: string }).adminSession;

/** API as the administrator, to prepare persons and weekends. */
export async function adminApi(): Promise<APIRequestContext> {
  return request.newContext({
    baseURL: BASE_URL,
    extraHTTPHeaders: { cookie: `hangover_session=${adminSession()}` },
  });
}

/** Signs a browser context in as the administrator. */
export async function asAdmin(context: BrowserContext): Promise<void> {
  await context.addCookies([{ name: 'hangover_session', value: adminSession(), url: BASE_URL }]);
}

/** Unique name, since all tests share one database. */
export function unique(prefix: string): string {
  return `${prefix} ${Math.random().toString(36).slice(2, 7)}`;
}

export type Created = { person: { id: string; name: string }; inviteUrl: string };

export async function createPerson(api: APIRequestContext, prefix = 'Person'): Promise<Created> {
  const response = await api.post('/api/persons', { data: { name: unique(prefix) } });
  expect(response.status()).toBe(201);
  return (await response.json()) as Created;
}

export type WeekendInput = {
  title?: string;
  startsOn?: string | null;
  endsOn?: string | null;
  destination?: string | null;
  participants: { personId: string; role: 'participant' | 'organizer' }[];
  settings?: {
    datesMode: string;
    responsesMode: string;
    destinationMode: string;
    pollConfirms: boolean;
  };
};

type Settings = NonNullable<WeekendInput['settings']>;

/** Settings of a new weekend unless a test sets others: all in the app, the poll confirms nothing. */
const SETTINGS: Settings = {
  datesMode: 'app',
  responsesMode: 'app',
  destinationMode: 'app',
  pollConfirms: false,
};

export async function createWeekend(api: APIRequestContext, input: WeekendInput) {
  const response = await api.post('/api/weekends', {
    data: {
      settings: SETTINGS,
      ...input,
      title: input.title ?? unique('Weekend'),
    },
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as { id: string; title: string };
}

export type TeamOptions = {
  /** With `false` only Orga and Anna take part. */
  ben?: boolean;
  startsOn?: string | null;
  endsOn?: string | null;
  destination?: string;
  /** Settings that differ from those of `createWeekend`. */
  settings?: Partial<Settings>;
  /** Every member answers yes. */
  confirmed?: boolean;
};

export type Team = {
  organizer: Created;
  anna: Created;
  ben: Created;
  weekend: Awaited<ReturnType<typeof createWeekend>>;
  /** Path of the weekend in the API. */
  base: string;
};

/** Orga organizes a new weekend, Anna and Ben take part; dates, settings and responses after `o`. */
export async function createTeam(
  api: APIRequestContext,
  o: TeamOptions & { ben: false },
): Promise<Omit<Team, 'ben'>>;
export async function createTeam(api: APIRequestContext, o?: TeamOptions): Promise<Team>;
export async function createTeam(
  api: APIRequestContext,
  o: TeamOptions = {},
): Promise<Omit<Team, 'ben'> & { ben?: Created }> {
  const organizer = await createPerson(api, 'Orga');
  const anna = await createPerson(api, 'Anna');
  const ben = o.ben === false ? undefined : await createPerson(api, 'Ben');
  const others = ben ? [anna, ben] : [anna];
  const weekend = await createWeekend(api, {
    startsOn: o.startsOn,
    endsOn: o.endsOn,
    destination: o.destination,
    participants: [
      { personId: organizer.person.id, role: 'organizer' },
      ...others.map((who) => ({ personId: who.person.id, role: 'participant' as const })),
    ],
    settings: { ...SETTINGS, ...o.settings },
  });
  const base = `/api/weekends/${weekend.id}`;
  if (o.confirmed) {
    for (const who of [organizer, ...others]) {
      const response = await api.patch(`${base}/responses/${who.person.id}`, {
        data: { answer: 'yes' },
      });
      expect(response.status()).toBe(200);
    }
  }
  return { organizer, anna, ...(ben ? { ben } : {}), weekend, base };
}

/** Day relative to today, YYYY-MM-DD. */
export function day(offset: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const isPhone = (info: TestInfo) => info.project.name.endsWith('-phone');

/** Options of the project for further contexts, which do not inherit them. */
export function contextOptions(info: TestInfo) {
  const { viewport, isMobile, hasTouch, deviceScaleFactor } = info.project.use;
  return {
    baseURL: BASE_URL,
    viewport,
    isMobile,
    hasTouch,
    deviceScaleFactor,
    locale: 'de-CH',
    timezoneId: 'Europe/Zurich',
  };
}

/** Path of an invitation link on the test server; the secret is the fragment (docs/03-arch.md, Sign-in). */
export function linkPath(inviteUrl: string): string {
  const url = new URL(inviteUrl);
  return url.pathname + url.hash;
}

/** Opens the page of an invitation link and signs in with «Anmelden» (F1.1). */
export async function signIn(page: Page, inviteUrl: string): Promise<void> {
  await page.goto(linkPath(inviteUrl));
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.locator('.ui-app')).toBeVisible();
}

/** Page paths of the pages named by their German titles. */
const PATHS: Record<string, string> = {
  Planung: 'planning',
  Programm: 'program',
  Dokumente: 'documents',
  Ausgaben: 'expenses',
  Fotos: 'photos',
  Verwaltung: 'admin',
  Mehr: 'more',
  Geräte: 'devices',
};

const BOTTOM = ['Übersicht', 'Planung', 'Programm', 'Ausgaben', 'Mehr'];

/** Navigates like a person: side bar on the desktop, bottom navigation and «Mehr» on the phone. */
export async function open(page: Page, info: TestInfo, title: string): Promise<void> {
  if (!isPhone(info)) {
    await page.locator('.ui-side').getByRole('link', { name: title, exact: true }).click();
  } else if (BOTTOM.includes(title)) {
    await page.locator('.ui-bottomnav').getByRole('link', { name: title, exact: true }).click();
  } else {
    await page.locator('.ui-bottomnav').getByRole('link', { name: 'Mehr', exact: true }).click();
    await page.locator('#content').getByRole('button', { name: title, exact: true }).click();
  }
  await expect(page).toHaveURL(
    title === 'Übersicht' ? /\/$/ : new RegExp(`/${PATHS[title] ?? title.toLowerCase()}$`),
  );
}

/** Name of the chosen weekend in the frame: side bar or title bar (F2.9). */
export function chosenWeekend(page: Page, info: TestInfo) {
  return isPhone(info) ? page.locator('.weekend-title > span') : page.locator('.weekend-picker b');
}

/** Opens a dialog of the frame that lives in the side bar on the desktop and under «Mehr» on the phone. */
export async function frameAction(
  page: Page,
  info: TestInfo,
  desktopLabel: string,
  phoneText: string,
) {
  if (isPhone(info)) {
    await open(page, info, 'Mehr');
    await page.locator('#content').getByRole('button', { name: phoneText }).click();
  } else {
    await page.locator('.ui-side').getByRole('button', { name: desktopLabel }).click();
  }
}

/** Waits until the service worker controls the page; false where the browser has none. */
export async function controlled(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return false;
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return true;
    return Promise.race([
      new Promise<boolean>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(true)),
      ),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 10_000)),
    ]);
  });
}

/**
 * Cuts or restores the connection. The route also stops requests that a restarted service worker
 * sends before the offline mode of Playwright reaches it (Chromium).
 */
export async function connected(context: BrowserContext, on: boolean): Promise<void> {
  if (on) {
    await context.unroute('**/api/**');
    await context.setOffline(false);
  } else {
    await context.setOffline(true);
    await context.route('**/api/**', (route) => route.abort('internetdisconnected'));
  }
}

export type Rect = [x: number, y: number, width: number, height: number];

/** Position and size of every element, rounded to pixels. */
export async function rects(locator: Locator): Promise<Rect[]> {
  return (await locator.evaluateAll((elements) =>
    elements.map((e) => {
      const r = e.getBoundingClientRect();
      return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
    }),
  )) as Rect[];
}

/** SHA-256 of a file in hex, as the server reports it for photos. */
export const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** The black square of a boarding pass is drawn on the first page of the viewer. */
export async function expectPdfDrawn(page: Page) {
  const canvas = page.locator('.full-size .pdf-page canvas').first();
  await expect
    .poll(
      () =>
        canvas.evaluate((c: HTMLCanvasElement) => {
          const ctx = c.getContext('2d');
          if (!ctx || c.width === 0) return 255;
          const x = Math.floor((250 / 612) * c.width);
          const y = Math.floor(((792 - 550) / 792) * c.height);
          return ctx.getImageData(x, y, 1, 1).data[0]!;
        }),
      { timeout: 20_000 },
    )
    .toBeLessThan(40);
}
