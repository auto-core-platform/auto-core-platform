import type { Page, Response } from '@playwright/test';
import { AutoCorePage } from './../pom/AutoCorePage';
import { createMockListResponse } from './mock-factories';
import { deVehicleStock } from '../../src/test/de-vehicleStock';

/** Draft purchase factory for one purchase id; `overrides` replace any field. */
export function createPurchaseMocks(purchaseId: string) {
  return {
    purchaseUrl: `/api/vehicle-purchases/${purchaseId}`,
    draftPurchase: (overrides: Record<string, unknown> = {}) => ({
      id: purchaseId,
      status: 'DRAFT',
      seller_type: 'VENDOR',
      vendor_id: 'vendor-1',
      customer_id: null,
      vin: 'VWZZZ12345678901',
      make: 'Volkswagen',
      model: 'Golf VII',
      year: 2019,
      plate: null,
      color: null,
      mileage: null,
      purchase_price: 9000,
      vehicle_id: null,
      first_registration_date: null,
      fuel_type: null,
      power_kw: null,
      registration_certificate_no: null,
      key_number: null,
      ...overrides,
    }),
  };
}

/** Console errors, page errors and failed or 4xx/5xx responses; `isExpected` whitelists known responses. */
export function watchForErrors(
  page: Page,
  options: { isExpected?: (response: Response) => boolean; ignoreConsole?: string } = {},
) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !(options.ignoreConsole && message.text().includes(options.ignoreConsole))) {
      problems.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && !options.isExpected?.(response)) {
      problems.push(`${response.status()}: ${response.url()}`);
    }
  });
  return problems;
}

export async function mockPurchaseBase(page: Page) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([{ id: 'vendor-1', name: 'Synthetic Vendor' }])),
    }),
  );
}

/** Fills every required purchase field except the ones named in `skip`. */
export async function fillPurchaseBase(page: Page, skip: Array<'year'> = []) {
  const copy = deVehicleStock.purchase;
  await page.locator('select').filter({ hasText: copy.selectVendor }).selectOption({ label: 'Synthetic Vendor' });
  await page.getByLabel(copy.vin).fill('VWZZZ12345678901');
  await page.getByLabel(copy.make).fill('Volkswagen');
  await page.getByLabel(copy.model).fill('Golf VII');
  if (!skip.includes('year')) await page.getByLabel(new RegExp(`^${copy.year}`)).fill('2019');
  await page.getByLabel(copy.purchasePrice).fill('9000');
}
