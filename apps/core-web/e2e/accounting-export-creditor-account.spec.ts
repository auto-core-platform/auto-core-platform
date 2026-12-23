import { test, expect, type Page } from '@playwright/test';
import rolePermissions from '../src/access/role-permissions.generated.json' with { type: 'json' };
import { AutoCorePage } from './pom/AutoCorePage';
import { heightOf } from './utils/height-of';
import { createMockVendor } from './utils/mock-factories';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';
import type { MockReadinessDocument } from './utils/accounting-export-readiness-mocks';

const URL = '/finance/accounting-export-readiness';
const BOSCH = { vendorId: 'ven-bosch', partyName: 'Teile Nord' };
const MAHLE = { vendorId: 'ven-mahle', partyName: 'Filter Süd' };

function bills(): MockReadinessDocument[] {
  return [BOSCH, BOSCH, BOSCH, MAHLE, MAHLE].map((vendor, index) => ({
    id: `pi-${index + 1}`,
    number: `ER-${index + 1}`,
    kind: 'PURCHASE_INVOICE',
    href: `/purchase-bills/pi-${index + 1}`,
    status: 'BLOCKED',
    blockerCode: 'MISSING_CREDITOR_ACCOUNT',
    ...vendor,
  }));
}

/** Five bills of two suppliers; a successful PUT frees every bill of that supplier, like the API. */
async function open(page: Page, { saveStatus = 200, saveError = {}, documents = bills() } = {}) {
  const saved: Array<{ url: string; body: unknown }> = [];
  const summary = {
    get reasons() {
      const count = documents.filter((doc) => doc.status === 'BLOCKED').length;
      return count ? [{ code: 'MISSING_CREDITOR_ACCOUNT', documentCount: count }] : [];
    },
  };
  const errors = await mockAccountingReadinessPage(page, documents, { summary });
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/vendors\/ven-[a-z]+$/), (route) => {
    const request = route.request();
    if (request.method() !== 'PUT') return route.fulfill({ status: 404, body: '' });
    saved.push({ url: request.url(), body: request.postDataJSON() });
    if (saveStatus !== 200) {
      return route.fulfill({ status: saveStatus, contentType: 'application/json', body: JSON.stringify({ statusCode: saveStatus, message: 'x', ...saveError }) });
    }
    const vendorId = request.url().split('/').pop();
    for (const doc of documents) if (doc.vendorId === vendorId) doc.status = 'EXPORTABLE';
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: vendorId }) });
  });
  await page.goto(URL);
  await expect(page.getByText('ER-1', { exact: true })).toBeVisible();
  return { ...errors, saved };
}

const actions = (page: Page) => page.locator('[data-action-id="accountingExportReadiness.setCreditorAccount"]');
const counter = (page: Page, count: number) => page.getByRole('button', { name: new RegExp(`^Kreditorenkonto fehlt ${count}$`) });
test.describe('Creditor account from the readiness page (AUT-2890)', () => {
  test('WHEN the account is saved in two clicks THEN every bill of the supplier is rechecked and the counter drops', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses, saved } = await open(page);
    await expect(counter(page, 5)).toBeVisible();

    await actions(page).first().click();
    const dialog = page.getByRole('dialog', { name: 'Kreditorenkonto eintragen' });
    await expect(dialog.getByText('Teile Nord')).toBeVisible();
    await expect(dialog.getByTestId('disabled-reason')).toHaveText('Kreditorennummer eingeben');
    await dialog.getByLabel('Kreditorennr. *').fill('70001');
    await testInfo.attach('creditor-account-dialog-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
    await dialog.getByRole('button', { name: 'Speichern' }).click();

    await expect(dialog).toBeHidden();
    await expect(counter(page, 2)).toBeVisible();
    await expect(actions(page)).toHaveCount(2);
    await expect(page).toHaveURL(new RegExp(URL));
    expect(saved).toEqual([{ url: expect.stringContaining('/api/vendors/ven-bosch'), body: { accountNumber: '70001' } }]);
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
    await testInfo.attach('creditor-account-saved-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN letters are typed THEN the rule is shown and nothing is saved', async ({ page }, testInfo) => {
    const { saved } = await open(page);
    await actions(page).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Kreditorennr. *').fill('VEND-BOS');
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Nur Ziffern, höchstens 9.');
    expect(saved).toEqual([]);
    await testInfo.attach('creditor-account-invalid-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
  });

  async function saveRefused(page: Page, refusal: { saveStatus: number; saveError?: object }) {
    await open(page, refusal);
    await actions(page).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Kreditorennr. *').fill('70001');
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    return dialog;
  }

  test('WHEN saving fails THEN the dialog stays with the error and the bills stay blocked', async ({ page }, testInfo) => {
    const dialog = await saveRefused(page, { saveStatus: 500 });
    await expect(dialog.getByRole('alert')).toHaveText('Speichern fehlgeschlagen.');
    await testInfo.attach('creditor-account-save-error-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await expect(counter(page, 5)).toBeVisible();
  });

  test('WHEN another supplier has the number THEN the dialog names that supplier', async ({ page }, testInfo) => {
    const dialog = await saveRefused(page, {
      saveStatus: 409,
      saveError: { code: 'VENDOR_ACCOUNT_NUMBER_TAKEN', existingVendorId: 'ven-other', existingVendorName: 'Lager West' },
    });
    await expect(dialog.getByRole('alert')).toHaveText('Diese Kontonummer gehört zu Lager West.');
    await testInfo.attach('creditor-account-number-taken-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await expect(counter(page, 5)).toBeVisible();
  });

  test('WHEN the role cannot edit suppliers THEN no dead action is offered, only the document link', async ({ page }, testInfo) => {
    await page.addInitScript(
      (permissions) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(permissions)),
      rolePermissions.ACCOUNTING.filter((id) => id !== 'vendor.update'),
    );
    const { consoleErrors, failedResponses } = await open(page);
    await expect(page.getByRole('link', { name: 'Beleg öffnen' })).toHaveCount(5);
    await expect(actions(page)).toHaveCount(0);
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
    await testInfo.attach('creditor-account-no-write-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN nothing is blocked THEN no action is offered', async ({ page }, testInfo) => {
    await open(page, { documents: [{ id: 'pi-1', number: 'ER-1', kind: 'PURCHASE_INVOICE', ...BOSCH }] });
    await expect(page.getByText('ER-1')).toBeVisible();
    await expect(actions(page)).toHaveCount(0);
    await testInfo.attach('creditor-account-nothing-blocked-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN Strg+K is used THEN the blocked suppliers are offered', async ({ page }, testInfo) => {
    await open(page);
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog');
    await palette.getByRole('combobox').fill('Kreditorenkonto');
    await palette.getByText('Kreditorenkonto eintragen').click();
    await palette.getByText('Filter Süd').click();
    await expect(page.getByRole('dialog', { name: 'Kreditorenkonto eintragen' }).getByText('Filter Süd')).toBeVisible();
    await testInfo.attach('creditor-account-command-palette-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test.describe('phone', () => {
    test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

    test('WHEN used at 375px THEN action, input and save are 44px targets and the account saves', async ({ page }, testInfo) => {
      const { consoleErrors, failedResponses } = await open(page);
      const action = actions(page).first();
      await expect.poll(heightOf(action)).toBeGreaterThanOrEqual(44);
      await action.tap();
      const dialog = page.getByRole('dialog');
      const input = dialog.getByLabel('Kreditorennr. *');
      const save = dialog.getByRole('button', { name: 'Speichern' });
      await input.fill('70001');
      for (const target of [input, save]) await expect.poll(heightOf(target)).toBeGreaterThanOrEqual(44);
      await testInfo.attach('creditor-account-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' });
      await save.tap();
      await expect(counter(page, 2)).toBeVisible();
      expect(failedResponses, 'failed API responses').toEqual([]);
      expect(consoleErrors, 'console errors').toEqual([]);
      await testInfo.attach('creditor-account-saved-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
});

test.describe('Creditor account rule at the supplier (AUT-2890)', () => {
  const RULE = 'Für den Buchhaltungsexport nur Ziffern (höchstens 9).';

  async function mockSupplier(page: Page) {
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    const vendor = { ...createMockVendor({ id: 'ven-bosch', name: 'Teile Nord' }), purchase_orders: [], purchase_invoices: [] };
    for (const [path, body] of [
      ['', vendor],
      ['/articles', []],
      ['/payables', { open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 }],
      ['/open-orders', { data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } }],
      ['/bank-history', []],
    ] as const) {
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/ven-bosch${path}`), (route) => route.fulfill(json(body)));
    }
  }

  async function openRuleHint(page: Page, width: number) {
    await page.setViewportSize({ width, height: 900 });
    await mockSupplier(page);
    await page.goto('/vendors/ven-bosch');
    await page.getByRole('button', { name: 'Hinweis zur Kreditorennummer' }).click();
  }

  test('WHEN the hint at the supplier is opened at 1366px THEN it says digits only', async ({ page }, testInfo) => {
    await openRuleHint(page, 1366);
    await expect(page.getByRole('dialog').getByText(RULE)).toBeVisible();
    await testInfo.attach('creditor-account-rule-at-supplier-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the hint at the supplier is opened at 375px THEN it says digits only', async ({ page }, testInfo) => {
    await openRuleHint(page, 375);
    await expect(page.getByRole('dialog').getByText(RULE)).toBeVisible();
    await testInfo.attach('creditor-account-rule-at-supplier-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
