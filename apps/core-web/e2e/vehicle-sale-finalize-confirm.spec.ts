import { test, expect, type Page, type Route } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock';
import { expectNoPageScroll } from './utils/phone-layout';
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' };

const SALE_ID = 'sale-1';
const VEHICLE_ID = 'vehicle-1';
const confirmText = deVehicleStock.sale.confirm;

const sale = {
  id: SALE_ID,
  sale_number: 'VS-2026-0001',
  status: 'DRAFT',
  vehicle_id: VEHICLE_ID,
  customer_id: 'buyer-1',
  sale_price: 24990,
  contract_concluded_at: null,
  handed_over_at: null,
  buyer_is_consumer: true,
  gewaehrleistung_shortened_negotiated: false,
  gewaehrleistung_note: null,
  garantie_months: null,
  garantie_terms: null,
  trade_in_purchase: null,
  customer: { id: 'buyer-1', type: 'PRIVATE', first_name: 'Susi', last_name: 'Sorglos', email: null },
};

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
  first_registration_date: null,
  reserved_for_customer_id: null,
  location_id: null,
  key_number: null,
  registration_certificate_no: null,
  ledger_entries: [],
  purchases: [],
  sales: [],
  workshop_orders: [],
};

async function fulfillJson(route: Route, body: unknown) {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function mockSale(page: Page, finalizeRequests: string[]) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => fulfillJson(route, stockVehicle));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/finalize`), (route) => {
    finalizeRequests.push(route.request().method());
    return fulfillJson(route, { ...sale, status: 'INVOICED', invoice: { id: 'invoice-1', invoice_number: 'RE-1' } });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}`), (route) => fulfillJson(route, sale));
}

for (const viewport of [{ name: 'desktop', width: 1280, height: 800 }, { name: '375', width: 375, height: 800 }]) {
  test.describe(`Vehicle sale invoice confirmation (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('shows the summary with warnings and sends no finalize request on cancel', async ({ page }, testInfo) => {
      const corePage = new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle);
      const finalizeRequests: string[] = [];
      await mockSale(page, finalizeRequests);
      await corePage.navigate(`/vehicle-stock/sales/${SALE_ID}`);

      await page.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice }).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toContainText(confirmText.title);
      await expect(dialog).toContainText('Susi Sorglos');
      await expect(dialog).toContainText(confirmText.missingHandover);
      await expect(dialog).toContainText(confirmText.missingFirstRegistration);
      await expect(dialog).toContainText(confirmText.irreversible);
      await expectNoPageScroll(page);
      await testInfo.attach(`finalize-confirm-dialog-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });

      await dialog.getByRole('button', { name: 'Abbrechen' }).click();
      await expect(dialog).toBeHidden();
      expect(finalizeRequests).toEqual([]);
      await testInfo.attach(`finalize-confirm-cancelled-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('calls finalize only after confirming', async ({ page }) => {
      const corePage = new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle);
      const finalizeRequests: string[] = [];
      await mockSale(page, finalizeRequests);
      await corePage.navigate(`/vehicle-stock/sales/${SALE_ID}`);

      await page.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice }).click();
      expect(finalizeRequests).toEqual([]);
      const request = page.waitForRequest((req) => req.url().includes(`/api/vehicle-sales/${SALE_ID}/finalize`));
      await page.getByRole('alertdialog').getByRole('button', { name: confirmText.confirmLabel }).click();
      await request;
      expect(finalizeRequests).toEqual(['POST']);
    });
  });
}
