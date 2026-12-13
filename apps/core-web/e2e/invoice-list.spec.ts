import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_COMMON } from './helpers/de-common';
import { DE_SALES } from './helpers/de-sales';
import { collectFlowErrors } from './helpers/flow-errors';
import { e2eCappedCountBody, e2eCursorPageBody, mockCursorList, requestedBlocks } from './utils/cursor-list-mock';
import { contentClippedByAncestor, pageOverflow } from './utils/phone-layout';

/**
 * Invoice list wave (AUT-891, ADR-0035): the number and date sorts scroll in blocks of 50 (cap 2,000); customer,
 * status and total keep the unpaged list with pages. Demo data only, every API response is mocked.
 */
test.describe('Invoice list — infinite mode (AUT-891)', () => {
  const invoiceRows = Array.from({ length: 120 }, (_, index) => {
    const number = String(index + 1).padStart(4, '0');
    return {
      id: `inv-${number}`,
      invoice_number: `RE-2026-${number}`,
      status: 'FINALIZED',
      customer_id: 'cust-1',
      // Every third customer wraps on a phone, so the cards get different heights.
      customer: {
        id: 'cust-1',
        type: 'COMPANY',
        company_name: index % 3 === 0 ? `Mustermann Handels- und Dienstleistungsgesellschaft ${number}` : `Firma ${number}`,
        first_name: 'Max',
        last_name: 'Mustermann',
      },
      date: '2026-03-01T10:00:00.000Z',
      due_date: '2026-03-15T10:00:00.000Z',
      total_net: '100.00',
      total_tax: '20.00',
      total_gross: '120.00',
      items: [],
    };
  });
  const dataTable = DE_COMMON.dataTable;
  const scrollRegion = (page: Page) => page.getByRole('region', { name: dataTable.scrollRegion });
  const pageButtons = (page: Page) => page.getByRole('button', { name: dataTable.next, exact: true });
  const openList = (page: Page, query: string) =>
    new AutoCorePage(page, DE_SALES.invoices.list.newInvoice).navigate(`/sales/invoices${query}`);

  // Scenario 1: blocks continue in number order by following the cursor, without page buttons or offset requests.
  test('WHEN invoices are sorted by number and scrolled to the end THEN every block loads in order without page buttons', async ({ page }) => {
    const requests = await mockCursorList(page, { path: '/api/sales/invoices', rows: invoiceRows, unpaged: 'array' });
    await openList(page, '?sortField=invoice_number&sortDirection=asc');

    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await expect(pageButtons(page)).toHaveCount(0);
    await expect(page.getByTestId('data-table-count')).toHaveText('120 Treffer');
    const first = requests.list.find((url) => url.searchParams.get('pagination') === 'cursor');
    expect(Object.fromEntries(first?.searchParams ?? [])).toEqual({
      pagination: 'cursor',
      limit: '50',
      sortField: 'invoice_number',
      sortDirection: 'asc',
    });

    const region = scrollRegion(page);
    await expect(async () => {
      await region.evaluate((element) => element.scrollTo(0, element.scrollHeight));
      await expect(page.getByText('RE-2026-0120')).toBeVisible({ timeout: 500 });
    }).toPass();
    expect([...requestedBlocks(requests)].sort()).toEqual([null, 'offset:100', 'offset:50'].sort());
    await expect(page.getByTestId('data-table-announcement')).toHaveText('Ende der Liste, 120 Zeilen geladen.');
    expect(requests.list.every((url) => !url.searchParams.has('page'))).toBe(true);
  });

  // Scenario 4 of the pilot checks: a sort the cursor API does not approve keeps the paged list working.
  test('WHEN the sort is customer THEN the unpaged list keeps its page buttons and sends no cursor request', async ({ page }) => {
    const requests = await mockCursorList(page, { path: '/api/sales/invoices', rows: invoiceRows, unpaged: 'array' });
    await openList(page, '?sortField=customer&sortDirection=asc');

    await expect(pageButtons(page)).toBeVisible();
    expect(requests.list.length).toBeGreaterThan(0);
    expect(requests.list.every((url) => url.searchParams.get('pagination') === null)).toBe(true);
    expect(requests.count).toHaveLength(0);
  });

  const draftInvoiceId = '600ad785-64af-43ce-9fbd-9ce37b2c0c41';

  async function openDraftRow(page: Page, language: 'de' | 'en' = 'de') {
    if (language === 'en') {
      await page.addInitScript((storageKey) => {
        window.localStorage.setItem(storageKey, 'en');
      }, UI_LANGUAGE_STORAGE_KEY);
    }
    await mockCursorList(page, {
      path: '/api/sales/invoices',
      rows: [{ ...invoiceRows[0], id: draftInvoiceId, status: 'DRAFT', invoice_number: null, draft_number: 'RE-D-1042' }],
      unpaged: 'array',
    });
    await openList(page, '');
    const number = page.getByText('RE-D-1042', { exact: true });
    await expect(number).toBeVisible();
    const row = page.locator('[data-table-row="true"]').filter({ hasText: 'RE-D-1042' });
    await expect(row).not.toContainText(draftInvoiceId);
    await expect(row).not.toContainText('600ad785');
    await expect(row).toContainText(language === 'en' ? 'Draft' : 'Entwurf');
    return { number, row };
  }

  async function expectDraftNumberFits(page: Page, testInfo: TestInfo, attachmentName: string, language: 'de' | 'en' = 'de') {
    const { number, row } = await openDraftRow(page, language);
    expect(await contentClippedByAncestor(row)).toEqual([]);
    expect(await number.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach(attachmentName, { body: await page.screenshot(), contentType: 'image/png' });
  }

  const vehicleRows = [
    { ...invoiceRows[0], id: 'inv-veh', status: 'DRAFT', invoice_number: null, draft_number: 'RE-D-13', vehicle_id: 'veh-1', vehicle: { id: 'veh-1', plate: 'L-AB 123', make: 'VW', model: 'Crafter' } },
    { ...invoiceRows[1], id: 'inv-noveh', invoice_number: 'RE-2026-0002' },
  ];

  async function expectVehicleShown(page: Page, testInfo: TestInfo, attachmentName: string) {
    await mockCursorList(page, { path: '/api/sales/invoices', rows: vehicleRows, unpaged: 'array' });
    await openList(page, '');
    const row = page.locator('[data-table-row="true"]').filter({ hasText: 'RE-D-13' });
    await expect(row).toContainText('L-AB 123');
    await expect(row).toContainText('VW Crafter');
    await expect(page.locator('[data-table-row="true"]').filter({ hasText: 'RE-2026-0002' })).not.toContainText('VW');
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach(attachmentName, { body: await page.screenshot(), contentType: 'image/png' });
  }

  const regionFits = async (page: Page) => {
    const region = (await scrollRegion(page).boundingBox())!;
    const edges = await Promise.all([
      page.locator('thead th').filter({ hasText: DE_SALES.invoices.list.columns.total }).boundingBox(),
      page.locator('thead th').last().boundingBox(),
    ]);
    for (const box of edges) expect(box!.x + box!.width).toBeLessThanOrEqual(region.x + region.width + 1);
  };

  test('AUT-1599: WHEN a draft invoice has a vehicle THEN at 1280px the plate shows under the customer and Summe and the row actions still fit', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await expectVehicleShown(page, testInfo, 'aut-1599-invoice-list-vehicle-de-1280');
    await expect(page.locator('thead th').filter({ hasText: DE_SALES.invoices.list.columns.vehicle })).toBeHidden();
    await expect(page.getByTestId('invoice-customer-vehicle')).toHaveText('L-AB 123 · VW Crafter');
    await regionFits(page);

    await openList(page, '?cols=vehicle');
    await expect(page.getByText('RE-D-13', { exact: true })).toBeVisible();
    await expect(page.getByTestId('invoice-customer-vehicle')).toHaveCount(0);
    await testInfo.attach('aut-1599-invoice-list-vehicle-hidden-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-1599: WHEN the viewport is 1600px THEN the Fahrzeug column shows plate and model, and cols=vehicle hides it', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await mockCursorList(page, { path: '/api/sales/invoices', rows: vehicleRows, unpaged: 'array' });
    await openList(page, '');
    const header = page.getByRole('columnheader', { name: DE_SALES.invoices.list.columns.vehicle });
    await expect(header).toBeVisible();
    const row = page.locator('tbody tr[data-table-row="true"]').filter({ hasText: 'RE-D-13' });
    await expect(row.locator('td[data-column-id="vehicle"]')).toHaveText('L-AB 123VW Crafter');
    await expect(page.getByTestId('invoice-customer-vehicle')).toBeHidden();
    await regionFits(page);
    await testInfo.attach('aut-1599-invoice-list-vehicle-column-de-1600', { body: await page.screenshot(), contentType: 'image/png' });

    await openList(page, '?cols=vehicle');
    await expect(page.getByText('RE-D-13', { exact: true })).toBeVisible();
    await expect(header).toHaveCount(0);
    await testInfo.attach('aut-1599-invoice-list-vehicle-hidden-de-1600', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test.describe('at 375px', () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test('AUT-1599: WHEN a draft invoice has a vehicle THEN the phone card shows plate and model (375px)', async ({ page }, testInfo) => {
      await expectVehicleShown(page, testInfo, 'aut-1599-invoice-list-vehicle-de-375');
      await openList(page, '?cols=vehicle');
      await expect(page.getByText('RE-D-13', { exact: true })).toBeVisible();
      await expect(page.getByTestId('invoice-customer-vehicle')).toHaveCount(0);
      await testInfo.attach('aut-1599-invoice-list-vehicle-hidden-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('keeps the complete product draft number readable at 375px without UUID fragments', async ({ page }, testInfo) => {
      await expectDraftNumberFits(page, testInfo, 'aut-1027-invoice-list-draft-de-375');
    });

    test('WHEN the viewport is 375px THEN the invoice cards virtualize with variable heights and stay at least 44px tappable', async ({ page }) => {
      const requests = await mockCursorList(page, { path: '/api/sales/invoices', rows: invoiceRows, unpaged: 'array' });
      await openList(page, '?sortField=invoice_number&sortDirection=asc');

      await expect(page.getByTestId('data-table-count')).toBeVisible();
      await expect(page.locator('tbody .animate-pulse, li .animate-pulse')).toHaveCount(0, { timeout: 350 });

      const cards = page.locator('li[data-table-row="true"]');
      await expect(cards.first()).toBeVisible();
      await expect(page.locator('table')).toHaveCount(0);
      const rendered = await cards.count();
      expect(rendered).toBeGreaterThan(3);
      expect(rendered).toBeLessThan(50);

      const boxes = await cards.evaluateAll((nodes) =>
        nodes.map((node) => {
          const card = node.getBoundingClientRect();
          const tap = node.querySelector('[role="button"]')?.getBoundingClientRect();
          return { cardHeight: Math.round(card.height), tapHeight: tap?.height ?? 0, tapWidth: tap?.width ?? 0 };
        }),
      );
      expect(new Set(boxes.map((box) => box.cardHeight)).size).toBeGreaterThan(1);
      for (const box of boxes) {
        expect(box.tapHeight).toBeGreaterThanOrEqual(44);
        expect(box.tapWidth).toBeGreaterThanOrEqual(44);
      }
      expect(await pageOverflow(page)).toBe(0);

      // Measure while block 2 is still pending: once the scroll below has also loaded the last block, the button is gone.
      const loadMore = page.getByRole('button', { name: dataTable.infinite.loadMore });
      await expect(loadMore).toBeVisible();
      expect((await loadMore.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

      await expect(async () => {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        expect(requests.list.some((url) => url.searchParams.get('cursor') === 'offset:50')).toBe(true);
      }).toPass();
    });
  });

  test('AUT-1066: WHEN an infinite invoice list returns 403 THEN it shows Keine Berechtigung without empty state or retry loop (desktop and 375px)', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    let listCalls = 0;
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/billable-orders'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ total: 0, sales_order_total: 0, workshop_order_total: 0, sales_orders: [], workshop_orders: [] }),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/capped-count'), async (route) => {
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 403, code: 'HTTP_403', message: 'Forbidden' }),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices'), async (route) => {
      listCalls += 1;
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 403, code: 'HTTP_403', message: 'Forbidden' }),
      });
    });

    await openList(page, '?sortField=invoice_number&sortDirection=asc');

    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('Keine Berechtigung');
    await expect(page.getByText(dataTable.noResults)).toHaveCount(0);
    await expect(page.getByText('Keine Rechnungen')).toHaveCount(0);
    await expect(page.getByRole('button', { name: dataTable.loading.retry })).toHaveCount(0);
    expect(listCalls).toBe(1);
    const desktopBox = await alert.boundingBox();
    expect(desktopBox).not.toBeNull();
    expect(desktopBox!.x).toBeGreaterThanOrEqual(0);
    expect(desktopBox!.x + desktopBox!.width).toBeLessThanOrEqual(1280);
    await testInfo.attach('aut-1066-invoice-list-403-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(alert).toBeVisible();
    const mobileBox = await alert.boundingBox();
    expect(mobileBox).not.toBeNull();
    expect(mobileBox!.x).toBeGreaterThanOrEqual(0);
    expect(mobileBox!.x + mobileBox!.width).toBeLessThanOrEqual(375);
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach('aut-1066-invoice-list-403-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-1066: WHEN an infinite invoice list returns 401 THEN no empty table is shown and requests stay bounded', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/billable-orders'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ total: 0, sales_order_total: 0, workshop_order_total: 0, sales_orders: [], workshop_orders: [] }),
      });
    });
    let listCalls = 0;
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/capped-count'), async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 401, code: 'HTTP_401', message: 'Unauthorized' }),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices'), async (route) => {
      listCalls += 1;
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 401, code: 'HTTP_401', message: 'Unauthorized' }),
      });
    });

    await openList(page, '?sortField=invoice_number&sortDirection=asc');

    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('Bitte melden Sie sich an.');
    await expect(page.getByText(dataTable.noResults)).toHaveCount(0);
    await expect(page.getByText('Keine Rechnungen')).toHaveCount(0);
    await expect(page.getByRole('button', { name: dataTable.loading.retry })).toHaveCount(0);
    expect(listCalls).toBe(1);
    await testInfo.attach('aut-1066-invoice-list-401-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test.describe('AUT-1585: filter_status from the URL', () => {
    const statusRows = [
      { ...invoiceRows[0], id: 'draft-1', status: 'DRAFT', invoice_number: null, draft_number: 'RE-D-1' },
      { ...invoiceRows[0], id: 'draft-2', status: 'DRAFT', invoice_number: null, draft_number: 'RE-D-2' },
      { ...invoiceRows[0], id: 'issued-1', status: 'ISSUED', invoice_number: 'RE-2026-0101', draft_number: 'RE-D-101' },
      { ...invoiceRows[0], id: 'issued-2', status: 'ISSUED', invoice_number: 'RE-2026-0102', draft_number: 'RE-D-102' },
    ];
    // Answers like the API: only the requested statuses come back.
    const filterRows = (rows: typeof statusRows, params: URLSearchParams) => {
      // The derived filters answer like the API: OPEN and OVERDUE are issued rows (balance > 0 in these fixtures).
      const wanted = (params.get('status') ?? '').split(',').filter(Boolean).flatMap((value) => (value === 'OPEN' || value === 'OVERDUE' ? ['ISSUED'] : [value]));
      const byStatus = wanted.length > 0 ? rows.filter((row) => wanted.includes(row.status)) : rows;
      // The API searches number and customer name, never the raw status (AUT-1589).
      const search = (params.get('search') ?? '').toLowerCase();
      const searchable = (row: (typeof statusRows)[number]) =>
        [row.invoice_number, row.draft_number, row.customer.company_name].join(' ').toLowerCase();
      return search ? byStatus.filter((row) => searchable(row).includes(search)) : byStatus;
    };
    const mockStatusList = async (page: Page) => {
      // Shell calls the list page makes besides the invoices; unmocked they would answer 502 without a backend.
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        );
      }
      return mockCursorList(page, { path: '/api/sales/invoices', rows: statusRows, unpaged: 'array', filterRows });
    };
    const cursorStatuses = (requests: { list: URL[] }) =>
      requests.list.filter((url) => url.searchParams.get('pagination') === 'cursor').map((url) => url.searchParams.get('status'));

    /** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
    const watchForErrors = (page: Page) => {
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
    };

    test('WHEN ?filter_status=DRAFT is opened THEN the list and count request the status and only drafts show (desktop and 375px)', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      const requests = await mockStatusList(page);
      await openList(page, '?filter_status=DRAFT');

      await expect(page.getByText('RE-D-1', { exact: true })).toBeVisible();
      await expect(page.getByText('RE-2026-0101')).toHaveCount(0);
      await expect(page.getByTestId('invoice-quick-filter-draft')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('data-table-count')).toHaveText('2 Treffer');
      expect(cursorStatuses(requests)).toContain('DRAFT');
      expect(requests.count.every((url) => url.searchParams.get('status') === 'DRAFT')).toBe(true);
      await testInfo.attach('aut-1585-status-filter-draft-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

      await page.setViewportSize({ width: 375, height: 812 });
      await expect(page.getByText('RE-D-1', { exact: true })).toBeVisible();
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach('aut-1585-status-filter-draft-de-375', { body: await page.screenshot(), contentType: 'image/png' });
      expect(problems).toEqual([]);
    });

    test('WHEN ?filter_status=draft is opened THEN the list is filtered to drafts and no banner shows (desktop and 375px)', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      const requests = await mockStatusList(page);
      await openList(page, '?filter_status=draft');

      await expect(page.getByText('RE-D-1', { exact: true })).toBeVisible();
      await expect(page.getByText('RE-2026-0101')).toHaveCount(0);
      await expect(page.getByText('Unbekannter Statusfilter ignoriert')).toHaveCount(0);
      await expect(page.getByTestId('invoice-quick-filter-draft')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('data-table-count')).toHaveText('2 Treffer');
      expect(cursorStatuses(requests)).toContain('DRAFT');
      await testInfo.attach('aut-2266-status-filter-lowercase-draft-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

      await page.setViewportSize({ width: 375, height: 812 });
      await expect(page.getByText('RE-D-1', { exact: true })).toBeVisible();
      await expect(page.getByText('Unbekannter Statusfilter ignoriert')).toHaveCount(0);
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach('aut-2266-status-filter-lowercase-draft-de-375', { body: await page.screenshot(), contentType: 'image/png' });
      expect(problems).toEqual([]);
    });

    test('WHEN ?filter_status=DRAFT is opened THEN no banner shows (unchanged by AUT-2266)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await mockStatusList(page);
      await openList(page, '?filter_status=DRAFT');

      await expect(page.getByText('RE-D-1', { exact: true })).toBeVisible();
      await expect(page.getByText('Unbekannter Statusfilter ignoriert')).toHaveCount(0);
      await testInfo.attach('aut-2266-status-filter-uppercase-draft-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN ?filter_status=bogus is opened THEN the banner shows and the filter is ignored (desktop and 375px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      const requests = await mockStatusList(page);
      await openList(page, '?filter_status=bogus');

      await expect(page.getByText('Unbekannter Statusfilter ignoriert')).toBeVisible();
      await expect(page.getByText('RE-2026-0101')).toBeVisible();
      await expect(page.getByText('RE-D-1', { exact: true })).toBeVisible();
      expect(cursorStatuses(requests).every((status) => status === null || status === '')).toBe(true);
      await testInfo.attach('aut-2266-status-filter-bogus-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

      await page.setViewportSize({ width: 375, height: 812 });
      await expect(page.getByText('Unbekannter Statusfilter ignoriert')).toBeVisible();
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach('aut-2266-status-filter-bogus-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN the quick filters Entwürfe, Offen and Überfällig are toggled THEN the URL, the request (with the derived OPEN and OVERDUE statuses) and the count follow and the chips are 44px high at 375px', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      const requests = await mockStatusList(page);
      await openList(page, '');

      await test.step('AUT-1586 Entwürfe and Offen drive URL, request and count, chips 44px at 375px', async () => {
        await expect(page.getByTestId('data-table-count')).toHaveText('4 Treffer');
        await page.getByTestId('invoice-quick-filter-draft').click();
        await expect(page).toHaveURL(/filter_status=DRAFT/);
        await expect(page.getByTestId('data-table-count')).toHaveText('2 Treffer');
        await expect(page.getByText('RE-2026-0101')).toHaveCount(0);
        await testInfo.attach('aut-1586-quick-filter-draft-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

        await page.getByTestId('invoice-quick-filter-open').click();
        await expect(page.getByTestId('data-table-count')).toHaveText('4 Treffer');
        await expect.poll(() => cursorStatuses(requests).at(-1)).toBe('DRAFT,OPEN');

        await page.getByTestId('invoice-quick-filter-draft').click();
        await expect(page.getByTestId('data-table-count')).toHaveText('2 Treffer');
        await expect(page.getByText('RE-D-1', { exact: true })).toHaveCount(0);

        await page.setViewportSize({ width: 375, height: 812 });
        expect(await pageOverflow(page)).toBe(0);
        const box = await page.getByTestId('invoice-quick-filter-overdue').boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        await testInfo.attach('aut-1586-quick-filter-open-de-375', { body: await page.screenshot(), contentType: 'image/png' });
        expect(problems).toEqual([]);
      });

      await test.step('AUT-1586 Überfällig and Offen send the derived OVERDUE and OPEN statuses (1280px)', async () => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.getByTestId('invoice-quick-filter-open').click();
        await expect(page.getByTestId('invoice-quick-filter-open')).toHaveAttribute('aria-pressed', 'false');
        await expect(page.getByTestId('data-table-count')).toHaveText('4 Treffer');

        await page.getByTestId('invoice-quick-filter-overdue').click();
        await expect(page).toHaveURL(/filter_status=OVERDUE/);
        await expect(page.getByTestId('invoice-quick-filter-overdue')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByTestId('data-table-count')).toHaveText('2 Treffer');
        await expect.poll(() => cursorStatuses(requests).at(-1)).toBe('OVERDUE');
        await testInfo.attach('aut-1586-quick-filter-overdue-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

        await page.getByTestId('invoice-quick-filter-overdue').click();
        await page.getByTestId('invoice-quick-filter-open').click();
        await expect(page).toHaveURL(/filter_status=OPEN/);
        await expect.poll(() => cursorStatuses(requests).at(-1)).toBe('OPEN');
        expect(problems).toEqual([]);
      });
    });

    for (const sort of [
      { mode: 'cursor', query: '' },
      { mode: 'unpaged', query: '&sortField=status&sortDirection=asc' },
    ]) {
      test(`WHEN the list is searched for the raw status DRAFT (${sort.mode} mode) THEN the draft is not found and the empty state shows (desktop and 375px)`, async ({ page }, testInfo) => {
        const problems = watchForErrors(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        const requests = await mockStatusList(page);
        await openList(page, `?search=DRAFT${sort.query}`);

        await expect(page.getByText(dataTable.noResults, { exact: true })).toBeVisible();
        await expect(page.getByText('RE-D-1', { exact: true })).toHaveCount(0);
        if (sort.mode === 'cursor') await expect(page.getByTestId('data-table-count')).toHaveText('0 Treffer');
        const isCursor = (url: URL) => url.searchParams.get('pagination') === 'cursor';
        expect(requests.list.some(isCursor)).toBe(sort.mode === 'cursor');
        expect(requests.list.every((url) => url.searchParams.get('search') === 'DRAFT' || !isCursor(url))).toBe(true);
        await testInfo.attach(`aut-1589-search-raw-status-${sort.mode}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });

        await page.setViewportSize({ width: 375, height: 812 });
        await expect(page.getByText(dataTable.noResults, { exact: true })).toBeVisible();
        expect(await pageOverflow(page)).toBe(0);
        await testInfo.attach(`aut-1589-search-raw-status-${sort.mode}-de-375`, { body: await page.screenshot(), contentType: 'image/png' });
        expect(problems).toEqual([]);
      });
    }

    test('WHEN a view is saved with Offen active and reopened THEN the chip is pressed again and the request carries OPEN', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      const requests = await mockStatusList(page);
      let savedHref = '';
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), async (route) => {
        if (route.request().method() !== 'POST') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) });
        const input = route.request().postDataJSON() as { href: string; name: string; listPath: string; visibility: string };
        savedHref = input.href;
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ id: 'sv-open', ownerUserId: 'test-user', version: 1, createdAt: '2026-11-01T08:00:00.000Z', updatedAt: '2026-11-01T08:00:00.000Z', ...input }),
        });
      });
      await openList(page, '');

      await page.getByTestId('invoice-quick-filter-open').click();
      await expect(page.getByTestId('invoice-quick-filter-open')).toHaveAttribute('aria-pressed', 'true');
      await expect(page).toHaveURL(/filter_status=OPEN/);
      await page.getByRole('button', { name: DE_COMMON.savedViews.saveAria.replace('{{title}}', DE_SALES.invoices.list.saveViewTitle) }).click();
      await page.getByRole('dialog').getByRole('button', { name: DE_COMMON.actions.save, exact: true }).click();
      await expect.poll(() => savedHref).toContain('filter_status=OPEN');
      // The save refetches the saved views; navigating away mid-request would abort it and count as an error.
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.waitForLoadState('networkidle');

      await page.goto(savedHref);
      await expect(page.getByTestId('invoice-quick-filter-open')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByText('RE-2026-0101')).toBeVisible();
      await expect(page.getByText('RE-D-1', { exact: true })).toHaveCount(0);
      await expect(page.getByTestId('data-table-count')).toHaveText('2 Treffer');
      expect(cursorStatuses(requests).at(-1)).toBe('OPEN');
      await testInfo.attach('aut-1586-saved-view-open-reopened-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
      expect(problems).toEqual([]);
    });
  });

  test('AUT-1062: WHEN /sales/invoices?sortField=number&sortDirection=desc is opened with issued and draft rows THEN it stays in infinite mode without classic page buttons (desktop and 375px)', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const mixedRows = [
      { ...invoiceRows[0], id: 'inv-2', invoice_number: 'RE-2026-0002', draft_number: 'RE-D-2' },
      { ...invoiceRows[0], id: 'inv-1', invoice_number: 'RE-2026-0001', draft_number: 'RE-D-1' },
      { ...invoiceRows[0], id: 'draft-115', status: 'DRAFT', invoice_number: null, draft_number: 'RE-D-115' },
      { ...invoiceRows[0], id: 'draft-100', status: 'DRAFT', invoice_number: null, draft_number: 'RE-D-100' },
      { ...invoiceRows[0], id: 'draft-99', status: 'DRAFT', invoice_number: null, draft_number: 'RE-D-99' },
      { ...invoiceRows[0], id: 'draft-56', status: 'DRAFT', invoice_number: null, draft_number: 'RE-D-56' },
    ];
    const requests = await mockCursorList(page, { path: '/api/sales/invoices', rows: mixedRows, unpaged: 'array' });
    await openList(page, '?sortField=number&sortDirection=desc');

    await expect(page.getByText('RE-2026-0002')).toBeVisible();
    await expect(page.getByText('RE-D-115')).toBeVisible();
    await expect(pageButtons(page)).toHaveCount(0);
    const first = requests.list.find((url) => url.searchParams.get('pagination') === 'cursor');
    expect(first?.searchParams.get('sortField')).toBe('invoice_number');
    expect(first?.searchParams.get('sortDirection')).toBe('desc');
    expect(requests.list.every((url) => url.searchParams.get('pagination') === 'cursor')).toBe(true);
    await testInfo.attach('aut-1062-invoice-list-number-desc-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByText('RE-D-115')).toBeVisible();
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach('aut-1062-invoice-list-number-desc-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  const sameDayCluster = [
    { ...invoiceRows[0], id: 'inv-0001', invoice_number: 'RE-2026-0001', date: '2026-03-01T10:00:00.000Z' },
    { ...invoiceRows[0], id: 'inv-0012', invoice_number: 'RE-2026-0012', date: '2026-01-01T08:00:00.000Z' },
    { ...invoiceRows[0], id: 'inv-0011', invoice_number: 'RE-2026-0011', date: '2026-01-01T14:00:00.000Z' },
    { ...invoiceRows[0], id: 'inv-0010', invoice_number: 'RE-2026-0010', date: '2026-01-01T10:00:00.000Z' },
  ];

  test('AUT-967 scenario 1: WHEN the default invoice list opens with same-date issued invoices THEN they appear in invoice_number descending order', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const requests = await mockCursorList(page, { path: '/api/sales/invoices', rows: sameDayCluster, unpaged: 'array' });
    await openList(page, '');

    await expect(page.getByText('RE-2026-0012')).toBeVisible();
    const first = requests.list.find((url) => url.searchParams.get('pagination') === 'cursor');
    expect(first?.searchParams.get('sortField')).toBe('date');
    expect(first?.searchParams.get('sortDirection')).toBe('desc');

    const renderedNumbers = await page
      .locator('tbody tr[data-table-row="true"]')
      .evaluateAll((rows) => rows.map((row) => /RE-2026-\d{4}/.exec(row.textContent ?? '')?.[0] ?? null));
    expect(renderedNumbers).toEqual(['RE-2026-0001', 'RE-2026-0012', 'RE-2026-0011', 'RE-2026-0010']);
    await testInfo.attach('aut-967-invoice-list-same-date-desc-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-967 scenario 2: WHEN the invoice list is sorted by date ascending THEN same-date invoices appear in invoice_number ascending order', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const ascRows = [sameDayCluster[3], sameDayCluster[2], sameDayCluster[1], sameDayCluster[0]];
    const requests = await mockCursorList(page, { path: '/api/sales/invoices', rows: ascRows, unpaged: 'array' });
    await openList(page, '?sortField=date&sortDirection=asc');

    await expect(page.getByText('RE-2026-0010')).toBeVisible();
    const first = requests.list.find((url) => url.searchParams.get('pagination') === 'cursor');
    expect(first?.searchParams.get('sortField')).toBe('date');
    expect(first?.searchParams.get('sortDirection')).toBe('asc');

    const renderedNumbers = await page
      .locator('tbody tr[data-table-row="true"]')
      .evaluateAll((rows) => rows.map((row) => /RE-2026-\d{4}/.exec(row.textContent ?? '')?.[0] ?? null));
    expect(renderedNumbers).toEqual(['RE-2026-0010', 'RE-2026-0011', 'RE-2026-0012', 'RE-2026-0001']);
    await testInfo.attach('aut-967-invoice-list-same-date-asc-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-967 scenario 5: WHEN a new invoice is issued while the list is open THEN Liste aktualisieren appears in German without reshuffling', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const draftId = '600ad785-64af-43ce-9fbd-9ce37b2c0c41';
    const draftRow = {
      ...invoiceRows[0],
      id: draftId,
      status: 'DRAFT',
      invoice_number: null,
      draft_number: 'RE-D-1042',
      sales_order_id: 'so-1',
      items: [
        {
          id: 'item-1',
          description: 'Bremsbeläge',
          quantity: 1,
          unit_price: '100.00',
          tax_rate: '20.00',
          total_net: '100.00',
          total_tax: '20.00',
          total_gross: '120.00',
        },
      ],
    };
    const issuedRow = { ...draftRow, status: 'FINALIZED', invoice_number: 'RE-2026-0012' };
    let currentRows = [sameDayCluster[3], draftRow];

    await mockCursorList(page, {
      path: '/api/sales/invoices',
      rows: currentRows,
      unpaged: 'array',
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/capped-count'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(e2eCappedCountBody(currentRows.length)),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(e2eCursorPageBody(currentRows)),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${draftId}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(currentRows.find((row) => row.id === draftId) ?? draftRow),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-1'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'so-1', order_number: 'AU-2026-0001', status: 'COMPLETED', invoice_id: null }),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${draftId}/finalize`), async (route) => {
      currentRows = [issuedRow, sameDayCluster[3]];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(issuedRow),
      });
    });

    await openList(page, '');
    await expect(page.getByText('RE-2026-0010')).toBeVisible();
    await expect(page.getByText('RE-D-1042')).toBeVisible();

    await page.getByText('RE-D-1042').click();
    await expect(page).toHaveURL(new RegExp(`/sales/invoices/${draftId}/edit$`));

    await page.getByRole('button', { name: DE_SALES.invoices.draft.finalize }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: DE_SALES.invoiceEditor.finalizeDialog.confirm }).click();
    await expect(page).toHaveURL(new RegExp(`/sales/invoices/${draftId}$`));

    await page.locator('a[href="/sales/invoices"]').first().click();
    await expect(page).toHaveURL(/\/sales\/invoices$/);

    const refreshButton = page.getByRole('button', { name: DE_COMMON.dataTable.refreshList });
    await expect(refreshButton).toBeVisible();
    await expect(page.getByText('RE-D-1042')).toBeVisible();
    await expect(page.getByText('RE-2026-0012')).toHaveCount(0);
    await testInfo.attach('aut-967-invoice-list-refresh-button-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await refreshButton.click();
    await expect(page.getByText('RE-2026-0012')).toBeVisible();
  });

  // AUT-1089: WHEN the API returns 200 with 0 rows THEN the empty state is shown.
  test('WHEN the invoice list API returns 200 with 0 rows THEN 0 Treffer and Keine Ergebnisse are shown and no alert appears (default and number sort)', async ({ page }, testInfo) => {
    await mockCursorList(page, { path: '/api/sales/invoices', rows: [], unpaged: 'array' });

    await test.step('AUT-1089 default list shows 0 Treffer and Keine Ergebnisse at 1280px and 375px', async () => {
      await openList(page, '');

      await expect(page.getByTestId('data-table-count')).toHaveText('0 Treffer');
      await expect(page.getByText(DE_COMMON.dataTable.noResults)).toBeVisible();
      await testInfo.attach('invoice-list-empty-200-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.setViewportSize({ width: 375, height: 812 });
      await expect(page.getByText(DE_COMMON.dataTable.noResults)).toBeVisible();
      await testInfo.attach('invoice-list-empty-200-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    await test.step('AUT-1066 number-sorted infinite list shows the empty state without an alert (1280px)', async () => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await openList(page, '?sortField=invoice_number&sortDirection=asc');

      await expect(page.getByText(dataTable.noResults)).toBeVisible();
      await expect(page.getByRole('alert')).toHaveCount(0);
      await testInfo.attach('aut-1066-invoice-list-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    });
  });

  // AUT-1099: WHEN an issued invoice has been paid 50 of 120 THEN the list shows paid € 50,00, outstanding € 70,00, and Teilweise bezahlt (desktop and 375px).
  test('AUT-1099: WHEN issued invoices are paid 50 of 120 or unpaid THEN the list shows paid, outstanding, and Teilweise bezahlt only on the partial one at desktop and 375px', async ({
    page,
  }, testInfo) => {
    const balanceRows = [
      {
        ...invoiceRows[0],
        id: 'inv-partial',
        invoice_number: 'RE-2026-0003',
        status: 'ISSUED',
        total_gross: '120.00',
        paid_amount: '50.00',
        outstanding_amount: '70.00',
      },
      {
        ...invoiceRows[1],
        id: 'inv-unpaid',
        invoice_number: 'RE-2026-0004',
        status: 'ISSUED',
        total_gross: '120.00',
        paid_amount: '0.00',
        outstanding_amount: '120.00',
      },
      {
        ...invoiceRows[1],
        id: 'inv-paid',
        invoice_number: 'RE-2026-0005',
        status: 'PAID',
        total_gross: '120.00',
        paid_amount: '120.00',
        outstanding_amount: '0.00',
      },
      {
        ...invoiceRows[2],
        id: 'inv-draft',
        invoice_number: null,
        draft_number: 'RE-D-1042',
        status: 'DRAFT',
        total_gross: '120.00',
      },
    ];
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockCursorList(page, { path: '/api/sales/invoices', rows: balanceRows, unpaged: 'array' });
    await openList(page, '');

    await test.step('AUT-1099 partial RE-2026-0003 shows paid, outstanding and Teilweise bezahlt at 1280px, 1600px and 375px', async () => {
      const partialDesktopRow = page.locator('tbody tr[data-table-row="true"]').filter({ hasText: 'RE-2026-0003' });
      await expect(partialDesktopRow).toBeVisible();
      await expect(partialDesktopRow).toContainText('Offen');
      await expect(partialDesktopRow).toContainText(DE_SALES.invoices.paymentState.partiallyPaid);
      await expect(partialDesktopRow).toContainText(/€\s*50,00/);
      await expect(partialDesktopRow).toContainText(/€\s*70,00/);

      const totalHeader = page.locator('thead th').filter({ hasText: DE_SALES.invoices.list.columns.total });
      await expect(totalHeader).toBeVisible();
      const totalHeaderBox = await totalHeader.boundingBox();
      const scrollRegionBox = await scrollRegion(page).boundingBox();
      expect(totalHeaderBox).not.toBeNull();
      expect(scrollRegionBox).not.toBeNull();
      expect(totalHeaderBox!.x).toBeGreaterThanOrEqual(0);
      expect(totalHeaderBox!.x + totalHeaderBox!.width).toBeLessThanOrEqual(1280);
      expect(totalHeaderBox!.x + totalHeaderBox!.width).toBeLessThanOrEqual(scrollRegionBox!.x + scrollRegionBox!.width + 1);
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach('aut-1099-invoice-list-partial-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      // AUT-1587: below 2xl the Bezahlt column is hidden by CSS only; on a wide screen its cell shows the paid amount.
      await expect(page.locator('thead th').filter({ hasText: DE_SALES.invoices.list.columns.paid })).toBeHidden();
      await page.setViewportSize({ width: 1600, height: 900 });
      await expect(page.locator('thead th').filter({ hasText: DE_SALES.invoices.list.columns.paid })).toBeVisible();
      await expect(partialDesktopRow.getByRole('cell').filter({ hasText: /^€\s*50,00$/ })).toBeVisible();

      await page.setViewportSize({ width: 375, height: 812 });
      const partialMobileRow = page.locator('li[data-table-row="true"]').filter({ hasText: 'RE-2026-0003' });
      await expect(partialMobileRow).toBeVisible();
      await expect(partialMobileRow).toContainText(DE_SALES.invoices.paymentState.partiallyPaid);
      await expect(partialMobileRow).toContainText(/€\s*50,00/);
      await expect(partialMobileRow).toContainText(/€\s*70,00/);
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach('aut-1099-invoice-list-partial-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    await test.step('AUT-1099 unpaid RE-2026-0004 shows € 0,00 paid and € 120,00 outstanding at 1280px and 375px', async () => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await openList(page, '');

      const unpaidDesktopRow = page.locator('tbody tr[data-table-row="true"]').filter({ hasText: 'RE-2026-0004' });
      await expect(unpaidDesktopRow).toBeVisible();
      await expect(unpaidDesktopRow).toContainText('Offen');
      await expect(unpaidDesktopRow).not.toContainText(DE_SALES.invoices.paymentState.partiallyPaid);
      await expect(unpaidDesktopRow).toContainText(/€\s*0,00/);
      await expect(unpaidDesktopRow).toContainText(/€\s*120,00/);
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach('aut-1099-invoice-list-unpaid-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.setViewportSize({ width: 375, height: 812 });
      const unpaidMobileRow = page.locator('li[data-table-row="true"]').filter({ hasText: 'RE-2026-0004' });
      await expect(unpaidMobileRow).toBeVisible();
      await expect(unpaidMobileRow).toContainText('Offen');
      await expect(unpaidMobileRow).not.toContainText(DE_SALES.invoices.paymentState.partiallyPaid);
      await expect(unpaidMobileRow).toContainText(/€\s*0,00/);
      await expect(unpaidMobileRow).toContainText(/€\s*120,00/);
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach('aut-1099-invoice-list-unpaid-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });

  // AUT-1109: WHEN the Rechnungen list is viewed at 200% desktop zoom (1600px / 2 = 800px) THEN Betrag is reachable via obvious inner scroll with no page-level overflow.
  test('AUT-1109: WHEN the Rechnungen list is viewed at 200% desktop zoom (800px) THEN Betrag is reachable via obvious inner scroll without page overflow', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 800, height: 800 });
    await mockCursorList(page, { path: '/api/sales/invoices', rows: invoiceRows.slice(0, 5), unpaged: 'array' });
    await openList(page, '');

    const region = scrollRegion(page);
    await expect(region).toBeVisible();
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

    const fadeRight = page.getByTestId('table-scroll-fade-right');
    const fadeLeft = page.getByTestId('table-scroll-fade-left');
    await expect(fadeRight).toBeVisible();
    await expect(fadeLeft).toHaveCount(0);

    await region.evaluate((node) => node.scrollTo({ left: node.scrollWidth }));
    await expect(fadeLeft).toBeVisible();
    await expect(fadeRight).toHaveCount(0);

    const totalHeader = region.getByRole('columnheader', { name: DE_SALES.invoices.list.columns.total });
    await expect(totalHeader).toBeInViewport();
    await expect(region.getByText(/€\s*120,00/).first()).toBeInViewport();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

    await testInfo.attach('invoice-list-zoom-200-table-de-800', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  // AUT-1588: WHEN FINALIZED and ISSUED invoices are open or fully credited THEN list and phone card use Offen / Gutgeschrieben.
  test('AUT-1588: WHEN FINALIZED and ISSUED invoices have an open balance THEN both read Offen, and a fully credited one reads Gutgeschrieben at desktop and 375px', { tag: ['@golden-invoice'] }, async ({
    page,
  }, testInfo) => {
    const rows = [
      { ...invoiceRows[0], id: 'inv-fin', invoice_number: 'RE-2026-0010', status: 'FINALIZED', total_gross: '19900.00', paid_amount: '0.00', outstanding_amount: '19900.00' },
      { ...invoiceRows[1], id: 'inv-iss', invoice_number: 'RE-2026-0004', status: 'ISSUED', total_gross: '913.80', paid_amount: '0.00', outstanding_amount: '913.80' },
      { ...invoiceRows[2], id: 'inv-cred', invoice_number: 'RE-2026-0009', status: 'FINALIZED', total_gross: '120.00', paid_amount: '0.00', outstanding_amount: '0.00', credited_amount: '120.00' },
    ];
    await mockCursorList(page, { path: '/api/sales/invoices', rows, unpaged: 'array' });
    await page.setViewportSize({ width: 1280, height: 800 });
    await openList(page, '');

    const rowOf = (number: string) => page.locator('tbody tr[data-table-row="true"]').filter({ hasText: number });
    await expect(rowOf('RE-2026-0010')).toContainText(DE_SALES.invoices.paymentState.open);
    await expect(rowOf('RE-2026-0004')).toContainText(DE_SALES.invoices.paymentState.open);
    await expect(rowOf('RE-2026-0009')).toContainText(DE_SALES.invoices.paymentState.credited);
    await expect(page.locator('tbody')).not.toContainText('Abgeschlossen');
    await expect(page.locator('tbody')).not.toContainText('Ausgestellt');
    await testInfo.attach('aut-1588-invoice-status-open-credited-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await page.setViewportSize({ width: 375, height: 812 });
    const cardOf = (number: string) => page.locator('li[data-table-row="true"]').filter({ hasText: number });
    await expect(cardOf('RE-2026-0010')).toContainText(DE_SALES.invoices.paymentState.open);
    await expect(cardOf('RE-2026-0004')).toContainText(DE_SALES.invoices.paymentState.open);
    await expect(cardOf('RE-2026-0009')).toContainText(DE_SALES.invoices.paymentState.credited);
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach('aut-1588-invoice-status-open-credited-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

/** AUT-1587: overdue invoices are recognisable in the list (due date column, badge with days). Dates derive from the real clock. */
test.describe('Invoice list — overdue (AUT-1587)', () => {
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const customer = { id: 'cust-1', type: 'COMPANY', company_name: 'Muster Bau', first_name: 'Max', last_name: 'Mustermann' };
  const row = (id: string, number: string, status: string, dueDaysAgo: number, outstanding: string) => ({
    id,
    invoice_number: number,
    status,
    customer_id: 'cust-1',
    customer,
    date: daysAgo(dueDaysAgo + 14),
    due_date: daysAgo(dueDaysAgo),
    total_net: '890.00',
    total_tax: '178.00',
    total_gross: '1068.00',
    paid_amount: status === 'PAID' ? '1068.00' : '0.00',
    outstanding_amount: outstanding,
    items: [],
  });
  const rows = [
    row('inv-late', 'RE-2026-0007', 'FINALIZED', 14, '1068.00'),
    row('inv-paid', 'RE-2026-0008', 'PAID', 14, '0.00'),
    row('inv-credit', 'RE-2026-0009', 'FINALIZED', 14, '-20.00'),
    row('inv-future', 'RE-2026-0010', 'FINALIZED', -10, '1068.00'),
  ];
  // Answers the shell requests next to the list call, so error collection only sees this flow.
  const openList = async (page: Page) => {
    await page.route('**/api/me/sites', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
    await page.route('**/api/saved-views**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
    await new AutoCorePage(page, DE_SALES.invoices.list.newInvoice).navigate('/sales/invoices?sortField=due_date&sortDirection=asc');
  };

  test('WHEN the list is open on a phone THEN the overdue badge is shown on the card without horizontal scroll (375px)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await mockCursorList(page, { path: '/api/sales/invoices', rows, unpaged: 'array' });
    await openList(page);

    await expect(page.getByText('Überfällig · 14 Tage')).toHaveCount(1);
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach('aut-1587-invoice-list-overdue-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });
});
