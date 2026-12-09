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

  test('WHEN the list opens without a sort in the URL THEN it asks for the newest invoices first as a cursor list', async ({ page }) => {
    const requests = await mockCursorList(page, { path: '/api/sales/invoices', rows: invoiceRows, unpaged: 'array' });
    await openList(page, '');

    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    const first = requests.list.find((url) => url.searchParams.get('pagination') === 'cursor');
    expect(first?.searchParams.get('sortField')).toBe('date');
    expect(first?.searchParams.get('sortDirection')).toBe('desc');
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

  test('AUT-946: WHEN the count is visible before page one THEN invoice rows are not lasting skeleton placeholders', async ({
    page,
  }) => {
    const rows = invoiceRows.slice(0, 9);
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/capped-count'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(e2eCappedCountBody(9)),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices'), async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('pagination') !== 'cursor') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(e2eCursorPageBody(rows)),
      });
    });
    await openList(page, '?sortField=invoice_number&sortDirection=asc');
    await expect(page.getByTestId('data-table-count')).toHaveText('9 Treffer');
    await expect(page.locator('tbody .animate-pulse')).toHaveCount(0, { timeout: 350 });
    await expect(page.getByText('RE-2026-0001')).toBeVisible({ timeout: 5_000 });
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

  test.describe('at 375px', () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test('keeps the complete product draft number readable at 375px without UUID fragments', async ({ page }, testInfo) => {
      await expectDraftNumberFits(page, testInfo, 'aut-1027-invoice-list-draft-de-375');
    });

    test('keeps the product draft number readable at 375px in EN without a UUID prefix', async ({ page }, testInfo) => {
      await expectDraftNumberFits(page, testInfo, 'aut-1027-invoice-list-draft-en-375', 'en');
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

  test.describe('draft number at 390px', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('keeps the complete product draft number readable at 390px without UUID fragments', async ({ page }, testInfo) => {
      await expectDraftNumberFits(page, testInfo, 'aut-1027-invoice-list-draft-de-390');
    });
  });

  test.describe('draft number on desktop', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('shows the product draft number in the desktop invoice row without a UUID', async ({ page }, testInfo) => {
      await expectDraftNumberFits(page, testInfo, 'aut-1027-invoice-list-draft-de-1280');
    });
  });

  async function expectFramedCardsWithRightInset(page: Page, expectedStatusText: string) {
    const list = page.locator('ul[data-table-list="true"]');
    await expect(list).toBeVisible();
    const cards = page.locator('li[data-table-row="true"]');
    await expect(cards.first()).toBeVisible();

    const frame = await list.evaluate((ul) => {
      const style = getComputedStyle(ul);
      const rect = ul.getBoundingClientRect();
      return {
        borderRightWidth: parseFloat(style.borderRightWidth),
        borderLeftWidth: parseFloat(style.borderLeftWidth),
        borderTopWidth: parseFloat(style.borderTopWidth),
        borderBottomWidth: parseFloat(style.borderBottomWidth),
        right: rect.right,
        viewportWidth: document.documentElement.clientWidth,
      };
    });
    expect(frame.borderRightWidth).toBeGreaterThanOrEqual(1);
    expect(frame.borderLeftWidth).toBeGreaterThanOrEqual(1);
    expect(frame.borderTopWidth).toBeGreaterThanOrEqual(1);
    expect(frame.borderBottomWidth).toBeGreaterThanOrEqual(1);
    expect(frame.right).toBeLessThanOrEqual(frame.viewportWidth);

    const cardMetrics = await cards.evaluateAll((nodes, statusText) =>
      nodes.map((node) => {
        const cardRect = node.getBoundingClientRect();
        const badge = [...node.querySelectorAll('span')].find((el) => el.textContent?.trim() === statusText);
        const amount = [...node.querySelectorAll('div')].find((el) => el.children.length === 0 && el.textContent?.includes('120'));
        return {
          cardRight: cardRect.right,
          badgeRight: badge?.getBoundingClientRect().right ?? null,
          amountRight: amount?.getBoundingClientRect().right ?? null,
        };
      }),
    expectedStatusText);

    expect(cardMetrics.length).toBeGreaterThan(0);
    for (const metric of cardMetrics) {
      expect(metric.cardRight).toBeLessThanOrEqual(frame.right - frame.borderRightWidth + 0.5);
      expect(metric.badgeRight).not.toBeNull();
      expect(metric.amountRight).not.toBeNull();
      expect(metric.cardRight - metric.badgeRight!).toBeGreaterThanOrEqual(12);
      expect(metric.cardRight - metric.amountRight!).toBeGreaterThanOrEqual(12);
    }

    expect(await contentClippedByAncestor(list)).toEqual([]);
    expect(await pageOverflow(page)).toBe(0);
  }

  test('AUT-947 scenario 1: WHEN an ADMIN opens /sales/invoices at 375px in DE THEN each card right border is visible and status badge and amounts are inset', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockCursorList(page, { path: '/api/sales/invoices', rows: invoiceRows.slice(0, 10), unpaged: 'array' });
    await openList(page, '');

    await expectFramedCardsWithRightInset(page, 'Offen');
    await testInfo.attach('aut-947-invoice-card-inset-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-947 scenario 2: WHEN the same list is opened at 390px THEN the same inset and complete frame hold', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockCursorList(page, { path: '/api/sales/invoices', rows: invoiceRows.slice(0, 10), unpaged: 'array' });
    await openList(page, '');

    await expectFramedCardsWithRightInset(page, 'Offen');
    await testInfo.attach('aut-947-invoice-card-inset-de-390', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-947 scenario 3: WHEN the list is opened at 375px in EN THEN badge and amount typography still fits inside the card frame with no overflow', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript((storageKey) => {
      window.localStorage.setItem(storageKey, 'en');
    }, UI_LANGUAGE_STORAGE_KEY);
    await mockCursorList(page, { path: '/api/sales/invoices', rows: invoiceRows.slice(0, 10), unpaged: 'array' });
    await openList(page, '');

    await expectFramedCardsWithRightInset(page, 'Open');
    await testInfo.attach('aut-947-invoice-card-inset-en-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-947 scenario 4: WHEN the list is opened at desktop ~1400 THEN table layout matches pre-fix desktop behaviour', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await mockCursorList(page, { path: '/api/sales/invoices', rows: invoiceRows.slice(0, 10), unpaged: 'array' });
    await openList(page, '');

    await expect(page.locator('table')).toBeVisible();
    await expect(page.locator('ul[data-table-list="true"]')).toHaveCount(0);
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await expect(page.getByText('Offen').first()).toBeVisible();
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach('aut-947-invoice-table-de-1400', { body: await page.screenshot(), contentType: 'image/png' });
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

  test('AUT-1066: WHEN an infinite invoice list returns 200 with 0 rows THEN the empty state is shown', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockCursorList(page, { path: '/api/sales/invoices', rows: [], unpaged: 'array' });
    await openList(page, '?sortField=invoice_number&sortDirection=asc');

    await expect(page.getByText(dataTable.noResults)).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await testInfo.attach('aut-1066-invoice-list-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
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
      return wanted.length > 0 ? rows.filter((row) => wanted.includes(row.status)) : rows;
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

    test('WHEN ?filter_status=DRAFT,ISSUED is opened and a chip is removed THEN the remaining status stays and the removed one leaves the request', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      const requests = await mockStatusList(page);
      await openList(page, '?filter_status=DRAFT,ISSUED');

      await expect(page.getByTestId('invoice-quick-filter-draft')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('status-filter-chip-ISSUED')).toBeVisible();
      await expect(page.getByText('RE-D-1', { exact: true })).toBeVisible();
      await expect(page.getByText('RE-2026-0101')).toBeVisible();
      await expect(page.getByTestId('data-table-count')).toHaveText('4 Treffer');
      expect(cursorStatuses(requests)).toContain('DRAFT,ISSUED');
      await testInfo.attach('aut-1585-status-filter-two-chips-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

      await page.getByTestId('invoice-quick-filter-draft').click();
      await expect(page.getByTestId('invoice-quick-filter-draft')).toHaveAttribute('aria-pressed', 'false');
      await expect(page.getByTestId('status-filter-chip-ISSUED')).toBeVisible();
      await expect(page.getByText('RE-2026-0101')).toBeVisible();
      await expect(page.getByText('RE-D-1', { exact: true })).toHaveCount(0);
      await expect(page.getByTestId('data-table-count')).toHaveText('2 Treffer');
      await expect.poll(() => cursorStatuses(requests).at(-1)).toBe('ISSUED');
      await testInfo.attach('aut-1585-status-filter-chip-removed-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
      expect(problems).toEqual([]);
    });

    test('WHEN the quick filters Entwürfe and Offen are toggled THEN the URL, the request and the count follow and the chips are 44px high at 375px', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      const requests = await mockStatusList(page);
      await openList(page, '');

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

    test('WHEN Überfällig and Offen are toggled THEN the requests carry the derived OVERDUE and OPEN statuses and the chips show the state', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      const requests = await mockStatusList(page);
      await openList(page, '');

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

    test('WHEN ?filter_status has an unknown value THEN there is no chip, no status request and a visible hint', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      const requests = await mockStatusList(page);
      await openList(page, '?filter_status=BOGUS');

      await expect(page.getByText('RE-D-1', { exact: true })).toBeVisible();
      await expect(page.getByTestId('status-filter-chip-BOGUS')).toHaveCount(0);
      await expect(page.getByTestId('invoice-unknown-status-filter')).toHaveText('Unbekannter Statusfilter ignoriert: BOGUS');
      expect(cursorStatuses(requests).every((status) => status === null)).toBe(true);
      await testInfo.attach('aut-1585-status-filter-unknown-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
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

  // Dates and numbers are crossed so date asc, date desc and number asc are three different orders.
  const crossedDateRows = [
    {
      ...invoiceRows[0],
      id: 'inv-mar',
      invoice_number: 'RE-2026-0001',
      date: '2026-03-01T00:00:00.000Z',
      customer: { ...invoiceRows[0].customer, company_name: 'Firma März' },
    },
    {
      ...invoiceRows[0],
      id: 'inv-jan',
      invoice_number: 'RE-2026-0002',
      date: '2026-01-01T00:00:00.000Z',
      customer: { ...invoiceRows[0].customer, company_name: 'Firma Jänner' },
    },
    {
      ...invoiceRows[0],
      id: 'inv-feb',
      invoice_number: 'RE-2026-0003',
      date: '2026-02-01T00:00:00.000Z',
      customer: { ...invoiceRows[0].customer, company_name: 'Firma Februar' },
    },
  ];
  const dateDescNumbers = ['RE-2026-0001', 'RE-2026-0003', 'RE-2026-0002'];
  const dateAscNumbers = ['RE-2026-0002', 'RE-2026-0003', 'RE-2026-0001'];
  const numberAscNumbers = ['RE-2026-0001', 'RE-2026-0002', 'RE-2026-0003'];

  async function mockInvoicesInRequestedOrder(page: Page) {
    await mockCursorList(page, { path: '/api/sales/invoices', rows: crossedDateRows, unpaged: 'array' });
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices'), async (route) => {
      const url = new URL(route.request().url());
      const byNumber = url.searchParams.get('sortField') === 'invoice_number';
      const sign = url.searchParams.get('sortDirection') === 'asc' ? 1 : -1;
      const ordered = [...crossedDateRows].sort((left, right) => {
        const leftValue = byNumber ? (left.invoice_number ?? '') : left.date;
        const rightValue = byNumber ? (right.invoice_number ?? '') : right.date;
        return leftValue.localeCompare(rightValue) * sign;
      });
      if (url.searchParams.get('pagination') !== 'cursor') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ordered) });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(e2eCursorPageBody(ordered)),
      });
    });
  }

  const renderedNumbers = (page: Page) =>
    page.locator('[data-table-row="true"]').evaluateAll((rows) =>
      rows.map((row) => /RE-2026-\d{4}/.exec(row.textContent ?? '')?.[0] ?? null),
    );

  async function attachSortedList(page: Page, testInfo: TestInfo, stem: string, firstNumber: string) {
    const subject = page.getByText(firstNumber, { exact: true }).first();
    await expect(subject).toBeVisible();
    const desktop = await subject.boundingBox();
    expect(desktop).not.toBeNull();
    expect(desktop!.y + desktop!.height).toBeLessThanOrEqual(800);
    await testInfo.attach(`${stem}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(async () => {
      const mobileSubject = page.getByText(firstNumber, { exact: true }).first();
      await expect(mobileSubject).toBeVisible();
      const mobile = await mobileSubject.boundingBox();
      expect(mobile).not.toBeNull();
      expect(mobile!.x).toBeGreaterThanOrEqual(0);
      expect(mobile!.x + mobile!.width).toBeLessThanOrEqual(375);
      expect(mobile!.y).toBeGreaterThanOrEqual(0);
      expect(mobile!.y + mobile!.height).toBeLessThanOrEqual(812);
    }).toPass();
    await testInfo.attach(`${stem}-de-375`, { body: await page.screenshot(), contentType: 'image/png' });
  }

  test('AUT-1095: WHEN the invoice list is in its default Datum desc order and the user clicks Datum THEN the list sorts by date ascending and the header shows the asc indicator', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockInvoicesInRequestedOrder(page);
    await openList(page, '');

    const dateHeader = page.getByRole('columnheader', { name: /^Datum/ });
    const dateButton = page.getByRole('button', { name: DE_SALES.invoices.list.columns.date, exact: true });
    await expect.poll(() => renderedNumbers(page)).toEqual(dateDescNumbers);
    await expect(dateHeader).toHaveAttribute('aria-sort', 'descending');

    await dateButton.click();

    await expect.poll(() => renderedNumbers(page)).toEqual(dateAscNumbers);
    await expect(dateHeader).toHaveAttribute('aria-sort', 'ascending');
    await attachSortedList(page, testInfo, 'aut-1095-invoice-list-date-asc', 'RE-2026-0002');
  });

  test('AUT-1095: WHEN the user clicks Datum again THEN it returns to date descending', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockInvoicesInRequestedOrder(page);
    await openList(page, '');

    const dateHeader = page.getByRole('columnheader', { name: /^Datum/ });
    const dateButton = page.getByRole('button', { name: DE_SALES.invoices.list.columns.date, exact: true });
    await expect(dateHeader).toHaveAttribute('aria-sort', 'descending');
    await dateButton.click();
    await expect.poll(() => renderedNumbers(page)).toEqual(dateAscNumbers);
    await expect(dateHeader).toHaveAttribute('aria-sort', 'ascending');

    await dateButton.click();

    await expect.poll(() => renderedNumbers(page)).toEqual(dateDescNumbers);
    await expect(dateHeader).toHaveAttribute('aria-sort', 'descending');
    await attachSortedList(page, testInfo, 'aut-1095-invoice-list-date-desc', 'RE-2026-0001');
  });

  test('AUT-1095: WHEN the user sorts by number and then clicks Datum THEN the list sorts by date ascending', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockInvoicesInRequestedOrder(page);
    await openList(page, '');

    const numberButton = page.getByRole('button', { name: DE_SALES.invoices.list.columns.invoiceNumber, exact: true });
    const dateHeader = page.getByRole('columnheader', { name: /^Datum/ });
    const dateButton = page.getByRole('button', { name: DE_SALES.invoices.list.columns.date, exact: true });
    await expect(dateHeader).toHaveAttribute('aria-sort', 'descending');

    await numberButton.click();
    await expect.poll(() => renderedNumbers(page)).toEqual(numberAscNumbers);

    await dateButton.click();

    await expect.poll(() => renderedNumbers(page)).toEqual(dateAscNumbers);
    await expect(dateHeader).toHaveAttribute('aria-sort', 'ascending');
    await attachSortedList(page, testInfo, 'aut-1095-invoice-list-number-then-date-asc', 'RE-2026-0002');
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

  // AUT-1065: WHEN the invoice list renders at 200% zoom (1280px viewport) THEN the search placeholder is readable and the total is visible without horizontal scroll.
  test('WHEN the invoice list renders at 200% zoom (1280px viewport) THEN the search placeholder is readable and the total is visible without horizontal scroll', async ({ page }, testInfo) => {
    await mockCursorList(page, { path: '/api/sales/invoices', rows: invoiceRows.slice(0, 5), unpaged: 'array' });
    await page.setViewportSize({ width: 640, height: 800 });
    await openList(page, '');

    const searchInput = page.getByPlaceholder(DE_SALES.invoices.list.searchPlaceholder);
    await expect(searchInput).toBeVisible();
    const hiddenWidth = await searchInput.evaluate((node: HTMLInputElement) => {
      const style = getComputedStyle(node);
      const context = document.createElement('canvas').getContext('2d')!;
      context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const textWidth = context.measureText(node.placeholder).width;
      const room = node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return Math.max(0, Math.ceil(textWidth - room));
    });
    expect(hiddenWidth, 'pixels of invoice search placeholder cut off at 200% zoom').toBe(0);

    const firstTotal = page.getByText(/€\s*120,00|120,00\s*€/).first();
    await expect(firstTotal).toBeVisible();
    // The mobile cards are virtualized and re-measured, so a single boundingBox() read can land on a
    // node the list has just recycled; retry until the settled row is inside the 640px screen.
    await expect(async () => {
      const totalBox = await firstTotal.boundingBox();
      expect(totalBox).not.toBeNull();
      expect(totalBox!.x).toBeGreaterThanOrEqual(0);
      expect(totalBox!.x + totalBox!.width).toBeLessThanOrEqual(640);
    }).toPass();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

    await testInfo.attach('invoice-list-zoom-200-de-640', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByRole('columnheader', { name: DE_SALES.invoices.list.columns.total })).toBeVisible();
    await testInfo.attach('invoice-list-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  // AUT-1089: WHEN the invoice list is hard-reloaded and invoices exist THEN it does not flash "0 Treffer" / "Keine Ergebnisse.".
  test('WHEN the invoice list is hard-reloaded and invoices exist THEN it does not flash 0 Treffer or Keine Ergebnisse', async ({ page }, testInfo) => {
    let releaseList!: () => void;
    const listGate = new Promise<void>((resolve) => {
      releaseList = resolve;
    });
    const rows = invoiceRows.slice(0, 3);

    await mockCursorList(page, { path: '/api/sales/invoices', rows, unpaged: 'array' });
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices'), async (route) => {
      await listGate;
      const url = new URL(route.request().url());
      if (url.searchParams.get('pagination') !== 'cursor') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(e2eCursorPageBody(rows)),
      });
    });

    await page.goto('/sales/invoices');
    await expect(page.getByRole('heading', { level: 1, name: DE_SALES.invoices.list.title })).toBeVisible();
    await expect(page.getByText('0 Treffer')).toHaveCount(0);
    await expect(page.getByText(DE_COMMON.dataTable.noResults)).toHaveCount(0);

    releaseList();
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await expect(page.getByTestId('data-table-count')).toHaveText('3 Treffer');
    await testInfo.attach('invoice-list-hard-reload-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await testInfo.attach('invoice-list-hard-reload-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  // AUT-1089: WHEN the API returns 200 with 0 rows THEN the empty state is shown.
  test('WHEN the invoice list API returns 200 with 0 rows THEN 0 Treffer and Keine Ergebnisse are shown', async ({ page }, testInfo) => {
    await mockCursorList(page, { path: '/api/sales/invoices', rows: [], unpaged: 'array' });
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

  // AUT-1099: WHEN an issued invoice has been paid 50 of 120 THEN the list shows paid € 50,00, outstanding € 70,00, and Teilweise bezahlt (desktop and 375px).
  test('AUT-1099: WHEN an issued invoice is paid 50 of 120 THEN the list shows paid, outstanding, and Teilweise bezahlt at desktop and 375px', async ({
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

  // AUT-1099: WHEN an issued invoice is unpaid THEN paid is € 0,00, outstanding is the remaining gross, and status reads Offen (no Teilweise bezahlt).
  test('AUT-1099: WHEN an issued invoice is unpaid THEN the list shows € 0,00 paid and € 120,00 outstanding without Teilweise bezahlt at desktop and 375px', async ({
    page,
  }, testInfo) => {
    const unpaidRows = [
      {
        ...invoiceRows[1],
        id: 'inv-unpaid',
        invoice_number: 'RE-2026-0004',
        status: 'ISSUED',
        total_gross: '120.00',
        paid_amount: '0.00',
        outstanding_amount: '120.00',
      },
    ];
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockCursorList(page, { path: '/api/sales/invoices', rows: unpaidRows, unpaged: 'array' });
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
  test('AUT-1588: WHEN FINALIZED and ISSUED invoices have an open balance THEN both read Offen, and a fully credited one reads Gutgeschrieben at desktop and 375px', async ({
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

  // AUT-1588: WHEN the list is filtered by FINALIZED THEN the credited row keeps its Gutgeschrieben badge next to the Offen chip.
  test('AUT-1588: WHEN filtered by FINALIZED THEN a fully credited row still reads Gutgeschrieben and the status column stays', async ({
    page,
  }, testInfo) => {
    const rows = [
      { ...invoiceRows[0], id: 'inv-fin', invoice_number: 'RE-2026-0010', status: 'FINALIZED', total_gross: '19900.00', paid_amount: '0.00', outstanding_amount: '19900.00' },
      { ...invoiceRows[2], id: 'inv-cred', invoice_number: 'RE-2026-0009', status: 'FINALIZED', total_gross: '120.00', paid_amount: '0.00', outstanding_amount: '0.00', credited_amount: '120.00' },
    ];
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockCursorList(page, { path: '/api/sales/invoices', rows, unpaged: 'array' });
    await openList(page, '?filter_status=FINALIZED');

    await expect(page.getByTestId('status-filter-chip-FINALIZED')).toHaveText(DE_SALES.invoices.paymentState.open);
    const credited = page.locator('tbody tr[data-table-row="true"]').filter({ hasText: 'RE-2026-0009' });
    await expect(credited).toContainText(DE_SALES.invoices.paymentState.credited);
    await testInfo.attach('aut-1588-invoice-filtered-finalized-credited-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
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

  test('WHEN an open invoice is past its due date THEN the list shows the due date and "Überfällig · 14 Tage" only for that invoice (1280px)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockCursorList(page, { path: '/api/sales/invoices', rows, unpaged: 'array' });
    await openList(page);

    await expect(page.getByRole('columnheader', { name: new RegExp(DE_SALES.invoices.list.columns.dueDate) })).toBeVisible();
    await expect(page.getByText('Überfällig · 14 Tage')).toHaveCount(1);
    await expect(page.getByRole('row', { name: /RE-2026-0007/ }).getByText('Überfällig · 14 Tage')).toBeVisible();
    await expect(page.locator('tbody').getByText(/Überfällig/)).toHaveCount(1);
    await testInfo.attach('aut-1587-invoice-list-overdue-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });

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
