import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { expectNoCriticalA11yViolations, expectNoHeadingOrderViolations } from './utils/a11y';
import { createMockListResponse } from './utils/mock-factories';
import { DE_SHELL } from './helpers/de-shell';
const INVOICE_ID = 'inv-nav-1';
const CUSTOMER_ID = 'cust-nav-1';

const finalizedInvoice = {
  id: INVOICE_ID,
  status: 'FINALIZED',
  invoice_number: 'RE-2026-0901',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  workshop_order_id: null,
  customer: {
    id: CUSTOMER_ID,
    type: 'PRIVATE',
    first_name: 'Jane',
    last_name: 'Doe',
    company_name: null,
    email: 'jane@example.com',
    phone: null,
  },
  items: [],
};

async function mockJson(page: Page, path: string, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), async (route) => {
    await route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
}

/** The sidebar's main navigation, so assertions do not match breadcrumb links with the same name. */
function mainNavigation(page: Page) {
  return page.getByRole('navigation', { name: DE_SHELL.mainNavigation });
}

function breadcrumbTrail(page: Page) {
  return page.getByRole('navigation', { name: 'Breadcrumb' });
}

test.describe('AUT-475: navigation and breadcrumbs', () => {
  test('sidebar Invoices link is active on the invoice list', async ({ page }) => {
    await mockJson(page, '/api/sales/invoices', createMockListResponse([]));

    await page.goto('/sales/invoices');

    const invoicesLink = mainNavigation(page).getByRole('link', {
      name: DE_SHELL.modules.salesInvoices,
      exact: true,
    });
    await expect(invoicesLink).toHaveAttribute('href', '/sales/invoices');
    await expect(invoicesLink).toHaveAttribute('aria-current', 'page');
    await expect(
      mainNavigation(page).getByRole('link', { name: DE_SHELL.modules.salesOrders, exact: true }),
    ).not.toHaveAttribute('aria-current', 'page');
    await expectNoCriticalA11yViolations(page);
  });

  test('invoice detail: breadcrumb returns to the invoice list with Invoices active', async ({ page }) => {
    await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, finalizedInvoice);
    await mockJson(page, '/api/sales/invoices', createMockListResponse([]));

    await page.goto(`/sales/invoices/${INVOICE_ID}`);

    await expect(breadcrumbTrail(page).getByText('RE-2026-0901')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expectNoCriticalA11yViolations(page);
    await expectNoHeadingOrderViolations(page);

    await breadcrumbTrail(page).getByRole('link', { name: 'Rechnungen' }).click();

    await expect(page).toHaveURL('/sales/invoices');
    await expect(breadcrumbTrail(page)).toHaveCount(0);
    await expect(
      mainNavigation(page).getByRole('link', { name: DE_SHELL.modules.salesInvoices, exact: true }),
    ).toHaveAttribute('aria-current', 'page');
  });
});
