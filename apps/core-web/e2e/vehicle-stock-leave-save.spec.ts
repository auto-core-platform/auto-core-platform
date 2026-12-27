import { test, expect, type Page, type Route } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { draftPurchase, mockPurchaseBase, NO_LOAN } from './utils/vehicle-purchase-mocks';
import { mockNoEmployees } from './utils/mock-employees';
import { trackErrors, type ExpectedApiError } from './utils/track-errors';
import { createMockListResponse } from './utils/mock-factories';
import { deVehicleStock } from '../src/test/de-vehicleStock';
import deErrors from '../../../locales/de/errors.json' with { type: 'json' };

/** AUT-3571: a price typed just before "Einbuchen" or leaving is saved first; a refused save is reported. */
const p = deVehicleStock.purchase;
const s = deVehicleStock.sale;
const PURCHASE_ID = 'purchase-1';
const SALE_ID = 'sale-1';
const VEHICLE_ID = 'vehicle-1';
/** A known error code, so the page shows its German reason. */
const REFUSAL_CODE = 'VEHICLE_PURCHASE_VIN_INVALID';
const REFUSAL = deErrors.codes[REFUSAL_CODE];

const fulfill = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function mockCustomers(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => fulfill(route, createMockListResponse([])));
}

/** Records what reaches the API; `refuse` answers every save with a 400. */
async function openPurchase(page: Page, { refuse = false, fields = {} as Record<string, unknown> } = {}) {
  const calls: string[] = [];
  let stored = draftPurchase(PURCHASE_ID, { vin: 'WVWZZZ1JZXW000001', purchase_price: 10000, ...fields });
  await mockPurchaseBase(page);
  await mockCustomers(page);
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-purchases/${PURCHASE_ID}`), (route) => {
    if (route.request().method() !== 'PATCH') return fulfill(route, stored);
    if (refuse) return fulfill(route, { statusCode: 400, code: REFUSAL_CODE, message: 'refused' }, 400);
    const update = route.request().postDataJSON() as { purchase_price: number };
    calls.push(`save ${update.purchase_price}`);
    stored = { ...stored, ...update };
    return fulfill(route, stored);
  });
  // A received purchase asks whether it can be cancelled.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-purchases/${PURCHASE_ID}/reversal`), (route) =>
    fulfill(route, { eligible: true, blockedCode: null }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-purchases/${PURCHASE_ID}/receive`), (route) => {
    calls.push(`receive ${stored.purchase_price}`);
    stored = { ...stored, status: 'RECEIVED' };
    return fulfill(route, stored);
  });
  await new AutoCorePage(page, p.title).navigate(`/vehicle-stock/purchases/${PURCHASE_ID}`);
  await expect(page.getByLabel(p.purchasePrice)).toHaveValue('10.000,00');
  return calls;
}

const stockVehicle = {
  id: VEHICLE_ID,
  year: 2020,
  make: 'Volkswagen',
  model: 'Golf',
  vin: null,
  plate: null,
  color: null,
  stock_status: 'IN_STOCK',
  inventory_role: 'DEALER',
  mileage: null,
  cost_basis: 10000,
  first_registration_date: '2020-01-02',
  reserved_for_customer_id: null,
  location_id: null,
  key_number: null,
  registration_certificate_no: null,
  ledger_entries: [],
  purchases: [],
  sales: [],
  workshop_orders: [],
};

const storedTradeIn = {
  id: 'trade-in-1',
  purchase_price: 5000,
  vin: 'WVWZZZ1JZXW000002',
  make: 'Fiat',
  model: '500',
  year: 2015,
  mileage: 90000,
  first_registration_date: null,
  plate: null,
  color: null,
};

async function openSale(page: Page, { refuse = false, tradeIn = false } = {}) {
  const calls: string[] = [];
  const buyer = { id: 'buyer-1', type: 'PRIVATE', first_name: 'Test', last_name: 'Customer', email: null };
  let stored = {
    id: SALE_ID,
    sale_number: 'VS-0001',
    status: 'DRAFT',
    vehicle_id: VEHICLE_ID,
    customer_id: buyer.id,
    sale_price: 14990,
    contract_concluded_at: null,
    handed_over_at: null,
    buyer_is_consumer: true,
    gewaehrleistung_shortened_negotiated: false,
    gewaehrleistung_note: null,
    garantie_months: null,
    garantie_terms: null,
    trade_in_purchase: tradeIn ? storedTradeIn : null,
    customer: buyer,
  };
  await mockNoEmployees(page);
  await mockCustomers(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => fulfill(route, []));
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => fulfill(route, stockVehicle));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) => fulfill(route, {}));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/parties`), (route) => route.fulfill({ json: { data: [], suggested_bill_to: null } }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) =>
    fulfill(route, { data: [], open_count: 0 }),
  );
  await page.route(/\/api\/customers\/[^/?]+(\?.*)?$/, (route) =>
    fulfill(route, { ...buyer, vehicles: [], workshop_orders: [] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => fulfill(route, createMockListResponse([])));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}`), (route) => {
    if (route.request().method() !== 'PATCH') return fulfill(route, stored);
    if (refuse) return fulfill(route, { statusCode: 400, code: REFUSAL_CODE, message: 'refused' }, 400);
    const { sale_price } = route.request().postDataJSON() as { sale_price: number };
    calls.push(`save ${sale_price}`);
    stored = { ...stored, sale_price };
    return fulfill(route, stored);
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-purchases/${storedTradeIn.id}/loan`), (route) =>
    fulfill(route, NO_LOAN),
  )
  // AUT-4602: the handover card of a sale with a trade-in; not part of leaving the page.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/trade-in-value`), (route) =>
    fulfill(route, { sale_status: 'DRAFT', blocked_code: null, invoice_number: null, open_amount: null, trade_in: null, revaluations: [] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/trade-in`), (route) => {
    if (route.request().method() === 'DELETE') {
      calls.push('trade-in removed');
      stored = { ...stored, trade_in_purchase: null };
      return fulfill(route, stored);
    }
    if (refuse) return fulfill(route, { statusCode: 400, code: REFUSAL_CODE, message: 'refused' }, 400);
    const { allowance } = route.request().postDataJSON() as { allowance: number };
    calls.push(`trade-in ${allowance}`);
    stored = { ...stored, trade_in_purchase: { ...storedTradeIn, purchase_price: allowance } };
    return fulfill(route, stored);
  });
  await new AutoCorePage(page, s.title).navigate(`/vehicle-stock/sales/${SALE_ID}`);
  await expect(page.getByLabel(s.salePriceGross)).toHaveValue('14.990,00');
  return calls;
}

/** Loads the record again, so the screenshot shows what was stored. */
async function reopen(page: Page, record: string, price: string, value: string) {
  await new AutoCorePage(page, p.title).navigate(record);
  await expect(page.getByLabel(price)).toHaveValue(value);
  await page.getByLabel(price).scrollIntoViewIfNeeded();
}

const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });

const sidebarCustomers = (page: Page) => page.locator('a[href="/customers"]').first();

async function searchToCustomers(page: Page) {
  // Background requests of the search palette.
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => fulfill(route, []));
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }),
  );
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('Kunden');
  await page.getByRole('option', { name: /^Kunden/ }).first().click();
}

const sides = [
  { side: 'purchase', record: `/vehicle-stock/purchases/${PURCHASE_ID}`, open: openPurchase, price: p.purchasePrice, path: /\/vehicle-stock\/purchases\/purchase-1/, back: p.backAria, typed: '9000', formatted: '9.000,00' },
  { side: 'sale', record: `/vehicle-stock/sales/${SALE_ID}`, open: openSale, price: s.salePriceGross, path: /\/vehicle-stock\/sales\/sale-1/, back: s.backToVehicleAria, typed: '13500', formatted: '13.500,00' },
];

const badRequest = (side: string): ExpectedApiError => ({
  status: 400,
  urlSuffix: side === 'purchase' ? `/vehicle-purchases/${PURCHASE_ID}` : `/vehicle-sales/${SALE_ID}`,
});

for (const { side, record, open, price, path, back, typed, formatted } of sides) {
  test.describe(`Vehicle ${side}: the last price is saved on leaving (AUT-3571)`, () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('WHEN a menu link is clicked right after typing THEN the price is saved and the page changes', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const calls = await open(page);
      await page.getByLabel(price).fill(typed);
      await sidebarCustomers(page).click();
      await expect(page).toHaveURL(/\/customers/);
      expect(calls).toEqual([`save ${typed}`]);
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      expect(errors).toEqual([]);
      await reopen(page, record, price, formatted);
      await testInfo.attach(`aut3571-${side}-menu-saved-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN Strg+K leads away right after typing THEN the price is saved', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const calls = await open(page);
      await page.getByLabel(price).fill(typed);
      await searchToCustomers(page);
      await expect(page).toHaveURL(/\/customers/);
      expect(calls).toEqual([`save ${typed}`]);
      expect(errors).toEqual([]);
      await reopen(page, record, price, formatted);
      await testInfo.attach(`aut3571-${side}-strgk-saved-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN the back button is used right after typing THEN the price is saved', async ({ page }, testInfo) => {
      const calls = await open(page);
      await page.getByLabel(price).fill(typed);
      await page.getByRole('button', { name: back }).click();
      await expect(page).not.toHaveURL(path);
      expect(calls).toEqual([`save ${typed}`]);
      await reopen(page, record, price, formatted);
      await testInfo.attach(`aut3571-${side}-back-button-saved-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN browser back is used right after typing THEN the price is saved', async ({ page }, testInfo) => {
      const calls = await open(page);
      // A second history entry of the same document, so "back" is a popstate and not a page load.
      await page.evaluate(() => {
        const state = window.history.state as { idx?: number } | null;
        window.history.pushState({ ...state, idx: (state?.idx ?? 0) + 1 }, '', window.location.href);
        window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
      });
      await page.getByLabel(price).fill(typed);
      await page.goBack();
      await expect.poll(() => calls).toEqual([`save ${typed}`]);
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await expect(page.getByLabel(price)).toHaveValue(typed);
      await testInfo.attach(`aut3571-${side}-browser-back-saved-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    for (const width of [375, 1280]) {
      test(`WHEN saving is refused on leaving THEN a dialog names the reason and the page stays at ${width}px`, async ({ page }, testInfo) => {
        const errors = trackErrors(page, badRequest(side));
        await open(page, { refuse: true });
        await page.setViewportSize({ width, height: 800 });
        await page.getByLabel(price).fill(typed);
        await page.getByRole('button', { name: back }).click();
        const dialog = page.getByRole('alertdialog');
        await expect(dialog).toContainText(p.leave.title);
        await expect(dialog).toContainText(REFUSAL);
        await expect(page).toHaveURL(path);
        await testInfo.attach(`aut3571-${side}-save-refused-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
        await dialog.getByRole('button', { name: p.leave.stay }).click();
        await expect(page.getByLabel(price)).toHaveValue(formatted);
        expect(errors).toEqual([]);
      });
    }

    test('WHEN the price is emptied and the page is left THEN a dialog asks', async ({ page }, testInfo) => {
      const calls = await open(page);
      await page.getByLabel(price).fill('');
      await sidebarCustomers(page).click();
      await expect(page.getByRole('alertdialog')).toContainText(p.leave.title);
      expect(calls).toEqual([]);
      await testInfo.attach(`aut3571-${side}-price-empty-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}

test.describe('Vehicle purchase: Einbuchen uses the shown price (AUT-3571)', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('WHEN the price is changed and Einbuchen is clicked at once THEN the new price is received', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const calls = await openPurchase(page);
    await page.getByLabel(p.purchasePrice).fill('8000');
    await page.getByRole('button', { name: p.receive }).click();
    await expect(page.getByText('Empfangen', { exact: true })).toBeVisible();
    expect(calls).toEqual(['save 8000', 'receive 8000']);
    // Tall enough for status, price and message at once, clear of the bottom bar.
    await page.setViewportSize({ width: 375, height: 1400 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByLabel(p.purchasePrice)).toBeInViewport();
    await expect(toast(page, p.receivedSuccess)).toHaveCSS('opacity', '1');
    expect(errors).toEqual([]);
    await testInfo.attach('aut3571-purchase-receive-new-price-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  });

  test('WHEN an optional field is cleared and Einbuchen is clicked at once THEN it is received empty', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const calls = await openPurchase(page, { fields: { plate: 'W-123' } });
    await expect(page.getByLabel(p.plate, { exact: true })).toHaveValue('W-123');
    const saved = page.waitForRequest((request) => request.method() === 'PATCH');
    await page.getByLabel(p.plate, { exact: true }).fill('');
    await page.getByRole('button', { name: p.receive }).click();
    expect((await saved).postDataJSON()).toMatchObject({ plate: null });
    await expect(page.getByText('Empfangen', { exact: true })).toBeVisible();
    await expect(page.getByLabel(p.plate, { exact: true })).toHaveValue('');
    expect(calls).toEqual(['save 10000', 'receive 10000']);
    await page.setViewportSize({ width: 375, height: 1400 });
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(errors).toEqual([]);
    await testInfo.attach('aut3571-purchase-receive-cleared-plate-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  });

  test('WHEN saving is refused on Einbuchen THEN nothing is received and the reason is shown', async ({ page }, testInfo) => {
    const errors = trackErrors(page, badRequest('purchase'));
    const calls = await openPurchase(page, { refuse: true });
    await page.getByLabel(p.purchasePrice).fill('8000');
    await page.getByRole('button', { name: p.receive }).click();
    const message = toast(page, REFUSAL);
    await expect(message).toHaveCSS('opacity', '1');
    await expect(message).toBeInViewport({ ratio: 1 });
    expect(calls).toEqual([]);
    expect(errors).toEqual([]);
    await testInfo.attach('aut3571-purchase-receive-save-refused-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  });

  test('WHEN the price is emptied and Einbuchen is clicked THEN the old price is not received', async ({ page }, testInfo) => {
    const calls = await openPurchase(page);
    await page.getByLabel(p.purchasePrice).fill('');
    await page.getByRole('button', { name: p.receive }).click();
    await expect(page.getByText(p.missingHint.replace('{{fields}}', p.purchasePrice)).first()).toBeVisible();
    expect(calls).toEqual([]);
    await testInfo.attach('aut3571-purchase-receive-price-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Vehicle sale: the trade-in is saved on leaving (AUT-3571)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('WHEN the allowance is changed and a menu link is clicked at once THEN it is saved', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const calls = await openSale(page, { tradeIn: true });
    const allowance = page.getByLabel(s.tradeIn.allowanceLabel);
    await expect(allowance).toHaveValue('5.000,00');
    await allowance.fill('4000');
    await sidebarCustomers(page).click();
    await expect(page).toHaveURL(/\/customers/);
    expect(calls).toEqual(['trade-in 4000']);
    expect(errors).toEqual([]);
    await reopen(page, `/vehicle-stock/sales/${SALE_ID}`, s.tradeIn.allowanceLabel, '4.000,00');
    await testInfo.attach('aut3571-sale-trade-in-saved-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN a trailing space is added to a stored trade-in and the page is left THEN nothing is sent or asked', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const calls = await openSale(page, { tradeIn: true });
    const model = page.getByLabel(s.tradeIn.model, { exact: true });
    await expect(model).toHaveValue('500');
    await model.fill('500 ');
    await sidebarCustomers(page).click();
    await expect(page).toHaveURL(/\/customers/);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(calls).toEqual([]);
    expect(errors).toEqual([]);
    await reopen(page, `/vehicle-stock/sales/${SALE_ID}`, s.tradeIn.allowanceLabel, '5.000,00');
    await testInfo.attach('aut3571-sale-trade-in-space-left-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the trade-in was removed and a menu link is clicked THEN the page changes without a dialog', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const calls = await openSale(page, { tradeIn: true });
    await page.getByRole('button', { name: s.tradeIn.remove }).click();
    await expect(toast(page, s.tradeIn.removed)).toBeVisible();
    await expect(page.getByLabel(s.tradeIn.allowanceLabel)).toHaveValue('');
    await sidebarCustomers(page).click();
    await expect(page).toHaveURL(/\/customers/);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(calls).toEqual(['trade-in removed']);
    expect(errors).toEqual([]);
    await reopen(page, `/vehicle-stock/sales/${SALE_ID}`, s.tradeIn.allowanceLabel, '');
    await testInfo.attach('aut3571-sale-trade-in-removed-left-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the allowance is emptied while its save runs and the page is left THEN a dialog asks', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const calls = await openSale(page, { tradeIn: true });
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/trade-in`), async (route) => {
      await held;
      await route.fallback();
    });
    const allowance = page.getByLabel(s.tradeIn.allowanceLabel);
    const saving = page.waitForRequest((request) => request.url().endsWith('/trade-in'));
    await allowance.fill('4000');
    await saving;
    await allowance.fill('');
    await sidebarCustomers(page).click();
    release();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText(p.leave.title);
    await expect(page).toHaveURL(/\/vehicle-stock\/sales\/sale-1/);
    expect(calls).toEqual(['trade-in 4000']);
    expect(errors).toEqual([]);
    await testInfo.attach('aut3571-sale-trade-in-incomplete-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN saving the trade-in is refused on leaving THEN a dialog names the reason', async ({ page }, testInfo) => {
    const errors = trackErrors(page, { status: 400, urlSuffix: '/trade-in' });
    await openSale(page, { tradeIn: true, refuse: true });
    await page.getByLabel(s.tradeIn.allowanceLabel).fill('4000');
    await sidebarCustomers(page).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText(p.leave.title);
    await expect(dialog).toContainText(REFUSAL);
    await expect(page).toHaveURL(/\/vehicle-stock\/sales\/sale-1/);
    expect(errors).toEqual([]);
    await testInfo.attach('aut3571-sale-trade-in-refused-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
