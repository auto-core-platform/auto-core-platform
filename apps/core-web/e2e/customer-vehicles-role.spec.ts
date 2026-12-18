import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse } from './utils/mock-factories';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { trackErrors } from './utils/track-errors';
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents';

test.beforeEach(async ({ page }) => { await mockNoLegacyDocuments(page); });

const CUSTOMER_ID = 'cust-vehicles-role';
const VEHICLE = { id: 'veh-role-1', make: 'Audi', model: 'A3', plate: 'W-123UA', vin: 'WAUZZZ8V1KA123456' };
const OPEN_VEHICLE = new RegExp(`Fahrzeug ${VEHICLE.make} ${VEHICLE.model} öffnen`);

async function openVehiclesTabAs(page: Page, role: 'ACCOUNTING' | 'SALES') {
  await ensureDefaultScopeContextHandshake(page);
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role);
  for (const path of ['/api/me/sites', '/api/saved-views', `/api/customers/${CUSTOMER_ID}/notes`]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
  }
  const emptySummaries: Array<[string, object]> = [
    [`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`, { count: 0 }],
    ['/api/finance/receivables/summary', { invoiceCount: 0 }],
  ];
  for (const [path, body] of emptySummaries) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
    );
  }
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
    route.fulfill({
      json: createMockCustomerDetailResponse({
        id: CUSTOMER_ID,
        vehicles: [{ ...VEHICLE, year: 2020 }],
        vehicle_parties: [
          {
            id: 'party-role-1',
            vehicle_id: VEHICLE.id,
            role: 'OWNER',
            valid_from: '2026-01-01',
            valid_to: null,
            source: 'MANUAL',
            is_active: true,
            vehicle: VEHICLE,
          },
        ],
      }),
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
    route.fulfill({ json: { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } } }),
  );
  await page.goto(`/customers/${CUSTOMER_ID}?tab=vehicles`);
  await expect(page.getByText(`${VEHICLE.make} ${VEHICLE.model}`).first()).toBeVisible();
}

test.describe('Customer vehicle rows by role (AUT-2363)', () => {
  for (const [label, size] of [['1280', { width: 1280, height: 800 }], ['375', { width: 375, height: 800 }]] as const) {
    test(`ACCOUNTING sees vehicle rows as plain display at ${label}px`, async ({ page }, testInfo) => {
      await page.setViewportSize(size);
      const errors = trackErrors(page);
      await openVehiclesTabAs(page, 'ACCOUNTING');
      await expect(page.getByRole('button', { name: OPEN_VEHICLE })).toHaveCount(0);
      await expect(page.getByRole('link', { name: OPEN_VEHICLE })).toHaveCount(0);
      expect(errors).toEqual([]);
      const list = size.width === 375 ? page.getByTestId('customer-vehicles-mobile-list') : page.getByRole('table');
      await expect(list).toBeVisible();
      await expect(list).toContainText('Audi A3');
      await list.scrollIntoViewIfNeeded();
      await testInfo.attach(`customer-vehicles-accounting-plain-de-${label}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('SALES still opens a vehicle from the customer page', async ({ page }, testInfo) => {
    await openVehiclesTabAs(page, 'SALES');
    const row = page.getByRole('button', { name: OPEN_VEHICLE });
    await expect(row).toBeVisible();
    await testInfo.attach('customer-vehicles-sales-clickable-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/vehicles/${VEHICLE.id}$`));
  });
});
