import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SALES } from './helpers/de-sales';
import { draftTitlePattern } from './utils/invoice-draft';
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' };
import { mockWorkshopOrderPage } from './utils/workshop-order-page-mocks';
import { mockCursorList } from './utils/cursor-list-mock';
import { settledBoxes } from './utils/settled-boxes';
import { COLLECTIVE_INVOICE, COLLECTIVE_INVOICE_OVERVIEW, COLLECTIVE_INVOICE_PREVIEW, COLLECTIVE_INVOICE_SITES } from './utils/collective-invoice-mock';

/** AUT-1594: "Abzurechnen (n)" above the invoice list. Demo data only, every API response is mocked. */
const copy = DE_SALES.invoices.list.backlog;

const backlog = {
  total: 2,
  sales_order_total: 1,
  workshop_order_total: 1,
  sales_orders: [{ id: 'so-4', order_number: 'SO-2026-4', customer_name: 'Muster GmbH', completed_at: '2026-03-01T10:00:00.000Z' }],
  workshop_orders: [{ id: 'wo-5', order_number: 'WO-2026-0005', customer_name: 'Eva Test', completed_at: '2026-03-02T10:00:00.000Z' }],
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

const unbilledRow = {
  recipient_customer_id: 'cust-1', customer_name: 'Muster GmbH', site_id: 'site-1', site_name: 'Wien', month: '2026-02', delivery_count: 3,
  net: '150.00', gross: '180.00', oldest_delivery_date: '2026-02-05', age_days: 28, month_finished: true,
};

/** The rows of the tab "Geliefert, nicht abgerechnet" (AUT-4540). */
async function mockUnbilledDeliveries(page: Page, groups: object[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/unbilled-deliveries'), (route) =>
    route.fulfill({ json: { groups, page: 1, page_count: 1, group_count: groups.length } }),
  );
}

async function openList(page: Page, body: object | null, status = 200, sites: object[] = []) {
  // Background shell calls have no backend in this spec.
  for (const [path, rows] of [['/api/me/sites', sites], ['/api/saved-views', []]] as const) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: rows }));
  }
  await mockCursorList(page, { path: '/api/sales/invoices', rows: [], unpaged: 'array' });
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/billable-orders'), async (route) => {
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? {}) });
  });
  await new AutoCorePage(page, DE_SALES.invoices.list.newInvoice).navigate('/sales/invoices');
}

test.describe('Invoice backlog "Abzurechnen" (AUT-1594)', () => {
  for (const [width, height] of [
    [375, 812],
  ] as const) {
    test(`WHEN two completed orders have no invoice THEN the list shows Abzurechnen (2) with a create button per order (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height });
      const problems = watchForErrors(page);
      await openList(page, backlog);
      await page.getByTestId('invoice-tab-backlog').click();

      const panel = page.getByTestId('invoice-backlog');
      await expect(panel.getByRole('heading', { name: 'Abzurechnen (2)' })).toBeVisible();
      await expect(panel.getByText('SO-2026-4')).toBeVisible();
      await expect(panel.getByText('WO-2026-0005')).toBeVisible();
      const buttons = panel.getByRole('button', { name: copy.createInvoice });
      await expect(buttons).toHaveCount(2);
      for (const button of await buttons.all()) {
        expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(problems).toEqual([]);
      await testInfo.attach(`invoice-backlog-two-orders-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }

  test('WHEN deliveries wait for the collective invoice THEN their tab leads to the preview and the invoice is issued there (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const problems = watchForErrors(page);
    await mockUnbilledDeliveries(page, [unbilledRow, { ...unbilledRow, month: '2026-03', delivery_count: 1, age_days: 1, month_finished: false }]);
    await openList(page, { ...backlog, unbilled_delivery_total: 4 });
    await page.getByTestId('invoice-tab-delivered').click();

    const panel = page.getByTestId('unbilled-deliveries');
    await expect(panel.getByRole('listitem')).toHaveCount(2);
    await expect(panel.getByRole('listitem').first()).toContainText(DE_SALES.invoices.list.delivered.monthFinished);
    await expect(panel.getByRole('listitem').first()).toContainText('180,00');
    const fitsTheScreen = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    await expect.poll(fitsTheScreen).toBe(true);
    await testInfo.attach('invoice-unbilled-deliveries-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    const previews: string[] = [];
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/collective-invoices/preview'), async (route) => {
      previews.push(new URL(route.request().url()).search);
      await route.fulfill({ json: COLLECTIVE_INVOICE_PREVIEW });
    });
    const collective = DE_SALES.invoices.collective;
    await panel.getByRole('listitem').first().getByRole('link').click();
    await page.waitForURL('**/sales/invoices/collective?customer=cust-1&site=site-1&month=2026-02');
    await expect(page.getByRole('heading', { level: 1, name: collective.title })).toBeVisible();
    await expect(page.getByText('LS-2026-000002')).toBeVisible();
    expect(previews[0]).toBe('?recipientCustomerId=cust-1&siteId=site-1&month=2026-02');
    await page.getByText('LS-2026-000001').click();
    await expect(page.getByRole('link', { name: 'SO-2026-1001' })).toBeVisible();
    await expect.poll(fitsTheScreen).toBe(true);
    expect(problems).toEqual([]);
    await testInfo.attach('collective-invoice-preview-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    const issued: unknown[] = [];
    await page.route(/\/api\/sales\/collective-invoices$/, async (route) => {
      issued.push(route.request().postDataJSON());
      await route.fulfill({ status: 201, json: { id: COLLECTIVE_INVOICE.id, invoice_number: COLLECTIVE_INVOICE.invoice_number } });
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${COLLECTIVE_INVOICE.id}`), (route) => route.fulfill({ json: COLLECTIVE_INVOICE }));
    await page.getByRole('button', { name: collective.issue }).click();
    const confirm = page.getByRole('dialog', { name: collective.issue });
    await expect(confirm.getByRole('button', { name: collective.confirm.submit, exact: true })).toBeVisible();
    await expect(confirm).toContainText('180,00');
    await testInfo.attach('collective-invoice-confirm-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    await confirm.getByRole('button', { name: collective.confirm.submit, exact: true }).click();
    await page.waitForURL(`**/sales/invoices/${COLLECTIVE_INVOICE.id}`);
    expect(issued).toEqual([{ recipientCustomerId: 'cust-1', siteId: 'site-1', month: '2026-02', fingerprint: COLLECTIVE_INVOICE_PREVIEW.parts[0]!.fingerprint }]);
    await expect(page.getByText('LS-2026-000002')).toBeVisible();
    await expect.poll(fitsTheScreen).toBe(true);
    // The sum of a delivery stands beside its title, above the first line.
    const group = page.locator('tr', { hasText: 'LS-2026-000001' });
    const boxes = await settledBoxes(page, { title: group.locator('th'), sum: group.locator('td'), line: page.locator('tr', { hasText: 'Ölfilter' }) });
    expect(boxes.sum.x).toBeGreaterThanOrEqual(boxes.title.x + boxes.title.width - 1);
    expect(boxes.sum.y + boxes.sum.height).toBeLessThanOrEqual(boxes.line.y + 1);
    await group.scrollIntoViewIfNeeded();
    await testInfo.attach('collective-invoice-issued-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the month ends THEN the tab leads to all collective invoices, and the ticked one is issued there (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.clock.setFixedTime(new Date('2026-03-02T09:00:00.000Z'));
    const problems = watchForErrors(page);
    const requests: string[] = [];
    let overview = COLLECTIVE_INVOICE_OVERVIEW;
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/collective-invoices/overview'), async (route) => {
      requests.push(new URL(route.request().url()).search);
      await route.fulfill({ json: overview });
    });
    const issued: unknown[] = [];
    await page.route(/\/api\/sales\/collective-invoices$/, async (route) => {
      issued.push(route.request().postDataJSON());
      overview = { ...COLLECTIVE_INVOICE_OVERVIEW, group_count: 1, rows: COLLECTIVE_INVOICE_OVERVIEW.rows.slice(1) };
      await route.fulfill({ status: 201, json: { id: COLLECTIVE_INVOICE.id, invoice_number: COLLECTIVE_INVOICE.invoice_number } });
    });
    await mockUnbilledDeliveries(page, [unbilledRow]);
    await openList(page, { ...backlog, unbilled_delivery_total: 3 }, 200, COLLECTIVE_INVOICE_SITES);

    const collective = DE_SALES.invoices.collective;
    await page.getByTestId('invoice-tab-delivered').click();
    await page.getByRole('link', { name: collective.overview.openAll }).click();
    await expect(page.getByRole('heading', { level: 1, name: collective.overview.title })).toBeVisible();
    const rows = page.getByTestId('collective-overview-row');
    await expect(rows).toHaveCount(2);
    expect(requests[0]).toBe('?legalEntityId=le-1&month=2026-02&page=1');
    await expect(rows.nth(1).getByRole('checkbox')).toBeDisabled();
    await testInfo.attach('collective-invoices-page-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    await rows.first().getByRole('checkbox').click();
    await page.getByRole('button', { name: collective.overview.issueSelected.replace('{{count}}', '1'), exact: true }).click();
    const confirm = page.getByRole('alertdialog', { name: collective.overview.confirmTitle });
    await expect(confirm).toContainText('180,00');
    await testInfo.attach('collective-invoices-confirm-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    await confirm.getByRole('button', { name: collective.confirm.submit, exact: true }).click();

    await expect(rows).toHaveCount(1);
    await expect(page.getByRole('link', { name: COLLECTIVE_INVOICE.invoice_number })).toBeVisible();
    expect(issued).toEqual([{ recipientCustomerId: 'cust-1', siteId: 'site-1', month: '2026-02', fingerprint: COLLECTIVE_INVOICE_OVERVIEW.rows[0]!.fingerprint }]);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(problems).toEqual([]);
    await testInfo.attach('collective-invoices-month-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });

  test('WHEN Rechnung erstellen is clicked on a sales order THEN the invoice draft opens', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const problems = watchForErrors(page);
    await openList(page, backlog);
    await page.getByTestId('invoice-tab-backlog').click();
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-4'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'so-4', order_number: 'SO-2026-4', status: 'COMPLETED', items: [], invoice: { id: 'inv-new' } }),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/inv-new'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'inv-new',
          invoice_number: null,
          draft_number: 'RE-D-4',
          status: 'DRAFT',
          sales_order_id: 'so-4',
          customer_id: 'cust-1',
          customer: { id: 'cust-1', type: 'COMPANY', company_name: 'Muster GmbH', first_name: 'Max', last_name: 'Muster' },
          date: '2026-03-01T00:00:00.000Z',
          due_date: '2026-03-15T00:00:00.000Z',
          total_net: '50.00',
          total_tax: '10.00',
          total_gross: '60.00',
          items: [{ id: 'line-1', description: 'Bremsbeläge', quantity: '1', unit_price: '50', tax_rate: '20', line_total: '50' }],
        }),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/inv-new/tax-case'), (route) =>
      route.fulfill({ json: { taxCase: 'DOMESTIC', suggestion: 'DOMESTIC', options: [{ taxCase: 'DOMESTIC', missing: [] }] } }),
    );
    const created: string[] = [];
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-4/create-invoice'), async (route) => {
      created.push(route.request().method());
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'inv-new' }) });
    });
    await page.getByTestId('invoice-backlog-row-SO-2026-4').getByRole('button', { name: copy.createInvoice }).click();
    await page.waitForURL('**/sales/invoices/inv-new/edit');
    expect(created).toEqual(['POST']);
    await expect(page.getByRole('heading', { name: draftTitlePattern('RE-D-4') })).toBeVisible();
    expect(problems).toEqual([]);
    await testInfo.attach('invoice-backlog-draft-opened-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN Rechnung erstellen is clicked on a workshop order THEN the workshop order opens, not the dead-end editor', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const problems = watchForErrors(page);
    await openList(page, backlog);
    await page.getByTestId('invoice-tab-backlog').click();
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-5/create-invoice'), (route) =>
      route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'inv-ws' }) }),
    );
    await mockWorkshopOrderPage(page, 'wo-5', 'WO-2026-0005');
    await page.getByTestId('invoice-backlog-row-WO-2026-0005').getByRole('button', { name: copy.createInvoice }).click();
    await page.waitForURL('**/workshop/orders/wo-5');
    expect(page.url()).not.toContain('/edit');
    await expect(page.getByRole('heading', { name: /WO-2026-0005/ })).toBeVisible();
    expect(problems).toEqual([]);
    await testInfo.attach('invoice-backlog-workshop-order-opened-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN a workshop order with recall work is billed THEN the customer bill is created only after Kunde zahlt (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openList(page, backlog);
    await page.getByTestId('invoice-tab-backlog').click();
    const bodies: (string | null)[] = [];
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-5/create-invoice'), async (route) => {
      bodies.push(route.request().postData());
      await route.fulfill(
        bodies.length === 1
          ? { status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'RECALL_BILLING_CONFIRMATION_REQUIRED', message: 'confirm' }) }
          : { status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'inv-ws' }) },
      );
    });
    await mockWorkshopOrderPage(page, 'wo-5', 'WO-2026-0005');
    await page.getByTestId('invoice-backlog-row-WO-2026-0005').getByRole('button', { name: copy.createInvoice }).click();

    const dialog = page.getByRole('alertdialog', { name: deWorkshop.recallBilling.confirmTitle });
    await expect(dialog).toBeVisible();
    const confirm = dialog.getByRole('button', { name: deWorkshop.recallBilling.confirm });
    await expect.poll(async () => Math.round((await confirm.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
    await testInfo.attach('recall-billing-confirm-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    await confirm.click();

    await page.waitForURL('**/workshop/orders/wo-5');
    expect(bodies).toEqual([null, JSON.stringify({ recallBillingConfirmed: true })]);
  });
});
