import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { draftPurchase, mockPurchaseBase, watchForErrors } from './utils/vehicle-purchase-mocks';
import { mockScopeContextHandshake } from './utils/scope-context-handshake';
import { pageOverflow } from './utils/phone-layout';
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants';
import { deVehicleStock } from '../src/test/de-vehicleStock';
import enVehicleStock from '../../../locales/en/vehicleStock.json' with { type: 'json' };
import enErrors from '../../../locales/en/errors.json' with { type: 'json' };

/** AUT-3576: owner and admin cancel a received purchase with a reason, optionally to correct it. */
const de = deVehicleStock.purchase.reversal;
const en = enVehicleStock.purchase.reversal;

type Lang = 'de' | 'en';

const purchase = (id: string, over: Record<string, unknown> = {}) =>
  draftPurchase(id, {
    vin: 'WVWZZZ1JZXW000001',
    make: 'Volkswagen',
    model: 'Golf',
    purchase_price: 12.5,
    purchase_number: 'VP-0001',
    vehicle_id: 'veh-1',
    received_at: '2026-01-02T10:00:00.000Z',
    status: 'RECEIVED',
    ...over,
  });

type Options = {
  lang?: Lang;
  width?: number;
  role?: 'SALES';
  blockedCode?: string;
  reverseError?: { status: number; code: string };
};

async function open(page: Page, options: Options = {}) {
  const { lang = 'de', width = 375, role, blockedCode = null, reverseError } = options;
  const sent: { reversals: unknown[]; drafts: unknown[] } = { reversals: [], drafts: [] };
  let status = 'RECEIVED';
  await page.setViewportSize({ width, height: 812 });
  if (role) {
    await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role);
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill({
        json: {
          userId: 'user-sales',
          email: 'sales@example.com',
          tenantId: 'tenant-1',
          activeRole: role,
          activeSiteId: 'site-1',
          defaultLocale: lang,
          preferredLocale: null,
          customFieldsEnabled: false,
          memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
        },
      }),
    );
  }
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, lang]);
  await mockScopeContextHandshake(page);
  await mockPurchaseBase(page);
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/p1'), (route) =>
    route.fulfill({ json: purchase('p1', { status }) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/p1/reversal'), (route) =>
    route.fulfill({ json: { purchaseId: 'p1', status, eligible: blockedCode === null, blockedCode } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/p1/reverse'), (route) => {
    sent.reversals.push(route.request().postDataJSON());
    if (reverseError) {
      return route.fulfill({ status: reverseError.status, json: { code: reverseError.code, message: reverseError.code } });
    }
    status = 'CANCELLED';
    return route.fulfill({ status: 201, json: { purchaseId: 'p1', status, eligible: false, blockedCode: null } });
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases'), (route) => {
    sent.drafts.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: purchase('p2', { status: 'DRAFT', vehicle_id: null }) });
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/p2'), (route) =>
    route.fulfill({ json: purchase('p2', { status: 'DRAFT', vehicle_id: null }) }),
  );
  await page.goto('/vehicle-stock/purchases/p1');
  return sent;
}

async function attach(page: Page, name: string) {
  const body = await page.screenshot({ animations: 'disabled' });
  await test.info().attach(name, { body, contentType: 'image/png' });
}

async function expectBlocked(page: Page, text: string) {
  const button = page.getByRole('button', { name: de.action });
  await expect(button).toBeDisabled();
  await expect(button).toHaveAccessibleDescription(text);
  await expect(page.getByText(text)).toBeVisible();
}

test.describe('Vehicle purchase reversal (AUT-3576)', () => {
  test('WHEN the owner cancels with a reason THEN the purchase is cancelled', async ({ page }) => {
    const problems = watchForErrors(page);
    const sent = await open(page);
    await page.getByRole('button', { name: de.action }).click();
    const dialog = page.getByRole('dialog');
    const confirm = dialog.getByRole('button', { name: de.confirm, exact: true });
    await expect(confirm).toBeDisabled();
    await expect(confirm).toHaveAccessibleDescription(de.reasonMissing);
    await attach(page, 'aut3576-reversal-reason-missing-de-375');

    await dialog.getByRole('textbox').fill('Tippfehler beim Preis');
    await expect(confirm).toBeEnabled();
    expect((await confirm.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await attach(page, 'aut3576-reversal-dialog-de-375');
    await confirm.click();

    await expect(page.locator('[data-sonner-toast]').filter({ hasText: de.done })).toHaveCSS('opacity', '1');
    await expect(page.getByRole('button', { name: de.action })).toHaveCount(0);
    expect(sent.reversals).toEqual([{ reason: 'Tippfehler beim Preis' }]);
    expect(sent.drafts).toEqual([]);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    await attach(page, 'aut3576-reversal-done-de-375');
    expect(problems).toEqual([]);
  });

  test('WHEN "cancel and correct" is chosen THEN a new draft with the same data opens', async ({ page }) => {
    const sent = await open(page, { width: 1280 });
    await page.getByRole('button', { name: de.action }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox').fill('Falscher Preis');
    await dialog.getByRole('button', { name: de.confirmCorrect }).click();

    await expect(page).toHaveURL(/\/vehicle-stock\/purchases\/p2$/);
    await expect(page.getByLabel(deVehicleStock.purchase.purchasePrice)).toBeEnabled();
    await expect(page.getByLabel(deVehicleStock.purchase.purchasePrice)).toHaveValue('12,50');
    expect(sent.drafts).toEqual([expect.objectContaining({ vin: 'WVWZZZ1JZXW000001', purchase_price: 12.5, vendor_id: 'vendor-1' })]);
    await attach(page, 'aut3576-reversal-correction-draft-de-1280');
  });

  test('WHEN the vehicle is sold THEN the button is disabled and says why', async ({ page }) => {
    await open(page, { blockedCode: 'VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD' });
    await expectBlocked(page, de.blocked.sold);
    await attach(page, 'aut3576-reversal-sold-de-375');
  });

  test('WHEN the period is locked THEN the button is disabled and says why', async ({ page }) => {
    await open(page, { blockedCode: 'FISCAL_PERIOD_LOCKED' });
    await expectBlocked(page, de.blocked.periodLocked);
    await attach(page, 'aut3576-reversal-period-locked-de-375');
  });

  test('WHEN the cancellation is refused THEN the English message of the code is shown', async ({ page }) => {
    await open(page, { lang: 'en', reverseError: { status: 409, code: 'VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD' } });
    await page.getByRole('button', { name: en.action }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox').fill('Seller withdrew');
    await dialog.getByRole('button', { name: en.confirm, exact: true }).click();
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: enErrors.codes.VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD });
    await expect(toast).toHaveCSS('opacity', '1');
    await attach(page, 'aut3576-reversal-refused-en-375');
  });

  test('WHEN a sales member opens a received purchase THEN no cancel action is offered', async ({ page }) => {
    await open(page, { role: 'SALES' });
    await expect(page.getByLabel(deVehicleStock.purchase.purchasePrice)).toHaveValue('12,50');
    await expect(page.getByRole('button', { name: de.action })).toHaveCount(0);
    await attach(page, 'aut3576-reversal-sales-role-de-375');
  });
});
