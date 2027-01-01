import { test, expect, type Page } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';
import { createMockFinanceSettings } from './utils/mock-factories';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';
import { expectPaletteActions, openPalette } from './utils/palette';
import DE_COMMON from '../../../locales/de/common.json' with { type: 'json' };
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { mockCommonSettingsApi } from './utils/settings-api-mocks';

/** AUT-2921: "Periode entsperren" on /settings/finance, OWNER and ADMIN only. */
const unlock = DE_SETTINGS.finance.unlock;
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

type Options = { legalEntityId?: string; lockDate: string | null; exported?: boolean; previewFails?: 'all' | 'dated'; unlockFails?: boolean };

async function openFinanceSettings(page: Page, options: Options, path = '/settings/finance') {
  const state = { lockDate: options.lockDate, posted: [] as unknown[], patched: [] as unknown[] };
  const errors: string[] = [];
  // Failed loads of unrelated shell requests are not this flow's: finance requests are checked by their status.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.url().includes('/api/finance/') && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.setFixedTime(new Date('2026-12-10T10:00:00'));
  await ensureDefaultScopeContextHandshake(page);
  await mockCommonSettingsApi(page);
  // The export sub tab loads its history; the lock dialog counts drafts once an entity is known.
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 1 } })),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-export-readiness/drafts'), (route) =>
    route.fulfill(json({ purchaseInvoices: 0, creditNotes: 0 })),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { lock_date?: string };
      state.patched.push(body);
      state.lockDate = body.lock_date ?? state.lockDate;
    }
    return route.fulfill(
      json(createMockFinanceSettings({
        legal_entity_id: options.legalEntityId ?? null,
        lock_date: state.lockDate && `${state.lockDate}T00:00:00.000Z`,
      })),
    );
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/period-unlock'), (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { new_lock_date: string | null };
      state.posted.push(body);
      if (options.unlockFails) {
        return route.fulfill(json({ statusCode: 422, code: 'FISCAL_PERIOD_UNLOCK_NOT_EARLIER' }, 422));
      }
      state.lockDate = body.new_lock_date;
      return route.fulfill(json({ lockDate: state.lockDate }));
    }
    const dated = new URL(route.request().url()).searchParams.has('new_lock_date');
    if (options.previewFails === 'all' || (options.previewFails === 'dated' && dated)) return route.fulfill(json({ statusCode: 500 }, 500));
    return route.fulfill(
      json({
        currentLockDate: state.lockDate,
        exports: options.exported
          ? [{ id: 'run-1', dateFrom: '2026-11-01', dateTo: '2026-11-30', createdAt: '2026-12-02T08:00:00.000Z' }]
          : [],
      }),
    );
  });
  await page.goto(path);
  await expect(page.getByLabel(DE_SETTINGS.finance.invoicing.prefix)).toBeVisible();
  return { state, errors };
}

const unlockButton = (page: Page) => page.getByRole('button', { name: unlock.action, exact: true });
const lockDateField = (page: Page) => page.getByRole('textbox', { name: DE_SETTINGS.finance.fiscal.lockDate });

for (const width of [375, 1280] as const) {
  test.describe(`Period unlock ${width}px (AUT-2921)`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('admin locks, then unlocks with a reason and sees the export warning', async ({ page }, testInfo) => {
      const { state, errors } = await openFinanceSettings(page, { lockDate: null, exported: true });
      await expect(unlockButton(page)).toHaveCount(0);

      await lockDateField(page).fill('30.11.2026');
      await page.getByRole('button', { name: DE_SETTINGS.finance.saveChanges }).click();
      await page.getByRole('button', { name: DE_SETTINGS.finance.lockDialog.confirm }).click();
      await unlockButton(page).click();

      const dialog = page.getByRole('alertdialog');
      await expect(dialog.getByText('Wieder offen, nur für die Buchhaltung: November 2026')).toBeVisible();
      await expect(dialog.getByRole('alert')).toContainText(unlock.exported);
      const confirm = dialog.getByRole('button', { name: unlock.confirm, exact: true });
      await expect(confirm).toBeDisabled();
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(unlock.needReason);
      // Inside the viewport, read in a retry: the dialog may still be animating in.
      await expect(async () => {
        const box = (await dialog.boundingBox())!;
        expect(Math.round(box.x)).toBeGreaterThanOrEqual(0);
        expect(Math.round(box.x + box.width)).toBeLessThanOrEqual(width);
      }).toPass();
      await testInfo.attach(`period-unlock-dialog-export-warning-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await dialog.getByLabel(unlock.reason).fill('Datum vertippt');
      await confirm.click();

      await expect(dialog).toHaveCount(0);
      await expect(page.getByText(unlock.success)).toBeVisible();
      await expect(lockDateField(page)).toHaveValue('31.10.2026');
      expect(state.posted).toEqual([{ new_lock_date: '2026-10-31', reason: 'Datum vertippt' }]);
      // The dialog's submit never saves the settings form behind it: only the lock above was saved.
      expect(state.patched).toHaveLength(1);
      expect(errors).toEqual([]);
      await testInfo.attach(`period-unlock-done-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}

test('admin removes the lock entirely: the dialog names everything up to the locked month', async ({ page }, testInfo) => {
  const { state } = await openFinanceSettings(page, { lockDate: '2026-11-30' });
  await unlockButton(page).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('checkbox', { name: unlock.removeLock }).click();
  await expect(dialog.getByText('Wieder offen, nur für die Buchhaltung: alles bis November 2026')).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByLabel(unlock.reason).fill('Falsche Sperre');
  await testInfo.attach('period-unlock-remove-lock-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  await dialog.getByRole('button', { name: unlock.confirm, exact: true }).click();

  await expect(lockDateField(page)).toHaveValue('');
  await expect(unlockButton(page)).toHaveCount(0);
  expect(state.posted).toEqual([{ new_lock_date: null, reason: 'Falsche Sperre' }]);
});

test('a refused unlock keeps the dialog open and says why', async ({ page }, testInfo) => {
  await openFinanceSettings(page, { lockDate: '2026-11-30', unlockFails: true });
  await unlockButton(page).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByLabel(unlock.reason).fill('Grund');
  await dialog.getByRole('button', { name: unlock.confirm, exact: true }).click();

  await expect(page.getByText('Das neue Datum muss vor dem Sperrdatum liegen.')).toBeVisible();
  await expect(dialog).toBeVisible();
  await testInfo.attach('period-unlock-refused-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
});

test('Strg+K offers the action and opens the dialog; without a lock it says so', async ({ page }, testInfo) => {
  await openFinanceSettings(page, { lockDate: null });
  await expectPaletteActions(page, [unlock.action], async () => {
    await testInfo.attach('period-unlock-palette-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
  await page.goto('/settings/finance?action=finance.periodUnlock');

  await expect(page.getByRole('alertdialog').getByText(unlock.nothingLocked)).toBeVisible();
  await testInfo.attach('period-unlock-nothing-locked-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
});

test('a failed load shows the error with a reload button', async ({ page }, testInfo) => {
  await openFinanceSettings(page, { lockDate: '2026-11-30', previewFails: 'all' });
  await unlockButton(page).click();
  const dialog = page.getByRole('alertdialog');

  await expect(dialog.getByText(unlock.loadFailed)).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByRole('button', { name: unlock.retry })).toBeVisible();
  await testInfo.attach('period-unlock-load-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
});

test('a failed export check blocks unlocking, says so and can be reloaded', async ({ page }, testInfo) => {
  const options: Options = { lockDate: '2026-11-30', previewFails: 'dated' };
  await openFinanceSettings(page, options);
  await unlockButton(page).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByLabel(unlock.reason).fill('Grund');
  const confirm = dialog.getByRole('button', { name: unlock.confirm, exact: true });

  await expect(dialog.getByRole('alert')).toHaveText(unlock.checkFailed, { timeout: 15_000 });
  await expect(confirm).toBeDisabled();
  await expect(dialog.getByTestId('disabled-reason')).toHaveText(unlock.needCheck);
  await testInfo.attach('period-unlock-check-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

  options.previewFails = undefined;
  await dialog.getByRole('button', { name: unlock.retry }).click();
  await expect(confirm).toBeEnabled();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
});

for (const subTab of ['fiscal', 'accountingExport'] as const) {
  test(`picking the action in Strg+K opens the dialog from the ${subTab} tab`, async ({ page }, testInfo) => {
    await openFinanceSettings(page, { lockDate: '2026-11-30' });
    await page.getByRole('tab', { name: DE_SETTINGS.finance.subTabs[subTab] }).click();
    await openPalette(page);
    await page.getByRole('option', { name: unlock.action, exact: true }).click();

    await expect(page.getByRole('alertdialog').getByLabel(unlock.reason)).toBeVisible();
    await testInfo.attach(`period-unlock-from-palette-${subTab}-de-1280`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
}

test('ACCOUNTING gets no unlock action, neither in settings nor at the export lock card', async ({ page }, testInfo) => {
  // First, so that the readiness mocks win where both answer a path.
  await mockCommonSettingsApi(page);
  await mockAccountingReadinessPage(page);
  await page.goto('/finance/accounting-export-readiness');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(unlockButton(page)).toHaveCount(0);
  await expectPaletteActions(page, [unlock.action], undefined, { absent: true });

  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill(json(createMockFinanceSettings({ lock_date: '2026-11-30T00:00:00.000Z' }))),
  );
  await page.goto('/settings/finance?action=finance.periodUnlock');
  await expect(page.getByTestId('finance-admin-only-hint')).toBeVisible();
  await expect(unlockButton(page)).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await testInfo.attach('period-unlock-accounting-no-action-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
});

test('WHEN an entitled seller with missing details opens the activation at 375px THEN the dialog says why it is blocked', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route(/\/api\/legal-entities\/[^/]+\/e-invoicing/, (route) =>
    route.fulfill(
      json({
        entitled: true,
        enabled: false,
        profile_codes: ['XRECHNUNG_CII_3_0'],
        seller_contact_name: null,
        electronic_address: null,
        electronic_address_scheme: null,
        payment_means_code: '58',
        missing_fields: ['iban', 'seller_contact_name'],
        missing_gates: ['G3_ACCEPTANCE'],
      }),
    ),
  );
  await openFinanceSettings(page, { lockDate: null, legalEntityId: 'le-1' }, '/settings/finance?action=finance.eInvoiceActivation');

  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('button', { name: DE_COMMON.eInvoice.activation.on })).toBeDisabled();
  await expect(dialog.getByTestId('disabled-reason')).toHaveText(DE_COMMON.eInvoice.activation.incomplete);
  await expect(async () => {
    const box = (await dialog.boundingBox())!;
    expect(Math.round(box.x)).toBeGreaterThanOrEqual(0);
    expect(Math.round(box.x + box.width)).toBeLessThanOrEqual(375);
  }).toPass();
  await testInfo.attach('e-invoice-activation-blocked-de-375', { body: await page.screenshot(), contentType: 'image/png' });
});
