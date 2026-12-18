import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockCustomerDetailResponse } from './utils/mock-factories';
import { mockCursorList } from './utils/cursor-list-mock';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { DE_STATUS } from './helpers/de-enums';
import { expectNoPageScroll, PHONE_WIDTHS } from './utils/phone-layout';
import deCommon from '../../../locales/de/common.json' with { type: 'json' };
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' };

/** AUT-2476: minor points of the customer list and detail (counter, refresh button, order section, legacy text, 390px). */

const CUSTOMER_ID = 'cust-minor-001';

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function mockDetail(page: Page, overrides: Parameters<typeof createMockCustomerDetailResponse>[0] = {}) {
  await mockJson(page, /\/api\/tyre-sets\/by-customer\/.*/, []);
  await mockJson(
    page,
    `/api/customers/${CUSTOMER_ID}`,
    createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith', ...overrides }),
  );
  await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/activity`), {
    data: [],
    meta: { nextCursor: null, hasNextPage: false, limit: 25 },
  });
  await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/notes`), { data: [] });
  await mockJson(page, '/api/legacy-documents', { data: [], next_cursor: null });
}

const ORDERS = {
  sales_orders: [
    { id: 'so-1', order_number: 'SO-OPEN', status: 'CONFIRMED', total_amount: 100, createdAt: '2026-11-01T10:00:00.000Z' },
    { id: 'so-2', order_number: 'SO-INVOICED', status: 'INVOICED', total_amount: 50, createdAt: '2026-11-02T10:00:00.000Z' },
  ],
  workshop_orders: [
    { id: 'wo-1', order_number: 'WO-DONE', status: 'COMPLETED', createdAt: '2026-11-03T10:00:00.000Z', tasks: [] },
  ],
};

test.describe('Customer list counter after create (AUT-2476)', () => {
  test('WHEN a customer is created THEN the counter equals the number of rows', async ({ page }, testInfo) => {
    const rows = [createMockCustomer({ id: 'cust-a', first_name: 'Anna', last_name: 'Alpin' })];
    await mockJson(page, '/api/me/sites', []);
    await mockJson(page, '/api/saved-views', []);
    await mockJson(page, '/api/labor/price-groups', { data: [] });
    await mockCursorList(page, { path: '/api/customers', rows });
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const created = createMockCustomer({ id: 'cust-b', first_name: 'Petra', last_name: 'Pendler' });
      rows.push(created);
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
    });

    const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
    await corePage.navigate('/customers');
    await expect(page.getByTestId('data-table-count')).toHaveText('1 Treffer');

    await corePage.createButton.first().click();
    await page.getByLabel(DE_CUSTOMERS.dialog.firstName).fill('Petra');
    await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Pendler');
    await page.getByLabel(DE_CUSTOMERS.dialog.street, { exact: true }).fill('Hauptstraße 1');
    await page.getByLabel(DE_CUSTOMERS.dialog.zip, { exact: true }).fill('1010');
    await page.getByLabel(DE_CUSTOMERS.dialog.city, { exact: true }).fill('Wien');
    await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer, exact: true }).click();

    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByText('Pendler').first()).toBeVisible();
    // Negative: the counter never stays at "1 Treffer" while two rows are visible.
    await expect(page.getByTestId('data-table-count')).toHaveText('2 Treffer');
    await expect(page.getByRole('row').filter({ hasText: /Alpin|Pendler/ })).toHaveCount(2);
    await testInfo.attach('customer-list-counter-after-create-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

test.describe('Customer detail minor points (AUT-2476)', () => {
  // The stale-list regression (fails on base) is CustomerActivityTimeline.test.tsx; this is the visible THEN state.
  test('WHEN the Verlauf is empty THEN no "Liste aktualisieren" button appears', async ({ page }, testInfo) => {
    await mockDetail(page);
    await page.goto(`/customers/${CUSTOMER_ID}`);
    await expect(page.getByText(deCustomers.activity.empty)).toBeVisible();
    await expect(page.getByRole('button', { name: deCommon.dataTable.refreshList })).toHaveCount(0);
    await testInfo.attach('customer-activity-empty-no-refresh-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN a customer has a completed order THEN the section is "Offene Aufträge" and still lists it', async ({ page }, testInfo) => {
    await mockDetail(page, ORDERS);
    await page.goto(`/customers/${CUSTOMER_ID}?tab=orders`);
    await expect(page.getByRole('tab', { name: 'Offene Aufträge', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Aktive Aufträge' })).toHaveCount(0);
    await expect(page.getByText('WO-DONE')).toBeVisible();
    await expect(page.getByText('SO-OPEN')).toBeVisible();
    // Negative: the rename does not change which orders are listed.
    await expect(page.getByText('SO-INVOICED')).toHaveCount(0);
    await testInfo.attach('customer-open-orders-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  for (const width of PHONE_WIDTHS) {
    test(`WHEN the detail is opened at ${width}px THEN the status of each order is visible`, async ({ page }, testInfo) => {
      await mockDetail(page, ORDERS);
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/customers/${CUSTOMER_ID}?tab=orders`);
      const list = page.getByTestId('customer-orders-mobile-list');
      const items = list.getByRole('listitem');
      await expect(items).toHaveCount(2);
      for (const [number, label] of [['SO-OPEN', DE_STATUS.CONFIRMED], ['WO-DONE', DE_STATUS.COMPLETED]]) {
        const badge = items.filter({ hasText: number }).getByText(label, { exact: true });
        await expect(badge).toBeVisible();
        const box = (await badge.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      await expectNoPageScroll(page);
      await list.scrollIntoViewIfNeeded();
      await testInfo.attach(`customer-open-orders-cards-de-${width}`, { body: await list.screenshot(), contentType: 'image/png' });
    });
  }

  test('WHEN a customer has legacy open items THEN the empty history text points to them and the badge is shown', async ({ page }, testInfo) => {
    await mockDetail(page);
    await mockJson(page, `/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`, {
      count: 3,
      overdue_count: 0,
      net_open_amount: '1200.00',
      currency: 'EUR',
      as_of: '2026-11-01',
    });
    await page.goto(`/customers/${CUSTOMER_ID}?tab=history`);
    await expect(page.getByTestId('legacy-open-items-badge')).toBeVisible();
    await expect(page.getByText(deCommon.legacyHistory.emptyCustomer)).toBeVisible();
    await testInfo.attach('customer-legacy-history-empty-with-open-items-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN a customer has no legacy open items THEN the empty history text does not mention them', async ({ page }, testInfo) => {
    await mockDetail(page);
    await mockJson(page, `/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`, {
      count: 0,
      overdue_count: 0,
      net_open_amount: '0.00',
      currency: 'EUR',
      as_of: '2026-11-01',
    });
    await page.goto(`/customers/${CUSTOMER_ID}?tab=history`);
    await expect(page.getByText(deCommon.legacyHistory.empty)).toBeVisible();
    await expect(page.getByTestId('legacy-open-items-badge')).toHaveCount(0);
    await testInfo.attach('customer-legacy-history-empty-no-open-items-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
