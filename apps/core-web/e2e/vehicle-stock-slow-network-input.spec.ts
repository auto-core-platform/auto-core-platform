import { test, expect, type Locator, type Page, type Route } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock';
import { mockNoEmployees } from './utils/mock-employees';
import { trackErrors } from './utils/track-errors';
import { draftPurchase, fillPurchaseBase, mockPurchaseBase } from './utils/vehicle-purchase-mocks';
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' };

/** AUT-3572: typing while the first save is on its way loses nothing and still creates exactly one record. */
const DELAYS = [900, 1600];
/** Slow enough that typing spans the first save and the read of the new record. */
const KEY_DELAY_MS = 200;
const VEHICLE_ID = 'vehicle-1';

type Body = Record<string, unknown>;

/** One record that the server stores when the write arrives and answers `delayMs` later, like a slow network. */
async function mockSlowRecord(page: Page, path: string, id: string, delayMs: number, initial: (body: Body) => Body) {
  const server = { creates: 0, stored: {} as Body };
  const answer = async (route: Route, body: Body, status = 200) => {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    await route.fulfill({ status, json: body });
  };
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    server.creates += 1;
    server.stored = initial(route.request().postDataJSON());
    return answer(route, server.stored, 201);
  });
  await page.route(AutoCorePage.apiRouteMatcher(`${path}/${id}`), (route) => {
    if (route.request().method() === 'PATCH') server.stored = { ...server.stored, ...route.request().postDataJSON() };
    return answer(route, server.stored);
  });
  return server;
}

/** Types key by key and, halfway, pauses longer than the autosave debounce (750 ms). */
async function typeWithPause(page: Page, field: Locator, text: string) {
  const half = Math.ceil(text.length / 2);
  await field.pressSequentially(text.slice(0, half), { delay: KEY_DELAY_MS });
  await page.waitForTimeout(900);
  await field.pressSequentially(text.slice(half), { delay: KEY_DELAY_MS });
}

for (const delayMs of DELAYS) {
  test(`WHEN the first purchase save takes ${delayMs} ms and typing goes on THEN every character and the cursor stay and one purchase exists`, async ({ page }, testInfo) => {
    const problems = trackErrors(page);
    await mockPurchaseBase(page);
    const server = await mockSlowRecord(page, '/api/vehicle-purchases', 'purchase-1', delayMs, (body) =>
      draftPurchase('purchase-1', body as { vin: string }),
    );
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/new');

    const create = page.waitForRequest((request) => request.method() === 'POST' && request.url().includes('/api/vehicle-purchases'));
    await fillPurchaseBase(page);
    await create;
    const plate = page.getByLabel(deVehicleStock.purchase.plate, { exact: true });
    const color = page.getByLabel(deVehicleStock.purchase.color, { exact: true });
    await typeWithPause(page, plate, 'W-123TT');
    await typeWithPause(page, color, 'Rot metallic');

    await expect(page).toHaveURL(/\/vehicle-stock\/purchases\/purchase-1$/);
    await expect(color).toBeFocused();
    await expect.poll(() => [server.stored.plate, server.stored.color]).toEqual(['W-123TT', 'Rot metallic']);
    await expect(page.getByText(deVehicleStock.shared.saved, { exact: true })).toBeVisible();
    await expect(plate).toHaveValue('W-123TT');
    await expect(color).toHaveValue('Rot metallic');
    expect(server.creates).toBe(1);
    await color.scrollIntoViewIfNeeded();
    await testInfo.attach(`aut3572-purchase-slow-${delayMs}ms-input-kept-de-1280`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });

  test(`WHEN the first sale save takes ${delayMs} ms and typing goes on THEN every character and the cursor stay and one sale exists`, async ({ page }, testInfo) => {
    const problems = trackErrors(page);
    await mockSaleContext(page);
    const server = await mockSlowRecord(page, '/api/vehicle-sales', 'sale-1', delayMs, (body) => ({
      ...body,
      id: 'sale-1',
      sale_number: 'VS-2026-0001',
      status: 'DRAFT',
      trade_in_purchase: null,
      customer: buyer,
    }));

    const create = page.waitForRequest((request) => request.method() === 'POST' && request.url().includes('/api/vehicle-sales'));
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/new?vehicleId=${VEHICLE_ID}`);
    // Reserving customer and listing price complete a new sale, so the first save starts by itself.
    await create;
    const note = page.getByLabel(deVehicleStock.sale.warranty.note, { exact: true });
    await typeWithPause(page, note, 'Kratzer Tuer links');

    await expect(page).toHaveURL(/\/vehicle-stock\/sales\/sale-1$/);
    await expect(note).toBeFocused();
    await expect.poll(() => server.stored.gewaehrleistung_note).toBe('Kratzer Tuer links');
    await expect(page.getByText(deVehicleStock.sale.saveStatus.saved, { exact: true })).toBeVisible();
    await expect(note).toHaveValue('Kratzer Tuer links');
    expect(server.creates).toBe(1);
    await testInfo.attach(`aut3572-sale-slow-${delayMs}ms-input-kept-de-1280`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });
}

test('WHEN a saved optional purchase field is cleared while a save runs THEN the stored value is empty too', async ({ page }, testInfo) => {
  const problems = trackErrors(page);
  await mockPurchaseBase(page);
  const server = await mockSlowRecord(page, '/api/vehicle-purchases', 'purchase-1', DELAYS[1], (body) =>
    draftPurchase('purchase-1', body as { vin: string }),
  );
  await new AutoCorePage(page, deVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/new');

  const plate = page.getByLabel(deVehicleStock.purchase.plate, { exact: true });
  await plate.fill('W-123TT');
  const create = page.waitForRequest((request) => request.method() === 'POST' && request.url().includes('/api/vehicle-purchases'));
  await fillPurchaseBase(page);
  await create;
  // Cleared while the first save, which carried the plate, is still on its way.
  await plate.fill('');

  const update = await page.waitForRequest((request) => request.method() === 'PATCH');
  expect(update.postDataJSON()).toMatchObject({ plate: null });
  await expect.poll(() => server.stored.plate).toBeNull();
  await expect(page.getByText(deVehicleStock.shared.saved, { exact: true })).toBeVisible();
  await expect(plate).toHaveValue('');
  await plate.scrollIntoViewIfNeeded();
  await testInfo.attach('aut3572-purchase-cleared-field-saved-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  expect(problems).toEqual([]);
});

const buyer = { id: 'buyer-1', type: 'PRIVATE', first_name: 'Test', last_name: 'Customer', company_name: null, email: null };

/** The reserved stock vehicle a new sale starts from. */
async function mockSaleContext(page: Page) {
  await mockNoEmployees(page);
  const answers: Array<[string, unknown]> = [
    ['/api/me/sites', []],
    ['/api/saved-views', []],
    [`/api/vehicle-stock/${VEHICLE_ID}`, {
      id: VEHICLE_ID, year: 2020, make: 'Volvo', model: 'V60', vin: null, plate: null, color: null,
      stock_status: 'IN_STOCK', inventory_role: 'DEALER', mileage: null, cost_basis: 20000,
      first_registration_date: '2020-01-02', reserved_for_customer_id: buyer.id, reserved_for_customer: buyer,
      location_id: null, key_number: null, registration_certificate_no: null,
      ledger_entries: [], purchases: [], sales: [], workshop_orders: [],
    }],
    [`/api/vehicle-stock/${VEHICLE_ID}/listing`, { price_display: { price_gross_eur: 24990 } }],
    [`/api/vehicles/${VEHICLE_ID}/parties`, { data: [], suggested_bill_to: null }],
    [`/api/vehicles/${VEHICLE_ID}/notices`, { data: [], open_count: 0 }],
    ['/api/vehicles', { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } }],
    [`/api/customers/${buyer.id}`, { ...buyer, vehicles: [], workshop_orders: [] }],
  ];
  for (const [path, json] of answers) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json }));
  }
}
