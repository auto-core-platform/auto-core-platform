import type { Page } from '@playwright/test';
import { AutoCorePage } from '../pom/AutoCorePage';
import { createMockListResponse } from './mock-factories';
import { EMPTY_PURCHASE_CONTRACT } from './purchase-contract-mock';
import { deVehicleStock } from '../../src/test/de-vehicleStock';

/** Shared setup of the vehicle purchase page specs (AUT-1689, AUT-1691). */

/** Console errors, page errors, failed requests and 4xx/5xx responses, except those `isExpected` names. */
export function watchForErrors(page: Page, isExpected: (url: string, status: number) => boolean = () => false) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('409 (Conflict)')) {
      problems.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && !isExpected(response.url(), response.status())) {
      problems.push(`${response.status()}: ${response.url()}`);
    }
  });
  return problems;
}

export function draftPurchase(
  id: string,
  fields: {
    vin: string;
    year?: number;
    make?: string;
    model?: string;
    purchase_price?: number;
    /** Any further purchase field, e.g. the registration data. */
    [field: string]: unknown;
  },
) {
  return {
    id,
    status: 'DRAFT',
    seller_type: 'VENDOR',
    vendor_id: 'vendor-1',
    customer_id: null,
    year: 2020,
    make: 'Fiat',
    model: '500',
    plate: null,
    color: null,
    mileage: null,
    purchase_price: 8000,
    vehicle_id: null,
    tax_basis: 'DEALER_MARGIN',
    ...fields,
  };
}

export const NO_LOAN = {
  value: '8000.00',
  record: null,
  declared: null,
  split: null,
  state: null,
  bank_paid_on: null,
  cancelled: false,
};

/** Sites, saved views, one vendor and the VIN pre-check (`vinInStockVehicleId` set = the VIN is dealer stock). */
export async function mockPurchaseBase(page: Page, vinInStockVehicleId: string | null = null) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '[]',
      }),
    );
  }
  // AUT-4509: every saved direct purchase reads its contract card.
  await page.route(/\/api\/vehicle-purchases\/[^/]+\/purchase-contract$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(EMPTY_PURCHASE_CONTRACT),
    }),
  );
  // AUT-4601: every saved purchase reads its open financing; the default is a car without a loan.
  await page.route(/\/api\/vehicle-purchases\/[^/]+\/loan$/, (route) =>
    route.fulfill({ json: NO_LOAN }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/vin-check'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        inStock: vinInStockVehicleId !== null,
        vehicleId: vinInStockVehicleId,
      }),
    }),
  );
  // A complete VIN also searches the Fahrzeugakte (AUT-1690); none of these specs has a known vehicle.
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([])),
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-1'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ id: 'vendor-1', name: 'Synthetic Vendor', is_active: true }),
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([{ id: 'vendor-1', name: 'Synthetic Vendor' }])),
    }),
  );
}

/** Opens the vendor picker, types the name and picks the match (AUT-1711). */
export async function pickPurchaseVendor(page: Page, name: string) {
  await page.getByRole('combobox', { name: deVehicleStock.purchase.vendor, exact: true }).click();
  await page.getByPlaceholder(deVehicleStock.purchase.vendorSearch).fill(name);
  await page.getByRole('option', { name }).click();
}

/** Fills the required purchase fields; pass `year: false` to leave the year empty. */
export async function fillPurchaseBase(page: Page, options: { year?: boolean } = {}) {
  const copy = deVehicleStock.purchase;
  await pickPurchaseVendor(page, 'Synthetic Vendor');
  await page.getByLabel(copy.vin).fill('WVWZZZ1JZXW000001');
  await page.getByLabel(copy.make).fill('Volkswagen');
  await page.getByLabel(copy.model).fill('Golf VII');
  if (options.year !== false) await page.getByLabel(new RegExp(`^${copy.year}`)).fill('2019');
  await page.getByLabel(copy.purchasePrice).fill('9000');
}
