import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { trackErrors } from './utils/track-errors';
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { expectNoPageScroll } from './utils/phone-layout';

/**
 * AUT-2824: the invoice tab of the customer file answers "what is still open?" without opening invoices.
 * The API is mocked; "overdue" comes from the server's `daysOverdue`, so the literal dates never meet today.
 */

const CUSTOMER_ID = 'cust-open-amounts';
const t = DE_CUSTOMERS.detail;

const invoice = (id: string, number: string, status: string, total: string) => ({
  id,
  invoice_number: number,
  status,
  date: '2026-01-10T12:00:00.000Z',
  due_date: '2026-01-24T12:00:00.000Z',
  total_gross: total,
});

const openItem = (id: string, number: string, status: string, outstanding: string, dueDate: string, daysOverdue: number) => ({
  id,
  invoiceNumber: number,
  status,
  invoiceDate: '2026-01-10',
  dueDate,
  currency: 'EUR',
  gross: '23961.60',
  outstanding,
  daysOverdue,
});

const HISTORY = [
  invoice('inv-4', 'RE-2026-000004', 'PAID', '119.50'),
  invoice('inv-3', 'RE-2026-000003', 'ISSUED', '23961.60'),
  invoice('inv-2', 'RE-2026-000002', 'FINALIZED', '23961.60'),
];
const OPEN_ITEMS = [
  openItem('inv-3', 'RE-2026-000003', 'ISSUED', '1200.00', '2026-03-01', 0),
  openItem('inv-2', 'RE-2026-000002', 'FINALIZED', '23961.60', '2026-02-01', 40),
];
const SUMMARY = {
  referenceDate: '2026-03-13',
  totalOutstanding: '25161.60',
  totalOverdue: '23961.60',
  invoiceCount: 2,
  nonEurInvoiceCount: 0,
  totalCustomerCredit: '0.00',
  creditInvoiceCount: 0,
  buckets: [],
};

type Options = { role?: 'ACCOUNTING' | 'SALES'; openItems?: unknown[]; history?: unknown[]; failOpen?: boolean };

/** Returns the receivables requests the page made. */
async function openInvoiceTab(page: Page, { role = 'ACCOUNTING', openItems = OPEN_ITEMS, history = HISTORY, failOpen = false }: Options = {}) {
  const ledgerRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/finance/receivables')) ledgerRequests.push(request.url());
  });
  await mockNoLegacyDocuments(page);
  await ensureDefaultScopeContextHandshake(page);
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role);
  const json = async (path: string | RegExp, body: unknown, status = 200) => {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status, json: body }));
  };
  await json('/api/me/sites', []);
  await json('/api/saved-views', []);
  await json(`/api/customers/${CUSTOMER_ID}/notes`, { data: [] });
  await json(`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`, { count: 0 });
  await json(`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/overdue-flag`, { customer_id: CUSTOMER_ID, has_overdue: false });
  await json(/\/api\/tyre-sets\/by-customer\/.*/, []);
  await json(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`), { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } });
  await json(
    '/api/finance/receivables/summary',
    openItems.length ? SUMMARY : { ...SUMMARY, totalOutstanding: '0.00', totalOverdue: '0.00', invoiceCount: 0 },
  );
  await json(
    /\/api\/finance\/receivables(\?.*)?$/,
    failOpen ? { message: 'boom' } : { data: openItems, meta: { nextCursor: null, hasNextPage: false, limit: 50 } },
    failOpen ? 500 : 200,
  );
  await json(
    `/api/customers/${CUSTOMER_ID}`,
    createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      first_name: 'Leonie',
      last_name: 'Leitner',
      invoices: history,
      invoices_meta: { page: 1, pageSize: 20, totalCount: history.length, pageCount: 1, hasMore: false },
    }),
  );
  await page.goto(`/customers/${CUSTOMER_ID}?tab=invoices`);
  await expect(page.getByRole('tabpanel')).toBeVisible();
  return ledgerRequests;
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  // A tall viewport instead of `fullPage`, so the fixed app bars do not cover the list.
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: viewport.width, height: await page.evaluate(() => document.documentElement.scrollHeight) });
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
  await page.setViewportSize(viewport);
}

const invoiceLinks = (page: Page, width: number) =>
  page.getByRole('tabpanel').getByRole(width < 768 ? 'link' : 'button', { name: /^Rechnung .+ öffnen$/ });

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
]) {
  const { width } = viewport;

  test.describe(`Customer invoices with open amounts (AUT-2824) ${width}px`, () => {
    test.use({ viewport });

    test('WHEN accounting opens the tab THEN due date and open amount show, overdue first, and the total equals the badge', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await openInvoiceTab(page);

      const totals = page.getByTestId('customer-invoices-totals');
      await expect(totals).toContainText('25.161,60');
      await expect(totals).toContainText('23.961,60');
      await expect(page.getByTestId('receivables-badge')).toContainText('25.161,60');
      await expect(page.getByTestId('receivables-badge')).toContainText('23.961,60');

      const rows = invoiceLinks(page, width);
      await expect(rows).toHaveCount(3);
      await expect(rows.nth(0)).toContainText('RE-2026-000002');
      await expect(rows.nth(0)).toContainText('01.02.2026');
      await expect(rows.nth(0)).toContainText(t.invoices.overdue);
      await expect(rows.nth(0)).toContainText('23.961,60');
      await expect(rows.nth(1)).toContainText('1.200,00');
      await expect(rows.nth(1)).not.toContainText(t.invoices.overdue);
      await expect(rows.nth(2)).toContainText('24.01.2026');
      // Nothing is cut off inside the card either: the open column needs no sideways scroll.
      expect(
        await page.getByRole('tabpanel').evaluate((panel) =>
          [panel, ...panel.querySelectorAll('*')].filter((node) => node.clientWidth > 1 && node.scrollWidth > node.clientWidth + 1).length,
        ),
      ).toBe(0);
      await expectNoPageScroll(page);
      await attach(page, testInfo, `customer-invoices-open-de-${width}`);
      expect(errors).toEqual([]);
    });

    test('WHEN "Nur offene" is clicked THEN only the open invoices remain', async ({ page }, testInfo) => {
      await openInvoiceTab(page);

      const toggle = page.getByRole('button', { name: t.invoices.onlyOpen });
      await expect(toggle).toBeVisible();
      if (width < 640) expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await toggle.click();

      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await expect(invoiceLinks(page, width)).toHaveCount(2);
      await expect(page.getByText('RE-2026-000004')).toHaveCount(0);
      await expectNoPageScroll(page);
      await attach(page, testInfo, `customer-invoices-only-open-de-${width}`);
    });

    test('WHEN the role has no finance permission THEN only due dates show and nothing is refused', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const ledgerRequests = await openInvoiceTab(page, { role: 'SALES' });

      await expect(invoiceLinks(page, width)).toHaveCount(3);
      await expect(invoiceLinks(page, width).first()).toContainText('24.01.2026');
      await expect(page.getByRole('button', { name: t.invoices.onlyOpen })).toHaveCount(0);
      await expect(page.getByTestId('customer-invoices-totals')).toHaveCount(0);
      await page.waitForLoadState('networkidle');
      expect(ledgerRequests).toEqual([]);
      expect(errors).toEqual([]);
      await expectNoPageScroll(page);
      await attach(page, testInfo, `customer-invoices-no-finance-de-${width}`);
    });

    test('WHEN the customer has no invoice THEN the empty state shows', async ({ page }, testInfo) => {
      await openInvoiceTab(page, { openItems: [], history: [] });

      await expect(page.getByRole('tabpanel').getByText(t.tables.noRecentInvoices)).toBeVisible();
      await expectNoPageScroll(page);
      await attach(page, testInfo, `customer-invoices-empty-de-${width}`);
    });

    test('WHEN the open amounts fail THEN the history stays and a reload is offered', async ({ page }, testInfo) => {
      await openInvoiceTab(page, { failOpen: true });

      await expect(page.getByRole('alert').filter({ hasText: t.invoices.openLoadFailed })).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole('button', { name: t.invoices.retry })).toBeVisible();
      await expect(invoiceLinks(page, width)).toHaveCount(3);
      await expectNoPageScroll(page);
      await attach(page, testInfo, `customer-invoices-open-failed-de-${width}`);
    });
  });
}
