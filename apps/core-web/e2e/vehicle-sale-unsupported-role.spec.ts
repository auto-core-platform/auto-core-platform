import { test, expect, type Page, type Route } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock';
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' };

const VEHICLE_ID = 'vehicle-demo';

const demoVehicle = {
  id: VEHICLE_ID,
  year: 2024,
  make: 'Škoda',
  model: 'Octavia',
  vin: null,
  plate: 'E12-3',
  color: null,
  stock_status: 'IN_STOCK',
  inventory_role: 'DEMO',
  mileage: null,
  cost_basis: 20000,
  first_registration_date: '2024-01-02',
  reserved_for_customer_id: null,
  reserved_for_customer: null,
  location_id: null,
  key_number: null,
  registration_certificate_no: null,
  ledger_entries: [],
  purchases: [],
  sales: [],
  workshop_orders: [],
};

async function fulfillJson(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function mockDemoVehicle(page: Page, onCreate: () => void) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => fulfillJson(route, demoVehicle));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) =>
    fulfillJson(route, { data: [], open_count: 0 }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-sales'), (route) => {
    if (route.request().method() === 'POST') onCreate();
    return fulfillJson(route, { data: [], meta: { total: 0, page: 1, pageSize: 20, pageCount: 0 } });
  });
}

for (const viewport of [{ name: 'desktop', width: 1280 }, { name: '375', width: 375 }]) {
  test.describe(`Sale of a demo vehicle (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: 844 } });

    test('direct link explains why a demo vehicle cannot be sold and does not autosave', async ({ page }, testInfo) => {
      let created = 0;
      await mockDemoVehicle(page, () => { created += 1; });
      await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/new?vehicleId=${VEHICLE_ID}`);

      await page.getByLabel(deVehicleStock.sale.salePriceGross).fill('19990');
      await expect(page.getByTestId('sale-unsupported-role')).toContainText(deVehicleStock.sale.unsupportedRole.body);
      await page.waitForTimeout(1200);
      expect(created).toBe(0);
      await expect(page.getByText(deVehicleStock.sale.saveStatus.error)).toHaveCount(0);
      await testInfo.attach(`demo-sale-unsupported-notice-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}

test('stock detail of a demo vehicle disables "Verkaufen" with the reason', async ({ page }, testInfo) => {
  await mockDemoVehicle(page, () => undefined);
  await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/${VEHICLE_ID}`);

  const sell = page.getByRole('button', { name: deVehicleStock.stockDetail.sell });
  await expect(sell).toBeDisabled();
  await testInfo.attach('demo-detail-sell-disabled-de-desktop', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
});
