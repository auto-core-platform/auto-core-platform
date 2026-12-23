import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { trackErrors } from './utils/track-errors';
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { expectNoPageScroll } from './utils/phone-layout';

/**
 * AUT-2814: the customer detail lists every open order and names the invoice total.
 * The API is mocked: the history page holds 20 invoiced orders, the open WO-2026-0007 is older.
 */

const CUSTOMER_ID = 'cust-open-orders-001';
const INVOICE_TOTAL = 34;

const invoiceRows = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `inv-${from + i}`,
    invoice_number: `RE-2026-${String(from + i).padStart(4, '0')}`,
    status: 'PAID',
    date: '2026-04-01T10:00:00.000Z',
    total_gross: '100',
  }));

const meta = (page: number, hasMore: boolean) => ({
  page,
  pageSize: 20,
  totalCount: INVOICE_TOTAL,
  pageCount: 2,
  hasMore,
});

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function mockDetail(page: Page, openWorkshopOrders: unknown[]) {
  await mockNoLegacyDocuments(page);
  await ensureDefaultScopeContextHandshake(page);
  // Shell calls this flow does not care about answer empty, so the error check only sees real failures.
  for (const path of ['/api/me/sites', '/api/saved-views', `/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`, `/api/customers/${CUSTOMER_ID}/notes`]) {
    await mockJson(page, path, []);
  }
  await mockJson(page, '/api/finance/receivables/summary', { totalOutstanding: '0.00', totalOverdue: '0.00', invoiceCount: 0 });
  await mockJson(page, /\/api\/finance\/receivables(\?.*)?$/, { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 50 } });
  await mockJson(page, /\/api\/tyre-sets\/by-customer\/.*/, []);
  await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/activity`), {
    data: [],
    meta: { nextCursor: null, hasNextPage: false, limit: 25 },
  });
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}(\\?.*)?$`)), (route) => {
    const historyPage = new URL(route.request().url()).searchParams.get('historyPage');
    const second = historyPage === '2';
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Leonie', last_name: 'Leitner' }),
        workshop_orders: [
          { id: 'wo-65', order_number: 'WO-2026-0065', status: 'INVOICED', createdAt: '2026-11-03T10:00:00.000Z', tasks: [] },
        ],
        open_workshop_orders: openWorkshopOrders,
        sales_orders: Array.from({ length: 20 }, (_, i) => ({
          id: `so-new-${i}`,
          order_number: `SO-2026-${String(100 + i)}`,
          status: 'INVOICED',
          total_amount: 10,
          createdAt: '2026-11-10T10:00:00.000Z',
        })),
        open_sales_orders: openWorkshopOrders.length ? [OLD_OPEN_SALES_ORDER] : [],
        invoices: second ? invoiceRows(21, INVOICE_TOTAL - 20) : invoiceRows(1, 20),
        invoices_meta: meta(second ? 2 : 1, !second),
      }),
    });
  });
}

const OLD_OPEN_SALES_ORDER = {
  id: 'so-3',
  order_number: 'SO-2026-0003',
  status: 'CONFIRMED',
  total_amount: 250,
  createdAt: '2026-01-02T10:00:00.000Z',
};

const OLD_OPEN_ORDER = {
  id: 'wo-7',
  order_number: 'WO-2026-0007',
  status: 'INTAKE',
  createdAt: '2026-01-05T10:00:00.000Z',
  tasks: [],
};

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Customer detail history (AUT-2814) ${viewport.width}px`, () => {
    test.use({ viewport });

    test('WHEN the customer has more than 20 newer orders THEN the older open order is listed', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockDetail(page, [OLD_OPEN_ORDER]);
      await page.goto(`/customers/${CUSTOMER_ID}?tab=orders`);

      await expect(page.getByText('WO-2026-0007')).toBeVisible();
      await expect(page.getByText('SO-2026-0003')).toBeVisible();
      await expect(page.getByText('SO-2026-0100')).toHaveCount(0);
      // Negative: the invoiced order of the history page is not an open order.
      await expect(page.getByText('WO-2026-0065')).toHaveCount(0);
      await expectNoPageScroll(page);
      await testInfo.attach(`customer-open-order-older-than-20-de-${viewport.width}`, {
        body: await page.getByRole('tabpanel').screenshot(),
        contentType: 'image/png',
      });
      expect(errors).toEqual([]);
    });

    test('WHEN there is no open order THEN the empty state shows', async ({ page }, testInfo) => {
      await mockDetail(page, []);
      await page.goto(`/customers/${CUSTOMER_ID}?tab=orders`);

      await expect(page.getByText(DE_CUSTOMERS.detail.tables.noActiveOrders)).toBeVisible();
      await testInfo.attach(`customer-open-orders-empty-de-${viewport.width}`, {
        body: await page.getByRole('tabpanel').screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the invoice history has 34 entries THEN it names the total and loads more', async ({ page }, testInfo) => {
      await mockDetail(page, []);
      await page.goto(`/customers/${CUSTOMER_ID}?tab=invoices`);

      const counter = page.getByTestId('customer-invoices-count');
      await expect(counter).toHaveText('20 von 34 Rechnungen');
      const loadMore = page.getByRole('button', { name: DE_CUSTOMERS.detail.tables.invoicesLoadMore });
      await loadMore.scrollIntoViewIfNeeded();
      expect((await loadMore.boundingBox())!.height).toBeGreaterThanOrEqual(viewport.width < 640 ? 44 : 36);
      await testInfo.attach(`customer-invoices-20-of-34-de-${viewport.width}`, {
        body: await page.getByRole('tabpanel').screenshot(),
        contentType: 'image/png',
      });

      await loadMore.click();
      await expect(counter).toHaveText('34 von 34 Rechnungen');
      await expect(page.getByText('RE-2026-0034')).toBeVisible();
      await expect(loadMore).toHaveCount(0);
      await testInfo.attach(`customer-invoices-34-of-34-de-${viewport.width}`, {
        body: await page.getByRole('tabpanel').screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
