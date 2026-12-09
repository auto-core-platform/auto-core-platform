import { test, expect, type Page } from '@playwright/test';
import { DE_FINANCE } from './helpers/de-finance';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockCursorList } from './utils/cursor-list-mock';
import { expectNoPageScroll } from './utils/phone-layout';
import { createMockPurchaseOrder, createMockVendor } from './utils/mock-factories';

const DELIVERY = DE_FINANCE.purchaseOrders.delivery;
const OVERDUE_LABEL = 'Überfällig';

/** Calendar day relative to today in UTC, the cut-off the API and the list marker use. */
const dayFromToday = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const asApiDate = (day: string) => `${day}T00:00:00.000Z`;
const deDate = (day: string) => day.split('-').reverse().join('.');

const vendor = createMockVendor({ id: 'vendor-d1', name: 'Nordteile' });
const overdue = createMockPurchaseOrder({
  id: 'po-overdue',
  order_number: 'PO-2026-0101',
  status: 'SENT',
  vendor,
  expected_delivery_date: asApiDate(dayFromToday(-1)),
  sent_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
});
const onTime = createMockPurchaseOrder({
  id: 'po-ontime',
  order_number: 'PO-2026-0102',
  status: 'PARTIAL',
  vendor,
  expected_delivery_date: asApiDate(dayFromToday(5)),
});
const noDate = createMockPurchaseOrder({ id: 'po-nodate', order_number: 'PO-2026-0103', status: 'DRAFT', vendor });

const isOverdue = (row: { status: string; expected_delivery_date?: string | null }) =>
  ['SENT', 'PARTIAL'].includes(row.status) && Boolean(row.expected_delivery_date) && (row.expected_delivery_date as string).slice(0, 10) < dayFromToday(0);

const filterRows = <T extends { status: string; expected_delivery_date?: string | null }>(rows: T[], params: URLSearchParams) =>
  params.get('status') === 'OVERDUE' ? rows.filter(isOverdue) : rows;

test.describe('AUT-1567: purchase order delivery date', () => {
  test('WHEN a sent order is past its delivery day THEN the list marks it overdue and shows the date', async ({ page }, testInfo) => {
    await mockCursorList(page, { path: '/api/purchase-orders', rows: [overdue, onTime, noDate], filterRows });
    await page.goto('/purchase-orders');

    const row = page.getByRole('row').filter({ hasText: overdue.order_number });
    await expect(page.getByRole('columnheader', { name: DE_FINANCE.columns.deliveryDate })).toBeVisible();
    await expect(row.getByText(deDate(dayFromToday(-1)))).toBeVisible();
    await expect(row.getByText(OVERDUE_LABEL, { exact: true })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: onTime.order_number }).getByText(OVERDUE_LABEL)).toHaveCount(0);
    await testInfo.attach('purchase-order-list-overdue-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the list is opened on a phone THEN the overdue marker is visible without page scroll', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockCursorList(page, { path: '/api/purchase-orders', rows: [overdue, onTime], filterRows });
    await page.goto('/purchase-orders');

    const card = page.locator('li[data-table-row="true"]').filter({ hasText: overdue.order_number });
    await expect(card.getByText(OVERDUE_LABEL, { exact: true })).toBeInViewport({ ratio: 1 });
    await expectNoPageScroll(page);
    await testInfo.attach('purchase-order-list-overdue-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the overdue filter is applied THEN only overdue orders remain and the chip removes the filter', async ({ page }, testInfo) => {
    const requests = await mockCursorList(page, { path: '/api/purchase-orders', rows: [overdue, onTime, noDate], filterRows });
    await page.goto('/purchase-orders');
    await expect(page.getByText(onTime.order_number)).toBeVisible();

    await page.getByTestId('purchase-order-overdue-filter').click();
    await expect(page.getByText(onTime.order_number)).toHaveCount(0);
    await expect(page.getByText(overdue.order_number)).toBeVisible();
    await expect(page.getByTestId('status-filter-chip-OVERDUE')).toBeVisible();
    expect(requests.list.some((url) => url.searchParams.get('status') === 'OVERDUE')).toBe(true);
    await testInfo.attach('purchase-order-list-overdue-filter-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await page.getByTestId('status-filter-chip-OVERDUE').click();
    await expect(page.getByText(onTime.order_number)).toBeVisible();
  });

  test('WHEN no order is overdue THEN the filtered list shows the empty state', async ({ page }, testInfo) => {
    await mockCursorList(page, { path: '/api/purchase-orders', rows: [onTime, noDate], filterRows });
    await page.goto('/purchase-orders');
    await page.getByTestId('purchase-order-overdue-filter').click();

    await expect(page.getByText(onTime.order_number)).toHaveCount(0);
    await expect(page.getByTestId('status-filter-chip-OVERDUE')).toBeVisible();
    await testInfo.attach('purchase-order-list-overdue-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  async function openDetail(page: Page, initial: typeof overdue, patchStatus = 200) {
    let current = initial;
    const patches: unknown[] = [];
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${initial.id}`), async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = JSON.parse(route.request().postData() || '{}');
        patches.push(body);
        if (patchStatus !== 200) {
          await route.fulfill({ status: patchStatus, contentType: 'application/json', body: '{}' });
          return;
        }
        current = { ...current, expected_delivery_date: body.expectedDeliveryDate ? asApiDate(body.expectedDeliveryDate) : null };
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) });
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}/unbilled-receipts`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.goto(`/purchase-orders/${initial.id}`);
    await expect(page.getByRole('heading', { name: initial.order_number, exact: true })).toBeVisible();
    return patches;
  }

  test('WHEN an overdue order is opened THEN the detail shows the sent date, delivery date and marker', async ({ page }, testInfo) => {
    await openDetail(page, overdue);
    await expect(page.getByTestId('purchase-order-sent-at')).not.toHaveText(DELIVERY.notSent);
    await expect(page.getByLabel(DELIVERY.date)).toHaveValue(dayFromToday(-1));
    await expect(page.getByText(OVERDUE_LABEL, { exact: true }).first()).toBeVisible();
    await testInfo.attach('purchase-order-detail-overdue-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN a new delivery day is picked THEN it is saved and the overdue marker disappears', async ({ page }, testInfo) => {
    const patches = await openDetail(page, overdue);
    const next = dayFromToday(7);
    await page.setViewportSize({ width: 375, height: 812 });
    await expectNoPageScroll(page);
    await page.getByLabel(DELIVERY.date).fill(next);

    await expect(page.getByText(DELIVERY.saved)).toBeVisible();
    expect(patches).toEqual([{ expectedDeliveryDate: next }]);
    await expect(page.getByText(OVERDUE_LABEL, { exact: true })).toHaveCount(0);
    await testInfo.attach('purchase-order-detail-date-saved-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN saving the delivery day fails THEN an error is shown and the old date stays', async ({ page }, testInfo) => {
    await openDetail(page, overdue, 500);
    await page.getByLabel(DELIVERY.date).fill(dayFromToday(7));

    await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible();
    await expect(page.getByLabel(DELIVERY.date)).toHaveValue(dayFromToday(-1));
    await testInfo.attach('purchase-order-detail-date-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN a draft order is opened THEN the sent date reads not sent yet', async ({ page }, testInfo) => {
    await openDetail(page, noDate as typeof overdue);
    await expect(page.getByTestId('purchase-order-sent-at')).toHaveText(DELIVERY.notSent);
    await testInfo.attach('purchase-order-detail-draft-not-sent-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
