import type { Route } from '@playwright/test';
import { expect, test } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock';
import { expectNoPageScroll } from './utils/phone-layout';
import { mockScopeContextHandshake } from './utils/scope-context-handshake';
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' };

/** AUT-3586: from an invoiced sale over the draft list to booking in the traded-in car. */
const SALE_ID = 'sale-1';
const PURCHASE_ID = 'purchase-9';
const buyer = { id: 'cust-1', type: 'PRIVATE', first_name: 'Susi', last_name: 'Sorglos', company_name: null, email: null };

const tradeIn = {
  id: PURCHASE_ID, purchase_number: 'VP-9', status: 'DRAFT', acquisition_kind: 'TRADE_IN', seller_type: 'CUSTOMER',
  customer_id: buyer.id, customer: buyer, vin: 'WVWZZZ6RZEU000001', make: 'VW', model: 'Polo', year: 2014,
  mileage: 90000, plate: null, color: null, engine_code: null, key_number: null, registration_certificate_no: null,
  first_registration_date: null, fuel_type: null, power_kw: null, purchase_price: '7500.00', tax_basis: 'PRIVATE_SELLER',
  inventory_role: 'USED', location_id: null, vehicle_id: null,
};

const sale = {
  id: SALE_ID, sale_number: 'VS-2026-0001', status: 'INVOICED', vehicle_id: 'vehicle-1', customer_id: buyer.id,
  sale_price: 15000, handed_over_at: '2026-01-08T00:00:00.000Z', contract_concluded_at: '2026-01-08T00:00:00.000Z',
  buyer_is_consumer: true, trade_in_purchase: tradeIn, amount_due_preview: '7500.00', customer: buyer,
  invoice: { id: 'invoice-1', invoice_number: 'RE-1' },
};

const vehicle = {
  id: 'vehicle-1', year: 2022, make: 'Volvo', model: 'V60', vin: null, plate: null, color: null, mileage: null,
  inventory_role: 'USED', ledger_entries: [], purchases: [], sales: [], workshop_orders: [], reservation_history: [],
};

const draftRow = {
  id: PURCHASE_ID, draft_purchase_id: PURCHASE_ID, purchase_number: 'VP-9', created_at: null, trade_in_pending: true,
  make: 'VW', model: 'Polo', year: 2014, vin: tradeIn.vin, plate: null, color: null, mileage: 90000,
  stock_status: 'PURCHASE_DRAFT', inventory_role: 'USED',
};

const json = (route: Route, body: unknown) => route.fulfill({ json: body });
const emptyList = { data: [], meta: { total: 0, page: 1, limit: 10, pageSize: 10, pageCount: 0 } };

test.use({ viewport: { width: 375, height: 844 } });

test('WHEN a sale with a trade-in is invoiced THEN sale and draft list lead to booking the car in', async ({ page }, testInfo) => {
  await mockScopeContextHandshake(page);
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/employees']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, []));
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}`), (route) => json(route, sale));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), (route) =>
    json(route, { data: [draftRow], meta: { total: 1, page: 1, limit: 10, pageSize: 10, pageCount: 1 } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-purchases/${PURCHASE_ID}`), (route) => json(route, tradeIn));
  const answers: Record<string, unknown> = {
    '/api/vehicles': emptyList,
    [`/api/vehicle-purchases/${PURCHASE_ID}/loan`]: {},
    '/api/vehicle-purchases/vin-check': { inStock: false, vehicleId: null, knownVehicleId: null },
    [`/api/vehicle-sales/${SALE_ID}/trade-in-value`]: { trade_in: null, revaluations: [] },
    '/api/vehicle-stock/vehicle-1': vehicle,
    '/api/vehicle-stock/vehicle-1/listing': {},
    '/api/vehicles/vehicle-1/notices': { data: [], open_count: 0 },
  };
  for (const [path, body] of Object.entries(answers)) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, body));
  }

  await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/${SALE_ID}`);
  const bookIn = page.getByRole('link', { name: deVehicleStock.sale.tradeIn.bookIn.replace('{{vehicle}}', 'VW Polo') });
  await bookIn.scrollIntoViewIfNeeded();
  await expectNoPageScroll(page);
  await testInfo.attach('trade-in-book-in-sale-de-375', { body: await page.screenshot(), contentType: 'image/png' });

  await page.goto('/vehicle-stock?filter_stock_status=PURCHASE_DRAFT');
  const pending = page.getByText(deVehicleStock.stockList.tradeInPending).filter({ visible: true });
  await expect(pending).toBeVisible();
  await expectNoPageScroll(page);
  await testInfo.attach('trade-in-open-in-list-de-375', { body: await page.screenshot(), contentType: 'image/png' });

  await pending.click();
  await expect(page).toHaveURL(new RegExp(`/vehicle-stock/purchases/${PURCHASE_ID}$`));
  const receive = page.getByRole('button', { name: deVehicleStock.purchase.receive });
  await expect(receive).toBeEnabled();
  await testInfo.attach('trade-in-purchase-bookable-de-375', { body: await page.screenshot(), contentType: 'image/png' });
});
