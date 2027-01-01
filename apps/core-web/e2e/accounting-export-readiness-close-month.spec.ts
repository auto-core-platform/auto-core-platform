import { test, expect, type Page } from '@playwright/test';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';
import type { MockReadinessOptions } from './utils/accounting-export-readiness-mocks';
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };
import enFinance from '../../../locales/en/finance.json' with { type: 'json' };
import deErrors from '../../../locales/de/errors.json' with { type: 'json' };

const texts = deFinance.accountingExportReadiness;
const steps = texts.monthEnd;
const URL_PATH = '/finance/accounting-export-readiness';
const SETTINGS_ROUTES = /\/api\/finance\/settings\/(lock-date|closing-date)(\?.*)?$/;
const title = (step: string, month = 'November 2026') => `${month}: ${step}`;

/** Opens the page on `now` (default 15 December 2026); both PATCH routes answer with `status` and move the mocked dates. */
async function openPage(
  page: Page,
  { status = 200, now = '2026-12-15T12:00:00.000Z', ...extra }: Partial<MockReadinessOptions> & { status?: number; now?: string } = {},
) {
  await page.clock.setFixedTime(new Date(now));
  const patches: Array<{ path: string; entity: string | null; body: unknown }> = [];
  const response: Record<string, unknown> = { periodClosed: false, lockDate: '2026-10-31T00:00:00.000Z', closingDate: null };
  const errors = await mockAccountingReadinessPage(page, undefined, { response, ...extra });
  await page.route(SETTINGS_ROUTES, (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.split('/').at(-1)!;
    const body = route.request().postDataJSON() as { closing_date?: string | null; lock_date?: string };
    patches.push({ path, entity: url.searchParams.get('legal_entity_id'), body });
    if (status !== 200) {
      return route.fulfill({ status, json: { code: 'FISCAL_LOCK_DATE_CANNOT_REWIND', message: 'x' } });
    }
    Object.assign(
      response,
      path === 'lock-date'
        ? { periodClosed: true, lockDate: `${body.lock_date}T00:00:00.000Z`, closingDate: null }
        : { closingDate: body.closing_date },
      { periodChangedAt: '2026-12-15T12:00:00.000Z', periodChangedByName: 'Anna Berger' },
    );
    return route.fulfill({ json: { legal_entity_id: 'le-1', ...body } });
  });
  await page.goto(URL_PATH);
  await expect(page.getByRole('region', { name: /Zusammenfassung Bereitschaft|Readiness summary/ }).getByText(/31/).first()).toBeVisible();
  return { ...errors, patches };
}

const lockRegion = (page: Page) => page.getByRole('region', { name: texts.summaryRegion });

async function attach(page: Page, name: string) {
  await test.info().attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
}

async function openStep(page: Page, step: string) {
  await lockRegion(page).getByRole('button', { name: step, exact: true }).click();
  await expect(page.getByRole('alertdialog', { name: title(step) })).toBeVisible();
}

async function confirmStep(page: Page, step: string) {
  const dialog = page.getByRole('alertdialog', { name: title(step) });
  await dialog.getByRole('button', { name: step, exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

// 390 px is the other usual phone width: the three buttons must not run out of the half-width card there either.
for (const viewport of [
  { name: 'desktop', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
  { name: '390', width: 390, height: 844 },
]) {
  test(`AUT-4901: WHEN ACCOUNTING begins the closing and locks THEN both work on this page (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const { patches, consoleErrors, failedResponses } = await openPage(page);
    const summary = lockRegion(page);
    await expect(summary.getByText(steps.state.open, { exact: true })).toBeVisible();
    await expect(summary.getByRole('link', { name: texts.lockSettingsLink })).toHaveCount(0);
    await openStep(page, steps.begin.action);
    await attach(page, `month-end-begin-confirm-de-${viewport.name}`);
    await confirmStep(page, steps.begin.action);

    await expect(summary.getByText('Im Abschluss bis 30. Nov. 2026')).toBeVisible();
    await expect(summary.getByTestId('period-last-change')).toContainText('Anna Berger');
    for (const name of [steps.lock.action, steps.reopen.action]) {
      const button = summary.getByRole('button', { name, exact: true });
      await expect
        .poll(async () => Math.round((await button.boundingBox())?.height ?? 0))
        .toBeGreaterThanOrEqual(viewport.name === 'desktop' ? 32 : 44);
      // The label stays inside its button, and the button inside the page.
      expect(await button.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await summary.getByRole('button', { name: steps.reopen.action, exact: true }).scrollIntoViewIfNeeded();
    await attach(page, `month-end-in-closing-de-${viewport.name}`);

    await openStep(page, steps.lock.action);
    await confirmStep(page, steps.lock.action);
    await expect(summary.getByText('Gesperrt bis 30. Nov. 2026')).toBeVisible();
    await expect(summary.getByRole('button', { name: steps.lock.action, exact: true })).toHaveCount(0);
    expect(patches).toEqual([
      { path: 'closing-date', entity: 'le-1', body: { closing_date: '2026-11-30' } },
      { path: 'lock-date', entity: 'le-1', body: { lock_date: '2026-11-30' } },
    ]);
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
    await summary.scrollIntoViewIfNeeded();
    await attach(page, `month-end-locked-de-${viewport.name}`);
  });
}

test('AUT-2891: WHEN the server refuses the lock date THEN the reason shows and the month stays open', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { patches } = await openPage(page, { status: 422 });
  await openStep(page, steps.lock.action);
  await confirmStep(page, steps.lock.action);

  const toast = page.locator('[data-sonner-toast][data-type="error"]');
  await expect(toast).toContainText(deErrors.codes.FISCAL_LOCK_DATE_CANNOT_REWIND);
  await expect(toast).toHaveAttribute('data-mounted', 'true');
  await expect(toast).toHaveCSS('opacity', '1');
  await expect(lockRegion(page).getByRole('button', { name: steps.lock.action, exact: true })).toBeEnabled();
  await expect(lockRegion(page).getByText(steps.state.open, { exact: true })).toBeVisible();
  expect(patches).toHaveLength(1);
  await attach(page, 'close-month-refused-de-desktop');
});

test('AUT-2891: WHEN an admin opens the card THEN button and settings link are both offered', async ({ page }) => {
  const { consoleErrors, failedResponses } = await openPage(page, { session: { role: 'ADMIN' } });
  const summary = lockRegion(page);
  await expect(summary.getByRole('button', { name: steps.lock.action, exact: true })).toBeVisible();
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

test('AUT-4901: WHEN the closing is taken back in dark mode and English THEN the dialog asks for a reason', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => window.localStorage.setItem('acp-theme', 'dark'));
  await page.setViewportSize({ width: 375, height: 812 });
  const en = enFinance.accountingExportReadiness.monthEnd;
  // December is spelled differently in German, so a German month name cannot pass.
  await openPage(page, {
    now: '2027-01-15T12:00:00.000Z',
    session: { role: 'ACCOUNTING', locale: 'en' },
    response: { periodClosed: false, lockDate: '2026-10-31T00:00:00.000Z', closingDate: '2026-12-31' },
  });
  await page.getByRole('button', { name: en.reopen.action, exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: en.reopen.action });
  await expect(dialog).toContainText('November 2026 – December 2026');
  await expect(dialog.getByRole('button', { name: en.reopen.confirmButton })).toBeDisabled();
  await expect(dialog.getByTestId('disabled-reason')).toHaveText(en.reopen.reasonMissing);
  const reasonTop = async () => (await dialog.getByTestId('disabled-reason').boundingBox())?.y ?? 0;
  const cancelTop = async () => (await dialog.getByRole('button', { name: enFinance.actions.cancel }).boundingBox())?.y ?? 0;
  // The reason belongs to the primary button: above "Cancel", not below it.
  await expect.poll(async () => (await cancelTop()) - (await reasonTop())).toBeGreaterThan(0);
  await attach(page, 'month-end-reopen-dark-en-375');
});

test('AUT-2891: WHEN ACCOUNTING searches Strg+K THEN locking the month opens the same confirm dialog', async ({ page }) => {
  const { patches } = await openPage(page);
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…').fill('endgültig sperren');
  await page.getByRole('option', { name: title(steps.lock.action) }).click();
  await expect(page.getByRole('alertdialog', { name: title(steps.lock.action) })).toBeVisible();
  expect(patches).toEqual([]);
  await attach(page, 'close-month-command-palette-de-desktop');
});
