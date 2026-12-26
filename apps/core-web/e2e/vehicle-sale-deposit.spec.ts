import { test, expect, type Page, type Route, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock';
import { expectNoPageScroll } from './utils/phone-layout';
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' };
import enVehicleStock from '../../../locales/en/vehicleStock.json' with { type: 'json' };

/** AUT-3575: the deposit of a reservation is carried into the sale and stays traceable. */
const SALE_ID = 'sale-1';
const VEHICLE_ID = 'vehicle-1';
const buyer = { id: 'cust-susi', type: 'PRIVATE', first_name: 'Susi', last_name: 'Sorglos', company_name: null, email: null };

const reservedVehicle = {
  id: VEHICLE_ID, year: 2022, make: 'Volvo', model: 'V60', vin: null, plate: null, color: null,
  stock_status: 'RESERVED', inventory_role: 'USED', mileage: null, cost_basis: 10000,
  first_registration_date: '2022-01-02', reserved_for_customer_id: buyer.id, reserved_for_customer: buyer,
  reserved_until: null, reservation_note: null, reservation_deposit: '1000.00', reserved_by: null,
  location_id: null, key_number: null, registration_certificate_no: null,
  ledger_entries: [], purchases: [], sales: [], workshop_orders: [],
  reservation_history: [
    {
      id: 'h-1', occurred_at: '2026-01-05T09:00:00.000Z', event: 'RESERVED', actor_name: 'Anna Huber',
      customer_name: 'Susi Sorglos', previous_customer_name: null, reserved_until: null, deposit: '1000.00', note: null,
    },
  ],
};

const sale = (overrides: Record<string, unknown> = {}) => ({
  id: SALE_ID, sale_number: 'VS-2026-0001', status: 'DRAFT', vehicle_id: VEHICLE_ID, customer_id: buyer.id,
  sale_price: 15000, handed_over_at: '2026-01-08T00:00:00.000Z', contract_concluded_at: '2026-01-08T00:00:00.000Z',
  buyer_is_consumer: true, gewaehrleistung_shortened_negotiated: false, gewaehrleistung_note: null,
  garantie_months: null, garantie_terms: null, trade_in_purchase: null, amount_due_preview: '15000.00',
  reservation_deposit: '1000.00', customer: buyer, ...overrides,
});

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function mockSale(page: Page, current: () => Record<string, unknown>, vehicle: Record<string, unknown>) {
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/employees']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, []));
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => json(route, vehicle));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) => json(route, {}));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) =>
    json(route, { data: [], open_count: 0 }),
  );
  await page.route(/\/api\/customers\/[^/?]+(\?.*)?$/, (route) => json(route, { ...buyer, vehicles: [], workshop_orders: [] }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
    json(route, { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}`), (route) => json(route, current()));
}

const open = (page: Page, path: string) =>
  new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(path);

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

const money = (value: string) => new RegExp(value.replace('.', '\\.'));

for (const viewport of [{ name: 'desktop', width: 1280 }, { name: '375', width: 375 }]) {
  test.describe(`Sale with a reservation deposit (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: 844 } });

    test('WHEN a reserved vehicle is sold THEN form and dialog show deposit and rest, and the sale keeps them', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
      let status = 'DRAFT';
      await mockSale(page, () => sale({ status }), reservedVehicle);
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/finalize`), (route) => {
        status = 'INVOICED';
        return json(route, { ...sale({ status }), invoice: { id: 'invoice-1', invoice_number: 'RE-1' } });
      });
      await open(page, `/vehicle-stock/sales/${SALE_ID}`);

      const notice = page.getByTestId('sale-deposit');
      await expect(notice).toContainText(money('1.000,00'));
      await expect(notice).toContainText(money('14.000,00'));
      await expect(notice).toContainText(deVehicleStock.sale.deposit.creditedOnInvoice);
      await notice.scrollIntoViewIfNeeded();
      await expectNoPageScroll(page);
      await shot(page, testInfo, `sale-deposit-form-de-${viewport.name}`);

      await page.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice }).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toContainText(money('1.000,00'));
      await expect(dialog).toContainText(money('14.000,00'));
      await expect(dialog).toContainText(deVehicleStock.sale.deposit.creditedOnInvoice);
      await shot(page, testInfo, `sale-deposit-confirm-de-${viewport.name}`);

      const finalized = page.waitForRequest((req) => req.url().includes(`/api/vehicle-sales/${SALE_ID}/finalize`));
      await dialog.getByRole('button', { name: deVehicleStock.sale.confirm.confirmLabel }).click();
      await finalized;
      await expect(page).toHaveURL(/\/sales\/invoices\/invoice-1/);

      await open(page, `/vehicle-stock/sales/${SALE_ID}`);
      await expect(notice).toContainText(money('1.000,00'));
      await expect(notice).toContainText(money('14.000,00'));
      await notice.scrollIntoViewIfNeeded();
      await shot(page, testInfo, `sale-deposit-invoiced-de-${viewport.name}`);
    });

    test('WHEN a reservation had a deposit THEN its history names the amount', async ({ page }, testInfo) => {
      await mockSale(page, () => sale(), reservedVehicle);
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
        json(route, { data: [], meta: { total: 0, page: 1, pageSize: 20, pageCount: 0 } }),
      );
      await open(page, `/vehicle-stock/${VEHICLE_ID}`);

      const history = page.getByTestId('stock-reservation-history');
      await expect(history).toContainText(money('1.000,00'));
      await history.scrollIntoViewIfNeeded();
      await expectNoPageScroll(page);
      await shot(page, testInfo, `sale-deposit-history-de-${viewport.name}`);
    });
  });
}

test('WHEN the reservation has no deposit THEN the sale shows no deposit block', async ({ page }, testInfo) => {
  await mockSale(page, () => sale({ reservation_deposit: null }), { ...reservedVehicle, reservation_deposit: null });
  await open(page, `/vehicle-stock/sales/${SALE_ID}`);

  await expect(page.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice })).toBeEnabled();
  await expect(page.getByTestId('sale-deposit')).toHaveCount(0);
  await shot(page, testInfo, 'sale-without-deposit-de-desktop');
});

test('WHEN the language is English THEN deposit and rest read in English', async ({ page }, testInfo) => {
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'));
  await mockSale(page, () => sale(), reservedVehicle);
  await page.goto(`/vehicle-stock/sales/${SALE_ID}`);

  const notice = page.getByTestId('sale-deposit');
  await expect(notice).toContainText(enVehicleStock.sale.deposit.creditedOnInvoice);
  await expect(notice).toContainText(enVehicleStock.reservation.depositLine.replace(' {{amount}}', ''));
  await shot(page, testInfo, 'sale-deposit-form-en-desktop');
});

test.describe('Cancelling a sale draft (375)', () => {
  test.use({ viewport: { width: 375, height: 844 } });

  test('WHEN a sale draft with a deposit is to be cancelled THEN the dialog names the deposit and asks for a reason', async ({ page }, testInfo) => {
    await mockSale(page, () => sale(), reservedVehicle);
    await open(page, `/vehicle-stock/sales/${SALE_ID}`);

    await page.getByRole('button', { name: deVehicleStock.sale.cancel.action }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('vehicle-sale-cancel-deposit')).toContainText(money('1.000,00'));
    await expect(dialog.getByRole('button', { name: deVehicleStock.sale.cancel.submit })).toBeDisabled();
    await expectNoPageScroll(page);
    await shot(page, testInfo, 'sale-cancel-dialog-de-375');
  });
});
