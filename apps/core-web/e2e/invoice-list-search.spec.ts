import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_COMMON } from './helpers/de-common';
import { DE_SALES } from './helpers/de-sales';
import { mockCursorList } from './utils/cursor-list-mock';

/**
 * AUT-1590: the invoice search also finds plate, origin order number and gross amount.
 * The customer sort uses the unpaged list, so the browser filters the mocked rows; the cursor request carries the term.
 */
const customer = { id: 'cust-1', type: 'COMPANY', company_name: 'Moser Gerhard', first_name: 'Gerhard', last_name: 'Moser' };
const baseRow = {
  status: 'FINALIZED',
  customer_id: 'cust-1',
  customer,
  date: '2026-03-01T10:00:00.000Z',
  due_date: '2026-03-15T10:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  items: [],
};
const invoiceRows = [
  { ...baseRow, id: 'inv-6', invoice_number: 'RE-2026-0006', total_gross: '120.00', sales_order: { order_number: 'SO-2026-6' }, vehicle: { id: 'veh-1', plate: 'W-12345AB' } },
  { ...baseRow, id: 'inv-7', invoice_number: 'RE-2026-0007', total_gross: '1068.00', workshop_order: { order_number: 'WO-2026-0006' }, vehicle: null },
  { ...baseRow, id: 'inv-8', invoice_number: 'RE-2026-0008', total_gross: '55.00' },
];

async function openSearch(page: Page, search: string) {
  await mockCursorList(page, { path: '/api/sales/invoices', rows: invoiceRows, unpaged: 'array' });
  await new AutoCorePage(page, DE_SALES.invoices.list.newInvoice).navigate(
    `/sales/invoices?sortField=customer&sortDirection=asc&search=${encodeURIComponent(search)}`,
  );
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

test.describe('Invoice list search (AUT-1590)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN the search is a plate with or without hyphen THEN the invoice of the vehicle is listed (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 });
      await openSearch(page, 'w12345ab');
      await expect(page.getByText('RE-2026-0006')).toBeVisible();
      await expect(page.getByText('RE-2026-0007')).toHaveCount(0);
      await attach(page, testInfo, `invoice-search-plate-de-${width}`);
    });
  }

  test('WHEN the search is the origin order number THEN the invoice of that order is listed', async ({ page }, testInfo) => {
    await openSearch(page, 'SO-2026-6');
    await expect(page.getByText('RE-2026-0006')).toBeVisible();
    await expect(page.getByText('RE-2026-0008')).toHaveCount(0);
    await attach(page, testInfo, 'invoice-search-order-de-1280');
  });

  test('WHEN the search is 1.068,00 THEN the invoice with that gross total is listed', async ({ page }, testInfo) => {
    await openSearch(page, '1.068,00');
    await expect(page.getByText('RE-2026-0007')).toBeVisible();
    await expect(page.getByText('RE-2026-0006')).toHaveCount(0);
    await attach(page, testInfo, 'invoice-search-amount-de-1280');
  });

  test('WHEN nothing matches the search THEN the empty state is shown', async ({ page }, testInfo) => {
    await openSearch(page, 'XY-99999ZZ');
    await expect(page.getByText('RE-2026-0006')).toHaveCount(0);
    await expect(page.getByRole('cell', { name: DE_COMMON.dataTable.noResults })).toBeVisible();
    await attach(page, testInfo, 'invoice-search-empty-de-1280');
  });

  test('WHEN the default sort is used THEN the search term is sent to the cursor API', async ({ page }, testInfo) => {
    const requests = await mockCursorList(page, { path: '/api/sales/invoices', rows: invoiceRows, unpaged: 'array' });
    await new AutoCorePage(page, DE_SALES.invoices.list.newInvoice).navigate('/sales/invoices?search=1068');
    await expect(page.getByText('RE-2026-0006').or(page.getByText('RE-2026-0007')).first()).toBeVisible();
    const cursorRequest = requests.list.find((url) => url.searchParams.get('pagination') === 'cursor');
    expect(cursorRequest?.searchParams.get('search')).toBe('1068');
    await testInfo.attach('invoice-search-cursor-amount-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
