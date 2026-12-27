import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_COMMON } from './helpers/de-common';
import { DE_SALES } from './helpers/de-sales';
import { mockCursorList } from './utils/cursor-list-mock';

/**
 * AUT-1590: the invoice search also finds plate, origin order number and gross amount.
 * The API searches, for the unpaged list (customer sort) and the cursor list alike (AUT-3331); the matching itself is
 * covered by `apps/core-api/test/invoice-list-search.e2e-spec.ts`. The mock answers each term as the API does.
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

const API_MATCHES: Record<string, string[]> = {
  w12345ab: ['inv-6'],
  'W-12345AB': ['inv-6'],
  'SO-2026-6': ['inv-6'],
  'WO-2026-0006': ['inv-7'],
  '1.068,00': ['inv-7'],
  'XY-99999ZZ': [],
};

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
function watchForErrors(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

async function mockShellRequests(page: Page) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
  }
  // An empty result asks for "Meinten Sie"; there is no similar customer here.
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ contentType: 'application/x-ndjson', body: '' }),
  );
}

async function openSearch(page: Page, search: string) {
  const problems = watchForErrors(page);
  await mockShellRequests(page);
  await mockCursorList(page, {
    path: '/api/sales/invoices',
    rows: invoiceRows,
    unpaged: 'array',
    filterRows: (rows, params) => {
      const term = params.get('search');
      return term === null ? rows : rows.filter((row) => API_MATCHES[term]?.includes(row.id));
    },
  });
  await new AutoCorePage(page, DE_SALES.invoices.list.newInvoice).navigate(
    `/sales/invoices?sortField=customer&sortDirection=asc&search=${encodeURIComponent(search)}`,
  );
  return problems;
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

test.describe('Invoice list search (AUT-1590)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN the search is a plate without hyphen THEN the invoice of the vehicle is listed (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 });
      const problems = await openSearch(page, 'w12345ab');
      await expect(page.getByText('RE-2026-0006')).toBeVisible();
      await expect(page.getByText('RE-2026-0007')).toHaveCount(0);
      await attach(page, testInfo, `invoice-search-plate-de-${width}`);
      expect(problems).toEqual([]);
    });
  }

  test('WHEN the search is the plate W-12345AB with hyphen THEN the invoice of the vehicle is listed', async ({ page }, testInfo) => {
    const problems = await openSearch(page, 'W-12345AB');
    await expect(page.getByText('RE-2026-0006')).toBeVisible();
    await expect(page.getByText('RE-2026-0007')).toHaveCount(0);
    await attach(page, testInfo, 'invoice-search-plate-hyphen-de-1280');
    expect(problems).toEqual([]);
  });

  test('WHEN the search is the origin order number SO-2026-6 THEN the invoice RE-2026-0006 is listed', async ({ page }, testInfo) => {
    const problems = await openSearch(page, 'SO-2026-6');
    await expect(page.getByText('RE-2026-0006')).toBeVisible();
    await expect(page.getByText('RE-2026-0007')).toHaveCount(0);
    await expect(page.getByText('RE-2026-0008')).toHaveCount(0);
    await testInfo.attach('invoice-search-order-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(problems).toEqual([]);
  });

  test('WHEN the search is the origin order number WO-2026-0006 THEN the invoice RE-2026-0007 is listed', async ({ page }, testInfo) => {
    const problems = await openSearch(page, 'WO-2026-0006');
    await expect(page.getByText('RE-2026-0007')).toBeVisible();
    await expect(page.getByText('RE-2026-0006')).toHaveCount(0);
    await expect(page.getByText('RE-2026-0008')).toHaveCount(0);
    await testInfo.attach('invoice-search-order-wo-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(problems).toEqual([]);
  });

  test('WHEN the search is 1.068,00 THEN the invoice with that gross total is listed', async ({ page }, testInfo) => {
    const problems = await openSearch(page, '1.068,00');
    await expect(page.getByText('RE-2026-0007')).toBeVisible();
    await expect(page.getByText('RE-2026-0006')).toHaveCount(0);
    await attach(page, testInfo, 'invoice-search-amount-de-1280');
    expect(problems).toEqual([]);
  });

  test('WHEN nothing matches the search THEN the empty state is shown', async ({ page }, testInfo) => {
    const problems = await openSearch(page, 'XY-99999ZZ');
    await expect(page.getByText('RE-2026-0006')).toHaveCount(0);
    await expect(page.getByRole('cell', { name: DE_COMMON.dataTable.noMatches.replace('{{term}}', 'XY-99999ZZ') })).toBeVisible();
    await attach(page, testInfo, 'invoice-search-empty-de-1280');
    expect(problems).toEqual([]);
  });

  test('WHEN the default sort is used THEN the search term is sent to the cursor API and its result is listed', async ({ page }, testInfo) => {
    const problems = watchForErrors(page);
    await mockShellRequests(page);
    const requests = await mockCursorList(page, {
      path: '/api/sales/invoices',
      rows: invoiceRows,
      unpaged: 'array',
      filterRows: (rows, params) => rows.filter((row) => Number(row.total_gross) === Number(params.get('search'))),
    });
    await new AutoCorePage(page, DE_SALES.invoices.list.newInvoice).navigate('/sales/invoices?search=1068');
    await expect(page.getByText('RE-2026-0007')).toBeVisible();
    await expect(page.getByText('RE-2026-0006')).toHaveCount(0);
    const cursorRequest = requests.list.find((url) => url.searchParams.get('pagination') === 'cursor');
    expect(cursorRequest?.searchParams.get('search')).toBe('1068');
    await attach(page, testInfo, 'invoice-search-cursor-amount-de-1280');
    expect(problems).toEqual([]);
  });
});
