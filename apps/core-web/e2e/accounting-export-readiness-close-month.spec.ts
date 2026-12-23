import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';
import type { MockReadinessOptions } from './utils/accounting-export-readiness-mocks';
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };
import enFinance from '../../../locales/en/finance.json' with { type: 'json' };
import deErrors from '../../../locales/de/errors.json' with { type: 'json' };

const texts = deFinance.accountingExportReadiness;
const URL_PATH = '/finance/accounting-export-readiness';
const CLOSE_NOVEMBER = 'November 2026 abschließen';
const LOCK_ROUTE = AutoCorePage.apiRouteMatcher('/api/finance/settings/lock-date');

/** Opens the page on `now` (default 15 December 2026); the lock-date PATCH answers with `status` and moves the mocked lock. */
async function openPage(
  page: Page,
  { status = 200, now = '2026-12-15T12:00:00.000Z', ...extra }: Partial<MockReadinessOptions> & { status?: number; now?: string } = {},
) {
  await page.clock.setFixedTime(new Date(now));
  const patches: Array<{ entity: string | null; body: unknown }> = [];
  const response: Record<string, unknown> = { periodClosed: false, lockDate: '2026-10-31T00:00:00.000Z' };
  const errors = await mockAccountingReadinessPage(page, undefined, { response, ...extra });
  await page.route(LOCK_ROUTE, (route) => {
    patches.push({
      entity: new URL(route.request().url()).searchParams.get('legal_entity_id'),
      body: route.request().postDataJSON(),
    });
    if (status === 200) Object.assign(response, { periodClosed: true, lockDate: '2026-11-30T00:00:00.000Z' });
    return route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(
        status === 200
          ? { legal_entity_id: 'le-1', lock_date: '2026-11-30' }
          : { code: 'FISCAL_LOCK_DATE_CANNOT_REWIND', message: 'x' },
      ),
    });
  });
  await page.goto(URL_PATH);
  await expect(page.getByRole('region', { name: /Zusammenfassung Bereitschaft|Readiness summary/ }).getByText(/31/).first()).toBeVisible();
  return { ...errors, patches };
}

const lockRegion = (page: Page) => page.getByRole('region', { name: texts.summaryRegion });

async function attach(page: Page, name: string) {
  await test.info().attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
}

for (const viewport of [
  { name: 'desktop', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]) {
  test(`AUT-2891: WHEN ACCOUNTING closes November THEN the period is locked (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const { patches, consoleErrors, failedResponses } = await openPage(page);
    const summary = lockRegion(page);
    const close = summary.getByRole('button', { name: CLOSE_NOVEMBER });
    await expect(summary.getByRole('link', { name: texts.lockSettingsLink })).toHaveCount(0);
    await expect
      .poll(async () => Math.round((await close.boundingBox())?.height ?? 0))
      .toBeGreaterThanOrEqual(viewport.name === '375' ? 44 : 32);
    await close.scrollIntoViewIfNeeded();
    await attach(page, `close-month-accounting-open-de-${viewport.name}`);

    await close.click();
    const dialog = page.getByRole('alertdialog', { name: CLOSE_NOVEMBER });
    await expect(dialog).toBeVisible();
    expect(patches).toEqual([]);
    await attach(page, `close-month-accounting-confirm-de-${viewport.name}`);

    await dialog.getByRole('button', { name: texts.closeMonth.confirmButton }).click();
    await expect(summary.getByText('Gesperrt bis 30. Nov. 2026')).toBeVisible();
    await expect(close).toHaveCount(0);
    expect(patches).toEqual([{ entity: 'le-1', body: { lock_date: '2026-11-30' } }]);
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
    await summary.scrollIntoViewIfNeeded();
    await attach(page, `close-month-accounting-locked-de-${viewport.name}`);
  });
}

test('AUT-2891: WHEN the server refuses the lock date THEN the reason shows and the month stays open', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { patches } = await openPage(page, { status: 422 });
  const close = lockRegion(page).getByRole('button', { name: CLOSE_NOVEMBER });
  await close.click();
  await page.getByRole('button', { name: texts.closeMonth.confirmButton }).click();

  const toast = page.locator('[data-sonner-toast][data-type="error"]');
  await expect(toast).toContainText(deErrors.codes.FISCAL_LOCK_DATE_CANNOT_REWIND);
  await expect(toast).toHaveAttribute('data-mounted', 'true');
  await expect(toast).toHaveCSS('opacity', '1');
  await expect(close).toBeEnabled();
  await expect(lockRegion(page).getByText(texts.lockNotLocked)).toBeVisible();
  expect(patches).toHaveLength(1);
  await attach(page, 'close-month-refused-de-desktop');
});

test('AUT-2891: WHEN an admin opens the card THEN button and settings link are both offered', async ({ page }) => {
  const { consoleErrors, failedResponses } = await openPage(page, { session: { role: 'ADMIN' } });
  const summary = lockRegion(page);
  await expect(summary.getByRole('button', { name: CLOSE_NOVEMBER })).toBeVisible();
  await expect(summary.getByRole('link', { name: texts.lockSettingsLink })).toHaveAttribute(
    'href',
    '/settings/finance?legalEntityId=le-1',
  );
  expect(failedResponses, 'failed API responses').toEqual([]);
  expect(consoleErrors, 'console errors').toEqual([]);
  await summary.scrollIntoViewIfNeeded();
  await attach(page, 'close-month-admin-de-desktop');
});

test('AUT-2891: WHEN ACCOUNTING reads "Was tun?" for a profile reason THEN owner or admin is named', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openPage(page, {
    summary: { reasons: [{ code: 'PURCHASE_PROFILE_UNSUPPORTED', documentCount: 1 }] },
  });
  await page.getByRole('button', { name: /^Was tun\? Hinweis zum Grund Profil ohne Eingangsrechnungen/ }).click();
  await expect(
    page.getByRole('dialog').getByText(`${texts.whatToDo.PURCHASE_PROFILE_UNSUPPORTED} ${texts.profileOwnerHint}`),
  ).toBeVisible();
  await attach(page, 'what-to-do-profile-owner-hint-de-375');
});

test('AUT-2891: WHEN the UI is English THEN the card offers "Close December 2026"', async ({ page }) => {
  // December is spelled differently in German, so a German month name cannot pass.
  await openPage(page, { now: '2027-01-15T12:00:00.000Z', session: { role: 'ACCOUNTING', locale: 'en' } });
  const close = page.getByRole('button', { name: 'Close December 2026' });
  await expect(close).toBeVisible();
  await close.click();
  const dialog = page.getByRole('alertdialog', { name: 'Close December 2026' });
  await expect(dialog.getByRole('button', { name: enFinance.accountingExportReadiness.closeMonth.confirmButton })).toBeVisible();
  await attach(page, 'close-month-confirm-en-desktop');
});

test('AUT-2891: WHEN ACCOUNTING searches Strg+K THEN close month opens the same confirm dialog', async ({ page }) => {
  const { patches } = await openPage(page);
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…').fill('abschließen');
  await page.getByRole('option', { name: CLOSE_NOVEMBER }).click();
  await expect(page.getByRole('alertdialog', { name: CLOSE_NOVEMBER })).toBeVisible();
  expect(patches).toEqual([]);
  await attach(page, 'close-month-command-palette-de-desktop');
});
