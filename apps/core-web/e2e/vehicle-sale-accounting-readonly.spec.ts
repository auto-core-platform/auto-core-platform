import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' };

const SALE_ID = 'sale-aut-2355';
const VEHICLE_ID = 'vehicle-aut-2355';
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

function sale(status: 'DRAFT' | 'INVOICED') {
  return {
    id: SALE_ID,
    sale_number: 'VK-2026-0001',
    status,
    vehicle_id: VEHICLE_ID,
    customer_id: 'cust-1',
    sale_price: '12000.00',
    buyer_is_consumer: true,
    cost_basis_preview: '10000.00',
    customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Example', last_name: 'Buyer', email: null },
    vehicle: {
      id: VEHICLE_ID,
      year: 2019,
      make: 'Skoda',
      model: 'Octavia',
      vin: 'TMBJJ7NE0K0000000',
      plate: null,
      color: null,
      mileage: 80000,
      inventory_role: 'USED',
      stock_status: 'IN_STOCK',
      first_registration_date: '2019-05-01',
    },
    invoice: status === 'INVOICED' ? { id: 'inv-1', invoice_number: 'RE-2026-0001', tax_mode: 'MARGIN' } : undefined,
  };
}

test.describe('Vehicle sale as ACCOUNTING (AUT-2355)', () => {
  for (const status of ['DRAFT', 'INVOICED'] as const) {
    test(`${status} sale shows the vehicle, is read-only and never calls the stock endpoint`, async ({ page }, testInfo) => {
      const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page);
      const writes: string[] = [];
      const stockCalls: string[] = [];
      const listingCalls: string[] = [];
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) => {
        listingCalls.push(route.request().url());
        return route.fulfill(json({ code: 'HTTP_403' }, 403));
      });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}`), (route) => {
        if (route.request().method() !== 'GET') writes.push(route.request().method());
        return route.fulfill(json(sale(status)));
      });
      // AUT-4602: an invoiced sale asks whether a trade-in was agreed anew or taken out; this one never had one.
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/trade-in-value`), (route) =>
        route.fulfill(json({ sale_status: status, blocked_code: null, invoice_number: null, open_amount: null, trade_in: null, revaluations: [] })),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => {
        stockCalls.push(route.request().url());
        return route.fulfill(json({ code: 'HTTP_403' }, 403));
      });
      const employeeCalls: string[] = [];
      await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) => {
        employeeCalls.push(route.request().url());
        return route.fulfill(json({ code: 'HTTP_403' }, 403));
      });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) =>
        route.fulfill(json({ data: [], open_count: 0 })),
      );

      await page.goto(`/vehicle-stock/sales/${SALE_ID}`);
      await expect(page.getByText('2019 Skoda Octavia', { exact: false }).first()).toBeVisible();
      await expect(page.getByText('TMBJJ7NE0K0000000')).toBeVisible();
      await expect(page.getByLabel(deVehicleStock.sale.salePriceGross)).toBeDisabled();
      await expect(page.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice })).toHaveCount(0);
      await testInfo.attach(`aut-2355-sale-${status.toLowerCase()}-accounting-readonly-de`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      if (status === 'INVOICED') {
        await page.getByRole('button', { name: deVehicleStock.sale.backToInvoiceAria }).click();
        await expect(page).toHaveURL(/\/sales\/invoices\/inv-1$/);
      }
      expect(stockCalls).toEqual([]);
      expect(listingCalls).toEqual([]);
      expect(employeeCalls).toEqual([]);
      await expect(page.getByText(/novaPreview\./)).toHaveCount(0);
      await expect(page.getByLabel('NoVA-Netto-Preis')).toHaveCount(0);
      expect(writes).toEqual([]);
      expect(failedResponses, 'failed API responses').toEqual([]);
      expect(consoleErrors, 'console errors').toEqual([]);
    });
  }

  test('purchase and new-sale forms show no access instead of a form', async ({ page }, testInfo) => {
    await mockAccountingReadinessPage(page);
    for (const path of ['/vehicle-stock/purchases/new', '/vehicle-stock/sales/new']) {
      await page.goto(path);
      await expect(page.getByRole('status')).toBeVisible();
      await expect(page.locator('form, input[type="number"]')).toHaveCount(0);
      await testInfo.attach(`aut-2355-no-access-${path.includes('purchases') ? 'purchase' : 'sale'}-new-de`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    }
  });
});

test.describe('Vehicle forms as SALES (AUT-2355)', () => {
  for (const path of ['/vehicle-stock/purchases/new', '/vehicle-stock/sales/new']) {
    test(`SALES still sees the form on ${path}`, async ({ page }, testInfo) => {
      await mockAccountingReadinessPage(page);
      await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'));
      await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
        route.fulfill(
          json({
            userId: 'user-sales',
            email: 'sales@example.com',
            tenantId: 'tenant-1',
            activeRole: 'SALES',
            activeSiteId: 'site-1',
            defaultLocale: 'de',
            preferredLocale: null,
            customFieldsEnabled: false,
            memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: 'SALES' }],
          }),
        ),
      );
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('input').first()).toBeVisible();
      await testInfo.attach(`aut-2355-sales-form-${path.includes('purchases') ? 'purchase' : 'sale'}-new-de`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }
});
