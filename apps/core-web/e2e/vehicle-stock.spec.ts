import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse, createMockVehicleStockRow } from './utils/mock-factories';
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock';
import { DE_COMMON } from './helpers/de-common';
import { deVehicleStock } from '../src/test/de-vehicleStock';
import { mockCursorList, requestedBlocks } from './utils/cursor-list-mock';
import { contentClippedByAncestor, controlsShorterThan44, expectNoPageScroll, pageOverflow } from './utils/phone-layout';
import { trackErrors } from './utils/track-errors';

/**
 * Blueprint Validation Suite — Vehicle Stock Module
 */
test.describe('Blueprint: Vehicle Stock Module', () => {
  test('list page renders and follows golden rules', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle);
    const stockRow = createMockVehicleStockRow();

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([stockRow])),
      });
    });

    await corePage.navigate('/vehicle-stock');

    await corePage.verifyHeaderConsistency(DE_VEHICLE_STOCK.stockList.title);
    await expect(corePage.dataTable).toBeVisible();
    await corePage.openRowDetails('Volkswagen Golf');
    await expect(page).toHaveURL(new RegExp(`/vehicle-stock/${stockRow.id}`));
  });

  test('draft purchase rows open the purchase page and expose Delete', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle);
    const draftRow = createMockVehicleStockRow({
      id: 'draft-purchase-123',
      make: 'Audi',
      model: 'A4',
      vin: 'WAUZZZ8K8DA000002',
      plate: null,
      stock_status: 'PURCHASE_DRAFT',
      draft_purchase_id: 'draft-purchase-123',
    });
    const stockRow = createMockVehicleStockRow();

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([draftRow, stockRow])),
      });
    });

    await corePage.navigate('/vehicle-stock');

    const draftTableRow = page.locator('[data-table-row="true"]').filter({ hasText: 'Audi A4' }).first();
    await expect(draftTableRow.getByRole('button', { name: deVehicleStock.stockList.draftDelete })).toBeVisible();

    const deleteRequest = page.waitForRequest(
      (req) =>
        req.method() === 'DELETE' &&
        req.url().includes('/api/vehicle-purchases/draft-purchase-123'),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/draft-purchase-123'),
      async (route) => {
        if (route.request().method() === 'DELETE') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'draft-purchase-123' }) });
        }
        return route.fallback();
      },
    );
    await draftTableRow.getByRole('button', { name: deVehicleStock.stockList.draftDelete }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm.getByText(deVehicleStock.stockList.deleteDraftTitle)).toBeVisible();
    await confirm.getByRole('button', { name: DE_VEHICLE_STOCK.shared.delete }).click();
    await deleteRequest;

    const stockTableRow = page.locator('[data-table-row="true"]').filter({ hasText: 'Volkswagen Golf' }).first();
    await expect(stockTableRow.getByRole('button', { name: deVehicleStock.stockList.draftDelete })).toHaveCount(0);

    await corePage.openRowDetails('Audi A4');
    await expect(page).toHaveURL(/\/vehicle-stock\/purchases\/draft-purchase-123/);
  });
});

/**
 * Infinite-scroll pilot (AUT-890, ADR-0035): dealer stock with a draft-free status scrolls in blocks of 50 (cap 2,000);
 * "all statuses" keeps its pages. Demo data only, every API response is mocked.
 */
test.describe('Vehicle stock — infinite list (AUT-890)', () => {
  const stockRows = Array.from({ length: 120 }, (_, index) => {
    const number = String(index).padStart(3, '0');
    return createMockVehicleStockRow({
      id: `stock-${number}`,
      make: `Marke${number}`,
      // Every third model wraps on a phone, so the cards get different heights.
      model: index % 3 === 0 ? `Sportback Quattro Competition Edition Limited ${number}` : `Modell${number}`,
      vin: `VIN${number}`,
      plate: `W-${number}`,
    });
  });
  const dataTable = DE_COMMON.dataTable;
  const scrollRegion = (page: Page) => page.getByRole('region', { name: dataTable.scrollRegion });
  const pageButtons = (page: Page) => page.getByRole('button', { name: dataTable.next, exact: true });

  // Scenario 1: the next block loads from scrolling alone; page buttons are only there for the "all statuses" offset list.
  test('WHEN the vehicle list is scrolled to the end of the first block THEN the next block loads without page buttons', async ({ page }, testInfo) => {
    const requests = await mockCursorList(page, { path: '/api/vehicle-stock', rows: stockRows });
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate('/vehicle-stock');

    // "All statuses" keeps the offset list: pages stay.
    await expect(page.getByText('Marke000')).toBeVisible();
    await expect(pageButtons(page)).toBeVisible();
    expect(requests.list[0].searchParams.get('pagination')).toBeNull();

    await page.getByRole('combobox', { name: DE_VEHICLE_STOCK.stockList.statusFilterAria }).click();
    await page.getByRole('option', { name: 'Auf Lager' }).click();

    await expect(pageButtons(page)).toHaveCount(0);
    await expect(page.getByTestId('data-table-count')).toHaveText('120 Treffer');
    const first = requests.list.find((url) => url.searchParams.get('pagination') === 'cursor');
    expect(Object.fromEntries(first?.searchParams ?? [])).toEqual({ pagination: 'cursor', limit: '50', stock_status: 'IN_STOCK' });

    // Scrolling to the end loads block 2 (rows 50-99), then block 3 (rows 100-119) and reaches the real end of the list.
    const region = scrollRegion(page);
    await expect(async () => {
      await region.evaluate((element) => element.scrollTo(0, element.scrollHeight));
      expect(requests.list.some((url) => url.searchParams.get('cursor') === 'offset:50')).toBe(true);
    }).toPass();
    await expect(page.getByText(/Marke0(?:5\d|6\d|7\d|8\d|9\d)/).first()).toBeVisible();
    await expect(pageButtons(page)).toHaveCount(0);
    await testInfo.attach('aut890-vehicle-stock-infinite-next-block-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await expect(async () => {
      await region.evaluate((element) => element.scrollTo(0, element.scrollHeight));
      await expect(page.getByText('Marke119')).toBeVisible({ timeout: 500 });
    }).toPass();
    expect([...requestedBlocks(requests)].sort()).toEqual([null, 'offset:100', 'offset:50'].sort());
    await expect(page.getByTestId('data-table-announcement')).toHaveText('Ende der Liste, 120 Zeilen geladen.');
    await expect(pageButtons(page)).toHaveCount(0);
  });

  // AUT-1731: the hidden location column is named like the report and the detail.
  test('AUT-1731: WHEN the Spalten menu enables the location column THEN the header reads Stellplatz, not Standort', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await mockCursorList(page, { path: '/api/vehicle-stock', rows: stockRows.slice(0, 5) });
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate('/vehicle-stock');
    await expect(page.getByText('Marke000')).toBeVisible();
    await page.getByRole('button', { name: /Spalten/ }).first().click();
    await page.getByRole('menuitemcheckbox', { name: 'Stellplatz' }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('columnheader', { name: 'Stellplatz' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Standort' })).toHaveCount(0);
    await testInfo.attach('vehicle-stock-list-location-column-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  // Scenario 5: at 375px the list is a card list that renders only the cards near the viewport, measured per card.
  test.describe('at 375px', () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test('WHEN the viewport is 375px THEN the cards virtualize with variable heights and stay at least 44px tappable', async ({ page }, testInfo) => {
      const requests = await mockCursorList(page, { path: '/api/vehicle-stock', rows: stockRows });

      await test.step('cards virtualize with variable heights and stay at least 44px tappable', async () => {
        await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate('/vehicle-stock?filter_stock_status=IN_STOCK');

        const cards = page.locator('li[data-table-row="true"]');
        await expect(cards.first()).toBeVisible();
        await expect(page.locator('table')).toHaveCount(0);

        // 50 rows are loaded; only the cards around the viewport are in the DOM.
        const initialRendered = await cards.count();
        expect(initialRendered).toBeGreaterThan(3);
        expect(initialRendered).toBeLessThan(50);

        // The status select is the only way to reach the infinite list: it is a touch target too.
        const statusSelect = page.getByRole('combobox', { name: DE_VEHICLE_STOCK.stockList.statusFilterAria });
        const selectBox = await statusSelect.boundingBox();
        expect(selectBox?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect((selectBox?.x ?? 0) + (selectBox?.width ?? 0)).toBeLessThanOrEqual(375);

        // Scrolling the page loads the next block and still renders only a window of the cards.
        const loadMore = page.getByRole('button', { name: dataTable.infinite.loadMore });
        const loadMoreBox = await loadMore.boundingBox();
        expect(loadMoreBox?.height ?? 0).toBeGreaterThanOrEqual(44);
        await expect(async () => {
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          expect(requests.list.some((url) => url.searchParams.get('cursor') === 'offset:50')).toBe(true);
        }).toPass();
        await expect.poll(() => cards.count()).toBeLessThan(50);
        let rendered = 0;
        let boxes: { cardHeight: number; tapHeight: number; tapWidth: number }[] = [];
        // Measure again until the virtual list has settled: right after the scroll it can still be mounting a card.
        await expect(async () => {
          rendered = await cards.count();
          expect(rendered).toBeGreaterThan(3);
          boxes = await cards.evaluateAll((nodes) =>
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
        }).toPass();
        expect(await pageOverflow(page)).toBe(0);

        await testInfo.attach('aut890-vehicle-stock-virtualized-cards-metrics-de-375', {
          body: JSON.stringify({ totalRows: stockRows.length, renderedRows: rendered, minimumTapHeight: Math.min(...boxes.map((box) => box.tapHeight)), minimumTapWidth: Math.min(...boxes.map((box) => box.tapWidth)) }, null, 2),
          contentType: 'application/json',
        });
        await testInfo.attach('aut890-vehicle-stock-virtualized-cards-de-375', {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      });

      await test.step('stock_status sort loads the next block without page buttons', async () => {
        requests.list.length = 0;
        requests.count.length = 0;
        await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(
          '/vehicle-stock?filter_stock_status=IN_STOCK&sortField=stock_status&sortDirection=asc',
        );

        await expect(page.locator('li[data-table-row="true"]').first()).toBeVisible();
        await expect(pageButtons(page)).toHaveCount(0);
        expect(
          requests.list.some(
            (url) =>
              url.searchParams.get('pagination') === 'cursor' &&
              url.searchParams.get('sortField') === 'stock_status',
          ),
        ).toBe(true);

        await expect(async () => {
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          expect(requests.list.some((url) => url.searchParams.get('cursor') === 'offset:50')).toBe(true);
        }).toPass();
        await expect(pageButtons(page)).toHaveCount(0);

        await testInfo.attach('vehicle-stock-status-sort-infinite-de-375', {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      });
    });
  });

  test('AUT-1066: WHEN /vehicle-stock infinite list returns 403 THEN it shows Keine Berechtigung without empty state or retry loop', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    let listCalls = 0;
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/capped-count'), async (route) => {
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 403, code: 'HTTP_403', message: 'Forbidden' }),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), async (route) => {
      listCalls += 1;
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 403, code: 'HTTP_403', message: 'Forbidden' }),
      });
    });

    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate('/vehicle-stock?filter_stock_status=IN_STOCK');

    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('Keine Berechtigung');
    await expect(page.getByText(dataTable.noResults)).toHaveCount(0);
    await expect(page.getByRole('button', { name: dataTable.loading.retry })).toHaveCount(0);
    expect(listCalls).toBe(1);
    await testInfo.attach('aut-1066-vehicle-stock-403-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  for (const width of [1280, 375]) {
    test(`AUT-2265: WHEN a vehicle stock detail is opened at ${width}px THEN no ZB I explanation paragraph is shown`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/veh-1'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'veh-1', make: 'Audi', model: 'A4', year: 2021, vin: 'WAUZZZ8K9BA000001', stock_status: 'IN_STOCK',
            cost_basis: '15000.00', mileage: 42000, color: 'Schwarz', key_number: null, registration_certificate_no: null,
            reserved_for_customer: null, ledger_entries: [],
          }),
        }),
      );

      await new AutoCorePage(page, deVehicleStock.stockDetail.sell).navigate('/vehicle-stock/veh-1');
      await expect(page.getByText('Zulassungsbescheinigung Teil I (ZB I)')).toBeVisible();
      await expect(page.getByText('ist die Zulassungsbescheinigung Teil I', { exact: false })).toHaveCount(0);
      await expect(page.getByText('Typgenehmigungsdokument', { exact: false })).toHaveCount(0);
      if (width === 375) await expectNoPageScroll(page);
      await testInfo.attach(`stock-detail-no-zb1-paragraph-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    });
  }

  test('AUT-708: WHEN Cmd+K is opened on vehicle stock detail THEN registry actions appear at 1280px and 375px', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/veh-1'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'veh-1',
          make: 'Audi',
          model: 'A4',
          year: 2021,
          vin: 'WAUZZZ8K9BA000001',
          stock_status: 'IN_STOCK',
          cost_basis: '15000.00',
          mileage: 42000,
          color: 'Schwarz',
          key_number: null,
          registration_certificate_no: null,
          reserved_for_customer: null,
          ledger_entries: [],
        }),
      });
    });

    await new AutoCorePage(page, deVehicleStock.stockDetail.sell).navigate('/vehicle-stock/veh-1');
    await expect(page.getByRole('button', { name: deVehicleStock.stockDetail.sell })).toBeEnabled();

    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(deVehicleStock.stockDetail.sell)).toBeVisible();
    await expect(dialog.getByText(deVehicleStock.stockDetail.stockPrep)).toBeVisible();
    await testInfo.attach('vehicle-stock-detail-palette-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(dialog.getByText(deVehicleStock.stockDetail.sell)).toBeVisible();
    await testInfo.attach('vehicle-stock-detail-palette-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-708: WHEN a focused draft row is deleted from Cmd+K THEN the registry confirm opens at 1280px and 375px', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const draftRow = createMockVehicleStockRow({
      id: 'draft-purchase-123',
      make: 'Audi',
      model: 'A4',
      vin: 'WAUZZZ8K8DA000002',
      plate: null,
      stock_status: 'PURCHASE_DRAFT',
      draft_purchase_id: 'draft-purchase-123',
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([draftRow])),
      });
    });

    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate('/vehicle-stock');
    await page.locator('[data-row-id="draft-purchase-123"]').click({ button: 'right' });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog');
    const deleteAction = palette.locator('[data-action-id="vehicleStock.deleteDraft"]');
    await expect(deleteAction).toBeVisible();
    await deleteAction.click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm.getByText(deVehicleStock.stockList.deleteDraftTitle)).toBeVisible();
    await expect(confirm.getByText(deVehicleStock.stockList.deleteDraftConfirm)).toBeVisible();
    await testInfo.attach('vehicle-stock-delete-draft-confirm-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(confirm.getByText(deVehicleStock.stockList.deleteDraftTitle)).toBeVisible();
    await testInfo.attach('vehicle-stock-delete-draft-confirm-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

/** AUT-1694: purchase drafts are marked as drafts and live behind their own filter, not among the vehicles. */
test.describe('Vehicle stock — purchase drafts (AUT-1694)', () => {
  const draftRow = createMockVehicleStockRow({
    id: 'draft-purchase-9',
    make: 'Skoda',
    model: 'Octavia',
    vin: 'TMBJG7NE0J0000009',
    plate: null,
    stock_status: 'PURCHASE_DRAFT',
    draft_purchase_id: 'draft-purchase-9',
    purchase_number: 'VP-2026-0009',
    created_at: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
  });
  const stockRow = createMockVehicleStockRow();

  async function mockList(page: Page) {
    const statuses: (string | null)[] = [];
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      );
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), async (route) => {
      const status = new URL(route.request().url()).searchParams.get('stock_status');
      statuses.push(status);
      const rows = status === 'PURCHASE_DRAFT' ? [draftRow] : status === 'ON_ORDER' ? [] : [stockRow];
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse(rows)) });
    });
    return statuses;
  }

  for (const [width, height] of [
    [1280, 800],
    [375, 812],
  ] as const) {
    test(`WHEN the draft filter is chosen THEN drafts show badge, VP number, age and a delete button (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height });
      const errors = trackErrors(page);
      const statuses = await mockList(page);
      await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate('/vehicle-stock');

      await expect(page.getByText('Volkswagen Golf')).toBeVisible();
      await expect(page.getByText('Skoda Octavia')).toHaveCount(0);
      await testInfo.attach(`vehicle-stock-default-vehicles-only-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.getByRole('combobox', { name: deVehicleStock.stockList.statusFilterAria }).click();
      await page.getByRole('option', { name: 'Ankauf-Entwurf' }).click();

      const draft = page.getByTestId('stock-draft-status');
      await expect(draft).toContainText('Ankauf-Entwurf');
            await expect(page.getByTestId('stock-draft-stale-badge')).toBeVisible();
      await expect(draft).toBeVisible();
      const details = page.getByTestId('stock-draft-details');
      await expect(details).toContainText('VP-2026-0009 · angelegt vor 10 Tagen');
      await expect(details.getByRole('button', { name: deVehicleStock.stockList.draftDelete })).toBeVisible();
      await expect(page.getByText('Bestellt')).toHaveCount(0);
      expect(statuses).toContain('PURCHASE_DRAFT');
      if (width === 375) {
        await expectNoPageScroll(page);
        expect(await contentClippedByAncestor(page.locator('main')), 'clipped content').toEqual([]);
        expect(await controlsShorterThan44(details), 'controls under 44px').toEqual([]);
        const title = page.getByText('Skoda Octavia');
        expect((await title.boundingBox())?.width ?? 0, 'title width').toBeGreaterThan(100);
      }
      expect(errors).toEqual([]);
      await testInfo.attach(`vehicle-stock-draft-filter-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }
});

/** AUT-3600: the yard view. Two equal models must be told apart, and status, km and price need no sideways scrolling. */
test.describe('Vehicle stock — yard view (AUT-3600)', () => {
  const twins = [
    createMockVehicleStockRow({ id: 'twin-1', make: 'Audi', model: 'A4', year: 2020, mileage: 80000, color: 'Grau', plate: 'W-123AB', vin: 'WAUZZZ8K9BA008995', stock_status: 'RESERVED', listing_price_gross_eur: 18900 }),
    createMockVehicleStockRow({ id: 'twin-2', make: 'Audi', model: 'A4', year: 2020, mileage: 142000, color: 'Schwarz', plate: 'G-77XY', vin: 'WAUZZZ8K9BA001234', stock_status: 'IN_STOCK', listing_price_gross_eur: 14500 }),
  ];

  test('AUT-3600 WHEN two equal models are listed at 390px THEN each card shows km, colour, plate and VIN end without page scroll', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockCursorList(page, { path: '/api/vehicle-stock', rows: twins });
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate('/vehicle-stock');

    const cards = page.locator('li[data-table-row="true"]');
    await expect(cards.nth(0)).toContainText('2020 · 80.000 km · Grau · W-123AB · …8995');
    await expect(cards.nth(1)).toContainText('2020 · 142.000 km · Schwarz · G-77XY · …1234');
    await expectNoPageScroll(page);
    await testInfo.attach('aut3600-stock-cards-equal-models-de-390', { body: await page.screenshot(), contentType: 'image/png' });
  });

  for (const width of [768, 1440]) {
    test(`AUT-3600 WHEN the vehicle list is opened at ${width}px THEN status, km and price are visible without sideways scrolling`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 1024 });
      await mockCursorList(page, { path: '/api/vehicle-stock', rows: twins });
      await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate('/vehicle-stock');

      const row = page.locator('tr[data-table-row="true"]').first();
      await expect(row).toBeVisible();
      for (const text of ['80.000', 'W-123AB', '18.900']) {
        await expect(row.getByText(text)).toBeInViewport({ ratio: 1 });
      }
      await expect(row.getByText('Reserviert', { exact: true })).toBeInViewport({ ratio: 1 });
      expect(await pageOverflow(page)).toBe(0);
      const search = page.getByPlaceholder(deVehicleStock.stockList.searchPlaceholder);
      await expect.poll(async () => Math.round((await search.boundingBox())?.width ?? 0)).toBeGreaterThanOrEqual(240);
      await testInfo.attach(`aut3600-stock-list-key-columns-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }
});
