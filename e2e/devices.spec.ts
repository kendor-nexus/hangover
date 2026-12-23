import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import {
  adminApi,
  connected,
  contextOptions,
  createPerson,
  isPhone,
  open,
  signIn,
} from './support.ts';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const WINDOWS_SIGN_OUT = /^Windows · Chrome, angemeldet seit \d\d\.\d\d\.\d{4}, abmelden$/;

/** A device of its own with a fixed user agent, so its name is known (F1.6). */
async function device(browser: Browser, info: TestInfo, userAgent: string, width?: number) {
  const options = contextOptions(info);
  const context = await browser.newContext({
    ...options,
    userAgent,
    ...(width ? { viewport: { width, height: 658 } } : {}),
  });
  return context.newPage();
}

/** «Angemeldete Geräte»: under «Mehr» on the phone, in the side bar on the desktop. */
async function openDevices(page: Page, info: TestInfo) {
  if (isPhone(info)) {
    await open(page, info, 'Mehr');
    await page.locator('#content').getByRole('button', { name: 'Angemeldete Geräte' }).click();
  } else {
    await page.locator('.ui-side').getByRole('link', { name: 'Geräte', exact: true }).click();
  }
  await expect(page).toHaveURL(/\/devices$/);
  return page.getByRole('list', { name: 'Angemeldete Geräte' });
}

test('F1.6: each of two devices lists both, and one signs the other out', async ({
  browser,
}, info) => {
  const api = await adminApi();
  const { inviteUrl } = await createPerson(api, 'Pöl');
  const phone = await device(browser, info, IPHONE);
  const laptop = await device(browser, info, WINDOWS);
  await signIn(phone, inviteUrl);
  await signIn(laptop, inviteUrl);

  const onLaptop = await openDevices(laptop, info);
  await expect(onLaptop.locator('li')).toHaveCount(2);
  await expect(onLaptop.locator('li').first()).toContainText('Windows · Chrome');
  await expect(onLaptop.locator('li').first()).toContainText('dieses Gerät');
  await expect(onLaptop.locator('li', { hasText: 'iPhone · Safari' })).toContainText(
    'zuletzt benutzt: heute',
  );

  const onPhone = await openDevices(phone, info);
  await expect(onPhone.locator('li')).toHaveCount(2);
  const own = onPhone.locator('li', { hasText: 'iPhone · Safari' });
  await expect(own).toContainText('dieses Gerät');
  await expect(own.getByRole('button')).toHaveCount(0);
  const other = onPhone.locator('li', { hasText: 'Windows · Chrome' });
  await expect(other).not.toContainText('dieses Gerät');

  // Cancelling keeps the device, confirming signs it out.
  await other.getByRole('button', { name: WINDOWS_SIGN_OUT }).click();
  const dialog = phone.getByRole('dialog');
  await expect(dialog).toContainText('«Windows · Chrome», angemeldet seit');
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(onPhone.locator('li')).toHaveCount(2);
  await other.getByRole('button', { name: WINDOWS_SIGN_OUT }).click();
  await dialog.getByRole('button', { name: 'Abmelden' }).click();
  await expect(phone.getByText('Gerät abgemeldet')).toBeVisible();
  await expect(onPhone.locator('li')).toHaveCount(1);

  await laptop.reload();
  await expect(laptop.getByText('Zugang nur mit persönlicher Einladung')).toBeVisible();
  await phone.reload();
  await expect(phone.locator('.ui-app')).toBeVisible();
  await expect(onPhone.locator('li')).toHaveCount(1);
  await phone.context().close();
  await laptop.context().close();
});

test('F1.6: the list fits 320 px and signs out only with reception', async ({ browser }, info) => {
  test.skip(!isPhone(info), 'phone format');
  const api = await adminApi();
  const { inviteUrl } = await createPerson(api, 'Sandor');
  const phone = await device(browser, info, IPHONE, 320);
  const laptop = await device(browser, info, WINDOWS);
  await signIn(phone, inviteUrl);
  await signIn(laptop, inviteUrl);

  const list = await openDevices(phone, info);
  const button = list.getByRole('button', { name: WINDOWS_SIGN_OUT });
  await expect(button).toBeInViewport();
  await expect(list.locator('li', { hasText: 'iPhone · Safari' })).toContainText('dieses Gerät');
  const width = await phone.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(320);

  await connected(phone.context(), false);
  await expect(phone.locator('.offline-bar')).toBeVisible();
  await expect(button).toBeDisabled();
  await connected(phone.context(), true);
  await expect(button).toBeEnabled();
  await phone.context().close();
  await laptop.context().close();
});

test('F1.6: the side bar keeps its buttons inside with a long name', async ({ browser }, info) => {
  test.skip(isPhone(info), 'side bar on the desktop');
  const api = await adminApi();
  const { inviteUrl } = await createPerson(api, 'Mattis');
  const laptop = await device(browser, info, WINDOWS);
  await signIn(laptop, inviteUrl);
  await openDevices(laptop, info);
  await expect(
    laptop.locator('.ui-side').getByRole('link', { name: 'Geräte', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  const side = (await laptop.locator('.ui-side').boundingBox())!;
  const last = (await laptop.locator('.ui-side__row button').last().boundingBox())!;
  expect(last.x + last.width).toBeLessThanOrEqual(side.x + side.width);
  await laptop.context().close();
});
