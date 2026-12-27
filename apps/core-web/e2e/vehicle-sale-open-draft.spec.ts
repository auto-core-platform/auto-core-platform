import { expect, test, type Page } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock';
import { mockVehicleNovaStatus } from './helpers/vehicle-nova-status-mock';
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' };

const draft = {
  id: 'sale-1',
  sale_number: 'VS-2026-0007',
  status: 'DRAFT',
  customer: { first_name: 'Max', last_name: 'Mustermann', company_name: null },
};

const vehicle = {
  id: 'vehicle-1',
  year: 2022,
  make: 'Volvo',
  model: 'V60',
  vin: null,
  plate: null,
  color: null,
  stock_status: 'IN_STOCK',
  inventory_role: 'USED',
  mileage: null,
  cost_basis: 10000,
  first_registration_date: '2022-01-02',
  reserved_for_customer_id: null,
  location_id: null,
  key_number: null,
  registration_certificate_no: null,
  ledger_entries: [],
  purchases: [],
  sales: [draft],
  workshop_orders: [],
};

const sale = {
  ...draft,
  vehicle_id: vehicle.id,
  customer_id: 'cust-max',
  customer: { id: 'cust-max', type: 'PRIVATE', ...draft.customer },
  sale_price: 12000,
  lines: [],
};

/** The sections of the vehicle and sale pages this flow is not about. */
async function mockSidePanels(page: Page) {
  const empty = { data: [], meta: { total: 0, page: 1, pageSize: 20, pageCount: 0 } };
  for (const [path, json] of [
    ['/api/employees', empty],
    ['/api/workshop/orders', empty],
    [`/api/vehicle-stock/${vehicle.id}/listing`, {}],
    [`/api/vehicles/${vehicle.id}/parties`, []],
    ['/api/customers/cust-max', sale.customer],
  ] as const) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json }));
  }
  await mockVehicleNovaStatus(page, vehicle.id);
}

test.use({ viewport: { width: 375, height: 844 } });

test('finds an open sale draft from the list and discards it', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
  let stored: Record<string, unknown> = sale;
  await mockSidePanels(page);
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), (route) =>
    route.fulfill({
      json: {
        data: [{ ...vehicle, open_sale: { id: draft.id, sale_number: draft.sale_number, customer_name: 'Max Mustermann' } }],
        meta: { total: 1, page: 1, limit: 10, pageCount: 1 },
      },
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${vehicle.id}`), (route) => route.fulfill({ json: vehicle }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/notices`), (route) =>
    route.fulfill({ json: { data: [], open_count: 0 } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${draft.id}`), (route) => route.fulfill({ json: stored }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${draft.id}/cancel`), (route) => {
    stored = { ...sale, status: 'CANCELLED', cancel_reason: 'Kein Interesse', cancelled_at: new Date().toISOString() };
    return route.fulfill({ status: 201, json: stored });
  });

  await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate('/vehicle-stock');
  await expect(page.getByTestId('stock-sale-draft-badge')).toBeVisible();
  await page.getByText('Volvo V60').click();
  await page.getByRole('link', { name: 'Verkaufsentwurf VS-2026-0007 für Max Mustermann' }).click();
  await page.getByRole('button', { name: deVehicleStock.sale.cancel.action }).click();
  await page.getByLabel(deVehicleStock.sale.cancel.reasonLabel).fill('Kein Interesse');
  await page.getByRole('button', { name: deVehicleStock.sale.cancel.submit, exact: true }).click();

  await expect(page.getByTestId('vehicle-sale-cancelled')).toContainText('Kein Interesse');
  await testInfo.attach('sale-draft-discarded-de-375', { body: await page.screenshot(), contentType: 'image/png' });
});

test('asks before a second draft of the same car', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
  await mockSidePanels(page);
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${vehicle.id}`), (route) => route.fulfill({ json: vehicle }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/notices`), (route) =>
    route.fulfill({ json: { data: [], open_count: 0 } }),
  );

  await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/new?vehicleId=${vehicle.id}`);

  const dialog = page.getByTestId('vehicle-sale-second-draft');
  await expect(dialog).toContainText('VS-2026-0007');
  await expect.poll(async () => (await dialog.getByRole('link').boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await testInfo.attach('sale-second-draft-question-de-375', { body: await page.screenshot(), contentType: 'image/png' });
});
