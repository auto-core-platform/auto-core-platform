import { expect, test } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { draftPurchase, mockPurchaseBase } from './utils/vehicle-purchase-mocks';
import { mockScopeContextHandshake } from './utils/scope-context-handshake';
import { pageOverflow } from './utils/phone-layout';
import { deVehicleStock } from '../src/test/de-vehicleStock';

/** AUT-4601: the open financing of a bought car on the purchase page. */
const de = deVehicleStock.loan;

const loan = {
  value: '15000.00',
  record: {
    bank: 'Raiffeisen Autofinanzierung Niederösterreich-Wien',
    contract_number: 'KFZ-2030-000123456789',
    amount: '11000.00',
    valid_until: '2030-03-31',
    letter_filename: 'abloeseschreiben.pdf',
    papers_received_on: null,
    amounts: [
      { amount: '10915.00', valid_until: null, recorded_at: '2030-01-10T10:00:00.000Z' },
      { amount: '11000.00', valid_until: null, recorded_at: '2030-02-10T10:00:00.000Z' },
    ],
  },
  declared: null,
  split: { bank_amount: '11000.00', customer_share: '4000.00', customer_owes: '0.00' },
  state: 'AMOUNT_KNOWN',
  bank_paid_on: null,
  cancelled: false,
};

test('WHEN a bought car has a loan THEN the split and its actions fit a 375px phone', async ({ page }) => {
  // Tall enough that the whole section shows between the fixed header and the bottom bar.
  await page.setViewportSize({ width: 375, height: 1400 });
  await mockScopeContextHandshake(page);
  await mockPurchaseBase(page);
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/p1'), (route) =>
    route.fulfill({
      json: draftPurchase('p1', {
        vin: 'WVWZZZ1JZXW000001',
        purchase_price: 15000,
        status: 'RECEIVED',
        purchase_number: 'VP-0001',
        vehicle_id: 'veh-1',
      }),
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/p1/reversal'), (route) =>
    route.fulfill({ json: { purchaseId: 'p1', status: 'RECEIVED', eligible: true, blockedCode: null } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/p1/loan'), (route) =>
    route.fulfill({ json: loan }),
  );
  await page.goto('/vehicle-stock/purchases/p1');

  const section = page.getByRole('region', { name: de.title });
  await expect(section.getByText(de.split.customer)).toBeVisible();
  await expect(section.getByRole('button', { name: de.save })).toBeEnabled();
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  await section.scrollIntoViewIfNeeded();
  await test.info().attach('aut4601-purchase-loan-de-375', {
    body: await section.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  });
});
