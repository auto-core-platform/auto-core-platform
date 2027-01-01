import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { inventoryHistoryPage } from './helpers/inventory-history-page'
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_INVENTORY } from './helpers/de-inventory';
import { DE_COMMON } from './helpers/de-common';
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };
import enSettings from '../../../locales/en/settings.json' with { type: 'json' };
import enInventory from '../../../locales/en/inventory.json' with { type: 'json' };
import enCommon from '../../../locales/en/common.json' with { type: 'json' };
import { mockCursorList, requestedBlocks } from './utils/cursor-list-mock';
import { createMockInventoryItem, createMockListResponse } from './utils/mock-factories';
import { trackFlowErrors } from './helpers/flow-errors';
import { trackErrors } from './utils/track-errors';
import { expectNoPageScroll, pageOverflow } from './utils/phone-layout';
import { REALTIME_RESYNC_MIN_INTERVAL_MS } from '../src/features/realtime/resync-interval';
import type { InventoryPriceOperationDto } from '../src/api/inventory-price-operations';

const DE_NAV_SEARCH_PLACEHOLDER = 'Teile, Kunden, Fahrzeuge, Aufträge…';
const RUN_SEEDED_SMOKE_TESTS = process.env.E2E_LIVE_BACKEND === 'true';

function priceOperation(sku: string): InventoryPriceOperationDto {
  const acceptedAt = new Date().toISOString();
  return {
    key: sku,
    itemId: sku,
    sku,
    partName: sku,
    brand: null,
    partNumber: null,
    state: 'APPLIED',
    kind: 'UPDATE',
    expectedRevision: 4,
    retail_price: '101.00',
    basis_retail_price: '100.00',
    acceptedAt,
    finalAt: acceptedAt,
    errorCode: null,
  };
}

function priceDiscoveryPage(data: InventoryPriceOperationDto[]) {
  return { data, meta: { limit: 50, hasNextPage: false, nextCursor: null } };
}

/**
 * Inventory — Smoke Tests (seed-based)
 *
 * These tests rely on the live database seed being present.  They are intentionally
 * lightweight: they verify the page loads and the known seed SKU is visible.
 * They do NOT validate Golden Rules — see the Blueprint suite in core-workflows.spec.ts.
 *
 * Run these against a fully seeded environment to catch regressions in the
 * real data flow.
 */
test.describe('Inventory — Smoke Tests (seed-based)', () => {
  test.skip(
    !RUN_SEEDED_SMOKE_TESTS,
    'Seed-based smoke tests require E2E_LIVE_BACKEND=true and a seeded backend.',
  );

  const SEED_SKU = '06J-115-403-Q';

  test('should display inventory list and open item details sheet', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Artikel');
    await corePage.navigate('/inventory');

    await expect(page.getByRole('heading', { name: DE_INVENTORY.partsList.title })).toBeVisible();
    await expect(page.getByRole('cell', { name: SEED_SKU }).first()).toBeVisible();

    // Use the POM row-click helper — validates the Golden Rule data attribute too
    await corePage.openRowDetails(SEED_SKU);
  });

  test('should allow searching for parts by SKU', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Artikel');
    await corePage.navigate('/inventory');

    const searchInput = page.getByPlaceholder(DE_INVENTORY.partsList.searchPlaceholder);
    await searchInput.fill(SEED_SKU);

    await expect(page.getByRole('cell', { name: SEED_SKU }).first()).toBeVisible();
  });

  test('should find the seed SKU when it is typed without separators (AUT-1447)', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Artikel');
    await corePage.navigate('/inventory');

    await page.getByPlaceholder(DE_INVENTORY.partsList.searchPlaceholder).fill('06j115403q');

    await expect(page.getByRole('cell', { name: SEED_SKU }).first()).toBeVisible();
  });
});

/**
 * Inventory — Blueprint Validation (mocked, deterministic)
 *
 * These tests mock the API so they run reliably in any environment.
 * They validate Golden Rules and resilience behaviours.
 */
test.describe('Inventory — Blueprint Validation (mocked)', () => {
  test('should not crash when the Brands API returns malformed data', async ({ page }) => {
    // Mock first, then navigate (network isolation)
    // Mock /api/inventory so this test does NOT depend on the real backend
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([])),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });

    // Mock /api/brands with deliberately malformed data — the resilience target
    await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: 'this-should-be-an-array-but-is-a-string' }),
      });
    });

    await page.goto('/inventory');
    await page.waitForLoadState('networkidle');

    // The page MUST NOT crash or go blank
    await expect(page.getByPlaceholder(DE_INVENTORY.partsList.searchPlaceholder)).toBeVisible({
      timeout: 20_000,
    });
  });

  test('WHEN „of1007" is searched on /inventory THEN OF-1007-MAH is listed and no console or network errors occur', async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const failedRequests: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    page.on('requestfailed', (request) => failedRequests.push(`${request.method()} ${request.url()}`));
    page.on('response', (response) => {
      if (response.status() >= 400) failedRequests.push(`${response.status()} ${response.url()}`);
    });

    // The backend matches the separator-free SKU (sku_search); this mock stands in for it.
    const squash = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
    const requests = await mockCursorList(page, {
      path: '/api/inventory',
      rows: [
        createMockInventoryItem({ id: '145f55ae-6b3c-5624-b25d-13401444be38', sku: 'OF-1007-MAH', name: 'Oelfilter Mahle' }),
        createMockInventoryItem({ id: 'f11d434f-1f15-5f59-975d-212b466f48a9', sku: 'ZZ-9999-OTHER', name: 'Other part' }),
      ],
      filterRows: (rows, params) => {
        const needle = squash(params.get('search') ?? '');
        return needle ? rows.filter((row) => squash(row.sku).includes(needle)) : rows;
      },
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });
    for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups', '/api/brands']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
      route.fulfill({ json: priceDiscoveryPage([]) }),
    );

    await page.goto('/inventory?filter_name=of1007');

    const row = page.locator('[data-table-row="true"]').filter({ hasText: 'OF-1007-MAH' });
    await expect(row).toBeVisible();
    await expect(page.getByText('ZZ-9999-OTHER')).toHaveCount(0);
    expect(requests.list.some((url) => url.searchParams.get('search') === 'of1007')).toBe(true);
    await testInfo.attach('inventory-sku-search-of1007-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(consoleErrors, 'console errors').toEqual([]);
    expect(failedRequests, 'failed requests').toEqual([]);
  });
});

test.describe('Inventory — empty location (AUT-1470)', () => {
  test('WHEN an item has no stock location THEN Lagerort and Standardplatz stay blank, no "k. A."/"N/A", and 0 stock shows only "Nicht auf Lager"', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockCursorList(page, {
      path: '/api/inventory',
      rows: [
        createMockInventoryItem({
          id: '1305e8e3-a201-5d40-b7fb-6da76e320e44',
          sku: 'AF-1012-HEL',
          name: 'Luftfilter',
          quantity_available: 0,
          status: 'OUT_OF_STOCK',
          warehouse_location: null,
          default_location: null,
        }),
      ],
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups', '/api/brands']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
      route.fulfill({ json: priceDiscoveryPage([]) }),
    );

    await page.goto('/inventory');

    const row = page.locator('[data-table-row="true"]').filter({ hasText: 'AF-1012-HEL' });
    await expect(row).toBeVisible();
    // AUT-2562: empty locations stay blank (no "k. A."); a 0-stock row says only "Nicht auf Lager".
    await expect(row.getByText(DE_INVENTORY.partsList.notAvailable, { exact: true })).toHaveCount(0);
    await expect(row.getByText('Nicht auf Lager', { exact: true })).toHaveCount(1);
    await expect(row.getByText(/Niedriger Bestand/)).toHaveCount(0);
    await expect(row.getByText('N/A', { exact: true })).toHaveCount(0);
    await testInfo.attach('aut-1470-empty-location-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: DE_COMMON.dataTable.exportCsv }).click();
    const download = await downloadPromise;
    const csv = readFileSync((await download.path())!, 'utf8').replace(/^\uFEFF/, '');
    const [header, line] = csv.split('\r\n').filter(Boolean).map((record) => record.split(';'));
    // AUT-2562: the export follows the list: empty locations are empty cells.
    const empty = '';
    expect(line[header.indexOf(DE_INVENTORY.partsList.columns.storageLocation)]).toBe(empty);
    expect(line[header.indexOf(DE_INVENTORY.partsList.columns.defaultLocation)]).toBe(empty);
    expect(csv).not.toContain('N/A');
    expect(errors, 'console, page and network errors').toEqual([]);
  });
});

/**
 * AUT-1458: the brand picker in "Lagerartikel anlegen" lives in the `settings` namespace, which the
 * inventory route does not load. Fresh page loads must still show translated copy, never raw keys.
 */
test.describe('Inventory — brand picker copy (AUT-1458)', () => {
  const COPY = {
    de: { addTrigger: DE_INVENTORY.addItemDialog.trigger, ...deSettings.brands.combobox },
    en: { addTrigger: 'Item', ...enSettings.brands.combobox },
  } as const;

  for (const language of ['de', 'en'] as const) {
    test(`WHEN the add-item dialog opens on a fresh /inventory load (${language}) THEN the brand picker is translated`, async ({
      page,
    }, testInfo) => {
      await page.addInitScript((lng) => window.localStorage.setItem('acp:ui-language', lng), language);
      await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), async (route) => {
        await route.fulfill({
          json: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 0 } },
        });
      });
      for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
      }
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
        route.fulfill({ json: priceDiscoveryPage([]) }),
      );
      await mockCursorList(page, { path: '/api/inventory', rows: [createMockInventoryItem({ sku: 'MOCK-SKU-001' })] });
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      });
      const problems: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console: ${message.text()}`);
      });
      page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
      page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
      page.on('response', (response) => {
        if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
      });
      await page.goto('/inventory');
      await page.locator('[data-table-row="true"]').first().waitFor();

      await page.getByRole('button', { name: COPY[language].addTrigger, exact: true }).click();
      const dialog = page.getByRole('dialog');
      const trigger = dialog.getByRole('combobox').first();
      await expect(trigger).toHaveText(COPY[language].placeholder);

      await trigger.click();
      await expect(page.getByPlaceholder(COPY[language].search)).toBeVisible();
      await expect(page.getByText(COPY[language].empty)).toBeVisible();
      await expect(page.locator('body')).not.toContainText('brands.combobox');
      expect(problems).toEqual([]);
      await testInfo.attach(`aut-1458-brand-picker-${language}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }
});

/**
 * AUT-1459: a SKU that already exists is reported at the field with a link to the item, and the server answers a
 * racing duplicate with INVENTORY_ITEM_SKU_EXISTS instead of PRISMA_P2002. Demo data only, every API response is mocked.
 */
const SKU_LABEL = /Artikelnr\.|Item no\./;

test.describe('Inventory — duplicate SKU (AUT-1459)', () => {
  const COPY = {
    de: { addTrigger: DE_INVENTORY.addItemDialog.trigger, exists: 'OF-1007-MAH existiert bereits.', open: 'Artikel öffnen' },
    en: { addTrigger: 'Item', exists: 'OF-1007-MAH already exists.', open: 'Open item' },
  } as const;

  /** AUT-1459 AC4: console errors, page errors and failed or refused requests of the flow. */
  function collectProblems(page: Page) {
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

  async function openAddDialog(page: Page, language: 'de' | 'en', lookup: { exists: boolean; itemId: string | null }) {
    await page.addInitScript((lng) => window.localStorage.setItem('acp:ui-language', lng), language);
    await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
      route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 0 } } }),
    );
    await page.route(/\/api\/margin-rules\/retail-suggestion/, (route) =>
      route.fulfill({ json: { retail_price: null, rule_name: null } }),
    );
    for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
      route.fulfill({ json: priceDiscoveryPage([]) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/sku-lookup/OF-1007-MAH'), (route) =>
      route.fulfill({ json: lookup }),
    );
    await mockCursorList(page, { path: '/api/inventory', rows: [createMockInventoryItem({ sku: 'MOCK-SKU-001' })] });
    await page.goto('/inventory');
    await page.locator('[data-table-row="true"]').first().waitFor();
    await page.getByRole('button', { name: COPY[language].addTrigger, exact: true }).click();
    return page.getByRole('dialog');
  }

  for (const [language, viewport] of [
    ['de', { width: 1280, height: 800 }],
    ['en', { width: 375, height: 800 }],
  ] as const) {
    test(`WHEN the SKU field is left with an existing SKU (${language}) THEN the field names it and links to the item`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const problems = collectProblems(page);
      const dialog = await openAddDialog(page, language, { exists: true, itemId: '00000000-0000-4000-8000-000000000042' });
      await dialog.getByLabel(SKU_LABEL).fill('OF-1007-MAH');
      await dialog.getByLabel(SKU_LABEL).blur();

      const alert = dialog.getByRole('alert');
      await expect(alert).toContainText(COPY[language].exists);
      const link = alert.getByRole('link', { name: COPY[language].open });
      await expect(link).toHaveAttribute('href', /\/inventory\/00000000-0000-4000-8000-000000000042\/ledger\?sku=OF-1007-MAH$/);
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect(dialog).not.toContainText('skuExists');
      expect(problems).toEqual([]);
      await testInfo.attach(`aut-1459-sku-exists-${language}-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('WHEN the SKU field is left with a free SKU THEN no duplicate hint shows', async ({ page }, testInfo) => {
    const problems = collectProblems(page);
    const dialog = await openAddDialog(page, 'de', { exists: false, itemId: null });
    await dialog.getByLabel(SKU_LABEL).fill('OF-1007-MAH');
    await dialog.getByLabel(SKU_LABEL).blur();
    await expect(dialog.getByLabel(SKU_LABEL)).toHaveValue('OF-1007-MAH');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    expect(problems).toEqual([]);
    await testInfo.attach('aut-1459-sku-free-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the server refuses the create with INVENTORY_ITEM_SKU_EXISTS THEN the pending row names the SKU', async ({
    page,
  }, testInfo) => {
    const dialog = await openAddDialog(page, 'de', { exists: false, itemId: null });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'INVENTORY_ITEM_SKU_EXISTS',
          message: 'An item with SKU OF-1007-MAH already exists.',
          sku: 'OF-1007-MAH',
          itemId: '00000000-0000-4000-8000-000000000042',
        }),
      });
    });
    await dialog.getByLabel(SKU_LABEL).fill('OF-1007-MAH');
    await dialog.getByLabel(/Bezeichnung/).fill('Ölfilter Mahle Dublette');
    await dialog.getByLabel(/Einkaufspreis/).fill('10');
    await dialog.getByLabel(/Verkaufspreis/).fill('20');
    await dialog.getByRole('button', { name: DE_INVENTORY.addItemDialog.submit }).click();
    await expect(page.getByText('OF-1007-MAH existiert bereits.')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('PRISMA_P2002');
    await testInfo.attach('aut-1459-create-refused-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

/**
 * Infinite-scroll pilot (AUT-890, ADR-0035): the parts list scrolls in blocks of 50 on the cursor sorts (sku, name,
 * price), shows a capped match count and stops at 2,000 loaded rows. Demo data only, every API response is mocked.
 */
test.describe('Inventory — infinite list (AUT-890)', () => {
  const items = (length: number) =>
    Array.from({ length }, (_, index) => {
      const number = String(index).padStart(4, '0');
      return createMockInventoryItem({ id: `00000000-0000-4000-8000-${number.padStart(12, '0')}`, sku: `SKU-${number}`, name: `Bremsscheibe ${number}` });
    });

  async function openParts(page: Page, path: string, options: Partial<Parameters<typeof mockCursorList>[1]> = {}) {
    const requests = await mockCursorList(page, { path: '/api/inventory', rows: items(120), ...options });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });
    await new AutoCorePage(page, 'Artikel').navigate(path);
    await expect(page.getByRole('heading', { name: DE_INVENTORY.partsList.title })).toBeVisible();
    return requests;
  }

  // Scenario 2: the count is capped at 1,000 and says so; it follows the search, not the sort.
  test('WHEN a parts search matches more than 1,000 items THEN the counter shows "1.000+"', async ({ page }, testInfo) => {
    const requests = await openParts(page, '/inventory?filter_name=bremse', { count: { count: 1000, isCapped: true } });

    await expect(page.getByTestId('data-table-count')).toHaveText('1.000+ Treffer');
    await expect(page.getByPlaceholder(DE_INVENTORY.partsList.searchPlaceholder)).toHaveValue('bremse');
    expect(Object.fromEntries(requests.count[0].searchParams)).toEqual({ search: 'bremse' });
    expect(requests.list[0].searchParams.get('search')).toBe('bremse');
    await testInfo.attach('aut890-inventory-capped-count-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  // The 2,000-row stop: 40 blocks load, then loading ends with "Filter verfeinern" although the API has more.
  test('WHEN 2,000 rows are loaded THEN no further block is requested and the list asks to refine the filter', async ({ page }) => {
    const requests = await openParts(page, '/inventory', { rows: items(2100), count: { count: 1000, isCapped: true } });
    const loadMore = page.getByRole('button', { name: DE_COMMON.dataTable.infinite.loadMore });

    for (let block = 1; block < 40; block += 1) {
      await expect(loadMore).toBeEnabled();
      await loadMore.click();
      await expect.poll(() => requestedBlocks(requests).size).toBe(block + 1);
    }

    await expect(page.getByText(/Es werden höchstens 2\.000 Zeilen geladen/)).toBeVisible();
    await expect(loadMore).toHaveCount(0);
    const blocks = requestedBlocks(requests);
    expect(blocks.size).toBe(40);
    expect(blocks.has('offset:1950')).toBe(true);
    expect(blocks.has('offset:2000')).toBe(false);
  });

  test('WHEN the first block fails THEN the table shows the error with a retry that loads the rows', async ({ page }) => {
    const requests = await mockCursorList(page, { path: '/api/inventory', rows: items(120) });
    requests.failList = true;
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });
    await new AutoCorePage(page, 'Artikel').navigate('/inventory');

    const retry = page.getByRole('button', { name: DE_COMMON.dataTable.loading.retry });
    await expect(page.getByText(DE_COMMON.dataTable.loading.loadFailed)).toBeVisible();
    await expect(page.getByText('SKU-0000')).toHaveCount(0);

    requests.failList = false;
    await retry.click();
    await expect(page.getByText('SKU-0000')).toBeVisible();
  });

  test.describe('blocked list at 375px', () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test('WHEN the viewport is 375px and the list is blocked THEN "Liste aktualisieren" is visible with a ≥ 44 px target', async ({
      page,
    }, testInfo) => {
      let handshakePosts = 0;
      const items = Array.from({ length: 60 }, (_, index) => {
        const number = String(index).padStart(4, '0');
        return createMockInventoryItem({ id: `00000000-0000-4000-8000-${number.padStart(12, '0')}`, sku: `SKU-${number}`, name: `Bremsscheibe ${number}` });
      });
      await mockCursorList(page, {
        path: '/api/inventory',
        rows: items,
        handshakePost: () => {
          handshakePosts += 1;
          if (handshakePosts === 1) {
            return {
              scopeContext: 'e2e-scope-context-token',
              scopeContextDigest: 'e2e-scope-context-digest',
              continuityDigest: 'e2e-continuity',
            };
          }
          return {
            scopeContext: 'e2e-scope-context-token-v2',
            scopeContextDigest: 'e2e-scope-context-digest-v2',
            continuityDigest: 'e2e-continuity',
          };
        },
      });
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      });
      await new AutoCorePage(page, 'Artikel').navigate('/inventory');
      await expect(page.getByText('SKU-0000')).toBeVisible();

      // ScopeContextProvider throttles lifecycle handshakes; wait just past that interval.
      await page.waitForTimeout(REALTIME_RESYNC_MIN_INTERVAL_MS + 500);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));

      await expect.poll(() => handshakePosts).toBeGreaterThanOrEqual(2);
      await expect(page.getByText('SKU-0000')).toHaveCount(0);

      const refresh = page.getByRole('button', { name: DE_COMMON.dataTable.refreshList });
      await expect(refresh).toBeVisible();
      const box = await refresh.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      await refresh.click();
      await expect(page.getByText('SKU-0000')).toBeVisible();
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach('list-blocked-refresh-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
});

/**
 * Multi-select on the parts list (AUT-886, ADR-0035 §8). Demo data only, every API response is mocked. The mock serves
 * the list and its count, so these specs prove the selection UI, not server authorization (see the unit and backend specs).
 */
test.describe('Inventory — multi-select (AUT-886)', () => {
  const items = Array.from({ length: 120 }, (_, index) => {
    const number = String(index).padStart(4, '0');
    return createMockInventoryItem({ id: `00000000-0000-4000-8000-${number.padStart(12, '0')}`, sku: `SKU-${number}`, name: `Bremsscheibe ${number}` });
  });
  const selectRow = DE_COMMON.dataTable.selectRow;
  const selectedCount = (count: number) => `${count} ausgewählt`;

  async function openParts(page: Page, customRows = items) {
    await mockCursorList(page, { path: '/api/inventory', rows: customRows });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });
    await new AutoCorePage(page, 'Artikel').navigate('/inventory');
    await expect(page.getByRole('heading', { name: DE_INVENTORY.partsList.title })).toBeVisible();
  }

  test.describe('at 375px', () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test('AUT-1037: recent prices leave room for the parts list and keep fence work reachable', async ({ page }, testInfo) => {
      const bulk = DE_INVENTORY.bulk.adjustPrice;
      const completed = Array.from({ length: 7 }, (_, index) => priceOperation(`Earlier ${index}`));
      const unresolved: InventoryPriceOperationDto = {
        ...priceOperation('Needs resolution'),
        state: 'ACCEPTED',
        acceptedAt: new Date(Date.now() - 300_000).toISOString(),
        finalAt: null,
      };
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
        route.fulfill({ json: priceDiscoveryPage([...completed, unresolved]) }),
      );
      await openParts(page, items.slice(0, 1));

      const panel = page.getByRole('region', { name: bulk.discovery.panelHeading });
      await expect(panel).toBeVisible();
      await expect(page.locator('li[data-table-row="true"]').first()).toBeInViewport();
      const showDetails = panel.getByRole('button', { name: bulk.discovery.showDetails });
      if (await showDetails.isVisible()) await showDetails.click();
      await testInfo.attach('inventory-price-panel-375', { body: await page.screenshot(), contentType: 'image/png' });
      const fence = panel.getByRole('button', { name: bulk.markNotApplied });
      await fence.scrollIntoViewIfNeeded();
      await expect(fence).toBeInViewport({ ratio: 1 });
      expect((await fence.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    });

    test('guarded price at 375px: WHEN the viewport is 375px THEN the preview, the states and the "mark not applied" action are visible with >= 44 px targets', async ({
      page,
    }, testInfo) => {
      const bulk = DE_INVENTORY.bulk.adjustPrice;
      const staleAcceptedAt = new Date(Date.now() - 5 * 60_000).toISOString();
      const opKey = '01930000-0000-7000-8000-000000000099';
      let fenced = false;

      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/price-operations/${opKey}/fence`), async (route) => {
        fenced = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            key: opKey,
            itemId: '00000000-0000-4000-8000-000000000002',
            sku: 'SKU-0002',
            state: 'FENCED',
            kind: 'RETAIL_PRICE',
            expectedRevision: 3,
            retail_price: '55.00',
            basis_retail_price: '50.00',
            acceptedAt: staleAcceptedAt,
            finalAt: new Date().toISOString(),
            errorCode: null,
          }),
        });
      });

      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              {
                key: opKey,
                itemId: '00000000-0000-4000-8000-000000000002',
                sku: 'SKU-0002',
                state: fenced ? 'FENCED' : 'ACCEPTED',
                kind: 'RETAIL_PRICE',
                expectedRevision: 3,
                retail_price: '55.00',
                basis_retail_price: '50.00',
                acceptedAt: staleAcceptedAt,
                finalAt: fenced ? new Date().toISOString() : null,
                errorCode: null,
              },
            ],
            meta: { limit: 50, hasNextPage: false, nextCursor: null },
          }),
        });
      });

      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000000'), async (route) => {
        if (route.request().method() === 'PATCH') {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({ code: 'INVENTORY_REVISION_CONFLICT' }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ id: '00000000-0000-4000-8000-000000000000', sku: 'SKU-0000', name: 'Bremsscheibe 0000', price: 100, cost_price: 60, revision: 4 }),
        });
      });

      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001'), async (route) => {
        if (route.request().method() === 'PATCH') {
          await route.fulfill({
            status: 410,
            contentType: 'application/json',
            body: JSON.stringify({ code: 'OUTCOME_UNAVAILABLE' }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ id: '00000000-0000-4000-8000-000000000001', sku: 'SKU-0001', name: 'Bremsscheibe 0001', price: 200, cost_price: 120, revision: 5 }),
        });
      });

      await openParts(page);

      await test.step('phone rows are selectable through a visible 44px control without long-press', async () => {
        const cards = page.locator('li[data-table-row="true"]');
        await expect(cards.first()).toBeVisible();
        const control = cards.first().locator('label').filter({ has: page.getByRole('checkbox', { name: selectRow }) });
        const box = await control.boundingBox();
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);

        await control.click();
        const toolbar = page.getByRole('toolbar', { name: DE_COMMON.dataTable.actionBar.label });
        await expect(toolbar).toContainText(selectedCount(1));

        const selectAll = toolbar.getByRole('button', { name: 'Alle geladenen auswählen (50)' });
        expect((await selectAll.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect((await toolbar.getByRole('button', { name: DE_COMMON.dataTable.actionBar.clear }).boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(44);
        await selectAll.click();
        await expect(toolbar).toContainText(selectedCount(50));
        expect(await pageOverflow(page)).toBe(0);
        await toolbar.getByRole('button', { name: DE_COMMON.dataTable.actionBar.clear }).click();
        await expect(toolbar).toHaveCount(0);
      });

      await test.step('guarded price: preview, states and "mark not applied" with >= 44 px targets', async () => {
        const showDetails = page.getByRole('button', { name: bulk.discovery.showDetails });
        if (await showDetails.isVisible()) await showDetails.click();

        // 1. Discovery panel: Unresolved + "Als nicht angewendet markieren" >= 44px
        const fenceButton = page.getByRole('button', { name: bulk.markNotApplied });
        await expect(fenceButton).toBeVisible();
        expect((await fenceButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        await fenceButton.click();
        await expect(page.getByText(bulk.states.notApplied)).toBeVisible();
        expect(await pageOverflow(page)).toBe(0);

        // 2. Select two items and open guarded bulk price dialog
        const cards = page.locator('li[data-table-row="true"]');
        await cards.nth(0).locator('label').filter({ has: page.getByRole('checkbox', { name: selectRow }) }).click();
        await cards.nth(1).locator('label').filter({ has: page.getByRole('checkbox', { name: selectRow }) }).click();
        const toolbar = page.getByRole('toolbar', { name: DE_COMMON.dataTable.actionBar.label });
        const actionBtn = toolbar.getByRole('button', { name: bulk.action });
        expect((await actionBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        await actionBtn.click();

        const dialog = page.getByRole('dialog');
        const percentInput = dialog.getByLabel(bulk.percentLabel);
        expect((await percentInput.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        await percentInput.fill('10');
        const previewBtn = dialog.getByRole('button', { name: bulk.preview });
        expect((await previewBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        await previewBtn.click();

        // 3. Preview step
        await expect(dialog.getByText(bulk.previewHeading)).toBeVisible();
        const confirmBtn = dialog.getByRole('button', { name: bulk.confirm });
        expect((await confirmBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(await pageOverflow(page)).toBe(0);
        await confirmBtn.click();

        // 4. Result states: Conflict + Outcome unavailable
        await expect(dialog.getByText(bulk.states.conflict)).toBeVisible();
        await expect(dialog.getByText(bulk.states.outcomeUnavailable)).toBeVisible();
        const newPreviewBtn = dialog.getByRole('button', { name: bulk.newPreview });
        expect((await newPreviewBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(await pageOverflow(page)).toBe(0);
      });
      await testInfo.attach('guarded-price-375-de', { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('AUT-1030: WHEN a single guarded price change is applied at 375px THEN the updated price is visible and readable without Liste aktualisieren', async ({
      page,
    }, testInfo) => {
      const bulk = DE_INVENTORY.bulk.adjustPrice;
      const selectRow = DE_COMMON.dataTable.selectRow;
      const rows = [
        createMockInventoryItem({ id: '00000000-0000-4000-8000-000000000000', sku: 'SKU-0000', name: 'Bremsscheibe 0000', price: 100, revision: 4 }),
      ];

      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [], meta: { limit: 50, hasNextPage: false, nextCursor: null } }),
        });
      });

      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000000'), async (route) => {
        if (route.request().method() === 'PATCH') {
          rows[0].price = 110;
          rows[0].revision = 5;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ...rows[0], retail_price: 110 }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...rows[0], cost_price: 60 }),
        });
      });

      await openParts(page, rows);

      const cards = page.locator('li[data-table-row="true"]');
      await cards.nth(0).locator('label').filter({ has: page.getByRole('checkbox', { name: selectRow }) }).click();
      await page.getByRole('toolbar', { name: DE_COMMON.dataTable.actionBar.label }).getByRole('button', { name: bulk.action }).click();

      const dialog = page.getByRole('dialog');
      await dialog.getByLabel(bulk.percentLabel).fill('10');
      await dialog.getByRole('button', { name: bulk.preview }).click();
      await dialog.getByRole('button', { name: bulk.confirm }).click();
      await expect(dialog).toBeHidden();

      const updatedPrice = cards.nth(0).getByText(/110,00/);
      await expect(updatedPrice).toBeVisible();
      const box = (await updatedPrice.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(375);
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach('aut-1030-single-price-applied-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('AUT-4903: WHEN stock limits are set for two parts at 375px THEN the dialog fits and confirming clears the selection', async ({
      page,
    }, testInfo) => {
      const copy = DE_INVENTORY.bulk.stockLevel;
      const bodies: Record<string, unknown>[] = [];
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
        route.fulfill({
          json: [
            { id: 'e2e-site-id', code: 'W', name: 'Wien', legalEntityId: 'le-1', legalEntityName: 'Muster Handel GmbH' },
            { id: 'site-graz', code: 'G', name: 'Graz', legalEntityId: 'le-1', legalEntityName: 'Muster Handel GmbH' },
          ],
        }),
      );
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
        route.fulfill({ json: priceDiscoveryPage([]) }),
      );
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-levels/bulk'), async (route) => {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        bodies.push(body);
        await route.fulfill({
          json: { applied: !body.dryRun, created: 1, changed: 1, removed: 0, unchanged: 0, failed: [] },
        });
      });
      await openParts(page, items.slice(0, 3));

      const cards = page.locator('li[data-table-row="true"]');
      for (const index of [0, 1]) {
        await cards.nth(index).locator('label').filter({ has: page.getByRole('checkbox', { name: selectRow }) }).click();
      }
      const toolbar = page.getByRole('toolbar', { name: DE_COMMON.dataTable.actionBar.label });
      await toolbar.getByRole('button', { name: copy.action }).click();

      const dialog = page.getByRole('dialog', { name: copy.title });
      await expect(dialog.getByRole('combobox', { name: copy.site })).toHaveText('Wien');
      await dialog.getByLabel(DE_INVENTORY.stockLevel.minStock).fill('4');
      await dialog.getByLabel(DE_INVENTORY.stockLevel.refillTo).fill('10');
      const preview = dialog.getByRole('button', { name: copy.preview });
      await expect(preview).toBeEnabled();
      await expect(preview).toBeInViewport({ ratio: 1 });
      await expect.poll(async () => Math.round((await preview.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach('bulk-stock-level-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' });

      await preview.click();
      await expect(dialog.getByText('Standort: Wien')).toBeVisible();
      await dialog.getByRole('button', { name: copy.confirm }).click();

      await expect(dialog).toBeHidden();
      await expect(toolbar).toHaveCount(0);
      const request = { siteId: 'e2e-site-id', itemIds: [items[0].id, items[1].id], min_stock: 4, refill_to: 10 };
      expect(bodies).toEqual([{ ...request, dryRun: true }, request]);
    });
  });

  test('AUT-1037: a confirmed price change joins earlier operations as soon as the apply dialog closes', async ({ page }, testInfo) => {
    const bulk = DE_INVENTORY.bulk.adjustPrice;
    const item = createMockInventoryItem({ id: 'changed', sku: 'Changed part', price: 100, revision: 4 });
    const previous = priceOperation('Previous change');
    let applied: InventoryPriceOperationDto | undefined;
    let releaseDiscovery!: () => void;
    const discoveryGate = new Promise<void>((resolve) => { releaseDiscovery = resolve; });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), async (route) => {
      if (applied) await discoveryGate;
      await route.fulfill({ json: priceDiscoveryPage(applied ? [applied, previous] : [previous]) });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/changed'), async (route) => {
      if (route.request().method() === 'PATCH') {
        applied = { ...priceOperation(item.sku), key: route.request().headers()['idempotency-key'], itemId: item.id };
        await route.fulfill({ json: { ...item, retail_price: 101, revision: 5 } });
        return;
      }
      await route.fulfill({ json: item });
    });
    await openParts(page, [item]);

    const panel = page.getByRole('region', { name: bulk.discovery.panelHeading });
    await expect(panel.getByText(previous.sku)).toBeVisible();
    await page.getByRole('checkbox', { name: selectRow }).first().check();
    await page.getByRole('toolbar', { name: DE_COMMON.dataTable.actionBar.label }).getByRole('button', { name: bulk.action }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(bulk.percentLabel).fill('1');
    await dialog.getByRole('button', { name: bulk.preview }).click();
    const discoveryRequest = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/inventory/price-operations');
    await dialog.getByRole('button', { name: bulk.confirm }).click();
    await discoveryRequest;
    try {
      await expect(dialog.getByRole('button', { name: bulk.submitting })).toBeDisabled();
    } finally {
      releaseDiscovery();
    }
    await expect(dialog).toBeHidden();
    await expect(panel.getByText(item.sku)).toBeVisible();
    await expect(panel.getByText(previous.sku)).toBeVisible();
    await testInfo.attach('inventory-latest-applied-price', { body: await page.screenshot(), contentType: 'image/png' });

    await page.reload();
    await expect(panel.getByText(item.sku)).toBeVisible();
    await expect(panel.getByText(previous.sku)).toBeVisible();
  });

  test('AUT-1092: WHEN an UNRESOLVED operation exists alongside a newer APPLIED operation on the same SKU THEN UNRESOLVED is primary, fenceable, and updates the grouped row', async ({
    page,
  }, testInfo) => {
    const bulk = DE_INVENTORY.bulk.adjustPrice;
    const skuA = 'TECDOC-BOSCH-TDQA1120R1FIL-001';
    const olderAcceptedAt = new Date(Date.now() - 10 * 60_000).toISOString();
    const recentAcceptedAt = new Date(Date.now() - 10_000).toISOString();
    let fenced = false;

    const appliedOp: InventoryPriceOperationDto = {
      ...priceOperation(skuA),
      partName: 'Filter A',
      key: 'op-applied',
      itemId: 'd4b5541c-2f85-5d8b-8353-ecfa22b591fe',
      retail_price: '115.00',
      basis_retail_price: '100.00',
      acceptedAt: recentAcceptedAt,
      finalAt: recentAcceptedAt,
    };

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations/op-unresolved/fence'), async (route) => {
      fenced = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...priceOperation(skuA),
          partName: 'Filter A',
          key: 'op-unresolved',
          itemId: 'd4b5541c-2f85-5d8b-8353-ecfa22b591fe',
          state: 'FENCED',
          retail_price: '112.00',
          basis_retail_price: '100.00',
          acceptedAt: olderAcceptedAt,
          finalAt: new Date().toISOString(),
        }),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), async (route) => {
      const unresolvedOp: InventoryPriceOperationDto = {
        ...priceOperation(skuA),
        partName: 'Filter A',
        key: 'op-unresolved',
        itemId: 'd4b5541c-2f85-5d8b-8353-ecfa22b591fe',
        state: fenced ? 'FENCED' : 'ACCEPTED',
        retail_price: '112.00',
        basis_retail_price: '100.00',
        acceptedAt: olderAcceptedAt,
        finalAt: fenced ? new Date().toISOString() : null,
      };
      await route.fulfill({ json: priceDiscoveryPage([appliedOp, unresolvedOp]) });
    });

    await openParts(page, [
      createMockInventoryItem({ id: 'd4b5541c-2f85-5d8b-8353-ecfa22b591fe', sku: skuA, name: 'Filter A', price: 115, revision: 4 }),
    ]);

    const panel = page.getByRole('region', { name: bulk.discovery.panelHeading });
    await expect(panel.getByText('1 Preisänderung zu prüfen')).toBeVisible();
    await expect(panel.getByText('Filter A')).toHaveCount(1);
    await expect(panel.getByText(skuA)).toHaveCount(0);
    await expect(panel.getByText(bulk.states.unresolved)).toBeVisible();
    const fenceBtn = panel.getByRole('button', { name: bulk.markNotApplied });
    await expect(fenceBtn).toBeVisible();
    await expect(panel.getByRole('button', { name: /Frühere \(1\)/ })).toBeVisible();
    await testInfo.attach('aut-1092-price-panel-unresolved-primary-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await fenceBtn.click();
    await expect.poll(() => fenced).toBe(true);
    await expect(panel.getByText(bulk.states.unresolved)).toHaveCount(0);
    await expect(panel.getByRole('button', { name: bulk.markNotApplied })).toHaveCount(0);
    await expect(panel.getByText(bulk.states.applied)).toBeVisible();
    await expect(panel.getByRole('button', { name: bulk.discovery.markSeen })).toBeVisible();
    await testInfo.attach('aut-1092-price-panel-fenced-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-1030: WHEN bulk guarded price changes apply with a conflict THEN applied rows show the new price without Liste aktualisieren and stay identical after refresh', async ({
    page,
  }, testInfo) => {
    const bulk = DE_INVENTORY.bulk.adjustPrice;
    const selectRow = DE_COMMON.dataTable.selectRow;
    const rows = [
      createMockInventoryItem({ id: '00000000-0000-4000-8000-000000000000', sku: 'SKU-0000', name: 'Bremsscheibe 0000', price: 100, revision: 4 }),
      createMockInventoryItem({ id: '00000000-0000-4000-8000-000000000001', sku: 'SKU-0001', name: 'Bremsscheibe 0001', price: 200, revision: 5 }),
      createMockInventoryItem({ id: '00000000-0000-4000-8000-000000000002', sku: 'SKU-0002', name: 'Bremsscheibe 0002', price: 300, revision: 6 }),
    ];

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { limit: 50, hasNextPage: false, nextCursor: null } }),
      });
    });

    for (const item of rows) {
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${item.id}`), async (route) => {
        if (route.request().method() === 'PATCH') {
          if (item.id === '00000000-0000-4000-8000-000000000001') {
            await route.fulfill({
              status: 409,
              contentType: 'application/json',
              body: JSON.stringify({ code: 'INVENTORY_REVISION_CONFLICT' }),
            });
            return;
          }
          const nextPrice = item.id === '00000000-0000-4000-8000-000000000000' ? 110 : 330;
          item.price = nextPrice;
          item.revision += 1;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ...item, retail_price: nextPrice }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...item, cost_price: item.price * 0.6 }),
        });
      });
    }

    await openParts(page, rows);

    const tableRows = page.locator('tbody tr');
    await tableRows.nth(0).getByRole('checkbox', { name: selectRow }).click();
    await tableRows.nth(1).getByRole('checkbox', { name: selectRow }).click();
    await tableRows.nth(2).getByRole('checkbox', { name: selectRow }).click();

    await page.getByRole('toolbar', { name: DE_COMMON.dataTable.actionBar.label }).getByRole('button', { name: bulk.action }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(bulk.percentLabel).fill('10');
    await dialog.getByRole('button', { name: bulk.preview }).click();
    await dialog.getByRole('button', { name: bulk.confirm }).click();

    await expect(dialog.getByText(bulk.states.conflict)).toBeVisible();
    await dialog.getByRole('button', { name: bulk.close }).last().click();
    await expect(dialog).toBeHidden();

    // Scenario 1 & 2: applied rows update immediately without clicking "Liste aktualisieren"; conflict row stays at old price.
    await expect(tableRows.nth(0)).toContainText(/110,00/);
    await expect(tableRows.nth(1)).toContainText(/200,00/);
    await expect(tableRows.nth(2)).toContainText(/330,00/);

    // Scenario 3: clicking "Liste aktualisieren" keeps the exact same prices.
    const refreshBtn = page.getByRole('button', { name: DE_COMMON.dataTable.refreshList });
    await expect(refreshBtn).toBeVisible();
    await refreshBtn.click();
    await expect(tableRows.nth(0)).toContainText(/110,00/);
    await expect(tableRows.nth(1)).toContainText(/200,00/);
    await expect(tableRows.nth(2)).toContainText(/330,00/);
    await testInfo.attach('aut-1030-bulk-price-conflict-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Inventory ledger on a phone (AUT-973)', () => {
  const ledgerItem = createMockInventoryItem({
    id: 'f6af8f73-01d2-5110-adb8-09d649f1a0e5',
    sku: '06J-115-403-Q',
    name: 'Ölfilter Einsatz',
    brand: 'MANN-FILTER',
    price: 18.9,
    status: 'IN_STOCK',
    quantity_available: 11,
    warehouse_location: 'Hauptlager A-01',
  });
  const transactions = [
    {
      id: 'tx-1',
      quantity: '12',
      type: 'PURCHASE_RECEIPT',
      reference_id: 'PO-2026-0042',
      reference: { kind: 'PURCHASE_ORDER', number: 'PO-2026-0042', document_id: 'po-42' },
      cost_basis: '7.5',
      createdAt: '2026-10-10T09:15:00.000Z',
      item: { sku: ledgerItem.sku, name: ledgerItem.name },
      location: { name: 'Hauptlager Wien' },
    },
  ];

  async function mockLedger(page: Page, rows: unknown[] = transactions) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ledgerItem.id}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ledgerItem) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ledgerItem.id}/history`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(inventoryHistoryPage(rows)) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ledgerItem.id}/stock-by-location`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ledgerItem.id}/stock-other-sites`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      );
    }
  }

  test('AUT-966: WHEN an admin opens a bare item URL THEN its ledger is usable on desktop and phones', async ({ page }, testInfo) => {
    await mockLedger(page);
    await test.step('AUT-966: bare item URL opens the ledger on desktop and phones', async () => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await new AutoCorePage(page, '').navigate(`/inventory/${ledgerItem.id}`);

      await expect(page).toHaveURL(`/inventory/${ledgerItem.id}/ledger`);
      await expect(page.getByText(ledgerItem.name, { exact: true })).toBeVisible();
      await expect(page.getByTestId('inventory-ledger-table').getByText('PO-2026-0042')).toBeVisible();
      await expect(page.getByText(DE_COMMON.notFound.title, { exact: true })).toHaveCount(0);
      await testInfo.attach('aut-966-ledger-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      for (const width of [375, 390]) {
        await page.setViewportSize({ width, height: 812 });
        await expect(page.getByTestId('inventory-ledger-mobile-list').getByText('PO-2026-0042')).toBeVisible();
        for (const name of [DE_INVENTORY.actions.receive, DE_INVENTORY.actions.adjust, DE_INVENTORY.actions.edit]) {
          const button = page.getByRole('button', { name, exact: true });
          await expect(button).toBeEnabled();
          const box = (await button.boundingBox())!;
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(box.x + box.width).toBeLessThanOrEqual(width);
        }
        await expectNoPageScroll(page);
        await testInfo.attach(`aut-966-ledger-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      }
    });

    await test.step('Scenario 3: header actions sit on one row and are >=44px at 375px', async () => {
      await page.setViewportSize({ width: 375, height: 812 });
      const actionButtons = [
        page.getByRole('button', { name: DE_INVENTORY.actions.receive }),
        page.getByRole('button', { name: DE_INVENTORY.actions.adjust }),
        page.getByRole('button', { name: DE_INVENTORY.actions.edit }),
      ];
      const boxes = [];
      for (const button of actionButtons) {
        await expect(button).toBeVisible();
        const box = (await button.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(375);
        boxes.push(box);
      }
      const rowTops = new Set(boxes.map((box) => Math.round(box.y)));
      expect(rowTops.size, 'all three actions sit on one row').toBe(1);
      await expectNoPageScroll(page);
    });

    await test.step('Scenario 4: Auf Lager (11 Stk.) stays on one line at 375px', async () => {
      await page.setViewportSize({ width: 375, height: 812 });
      const units = page.getByText('(11 Stk.)');
      await expect(units).toBeVisible();
      const unitsBox = (await units.boundingBox())!;
      const badge = units.locator('..').getByText('Auf Lager');
      await expect(badge).toBeVisible();
      const badgeBox = (await badge.boundingBox())!;
      const unitsCenterY = unitsBox.y + unitsBox.height / 2;
      const badgeCenterY = badgeBox.y + badgeBox.height / 2;
      expect(Math.abs(badgeCenterY - unitsCenterY), 'badge and unit count share one line').toBeLessThanOrEqual(4);
      expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(unitsBox.x);
      expect(unitsBox.height, 'unit count does not wrap onto two lines').toBeLessThanOrEqual(28);
      expect(unitsBox.x + unitsBox.width).toBeLessThanOrEqual(375);
      await expectNoPageScroll(page);
    });

    await test.step('Scenario 5: Bestandsbuch shows Referenz without clipped inner horizontal scroll at 375 and 390px', async () => {
      for (const width of [375, 390]) {
        await page.setViewportSize({ width, height: 812 });
        const mobileList = page.getByTestId('inventory-ledger-mobile-list');
        await expect(mobileList).toBeVisible();
        const refValue = mobileList.getByText('PO-2026-0042');
        await expect(refValue).toBeVisible();
        const refBox = (await refValue.boundingBox())!;
        expect(refBox.x).toBeGreaterThanOrEqual(0);
        expect(refBox.x + refBox.width).toBeLessThanOrEqual(width);
        await expectNoPageScroll(page);
      }
    });

    await test.step('AUT-966: Zurück zum Lager by keyboard returns to /inventory', async () => {
      const back = page.getByRole('link', { name: DE_INVENTORY.ledger.backToInventory });
      await back.focus();
      await expect(back).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL('/inventory');
    });
  });

  test('AUT-1455/AUT-2562: WHEN a correction with note is booked THEN the ledger shows author, note and balance after and no empty placeholders', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockLedger(page, [
      {
        id: 'tx-2',
        quantity: '-1',
        type: 'ADJUSTMENT',
        reference_id: 'manual-adjustment',
        reference: { kind: 'MANUAL_ADJUSTMENT', number: null, document_id: null },
        reason: 'BREAKAGE',
        note: 'Karton gerissen',
        created_by_name: 'Anna Lager',
        balance_after: '11',
        createdAt: '2026-10-11T09:15:00.000Z',
        item: { sku: ledgerItem.sku, name: ledgerItem.name },
        location: { name: 'Hauptlager Wien' },
      },
      { ...transactions[0], created_by_name: null, balance_after: '12' },
    ]);

    await page.setViewportSize({ width: 1280, height: 800 });
    await new AutoCorePage(page, '').navigate(`/inventory/${ledgerItem.id}/ledger`);
    const table = page.getByTestId('inventory-ledger-table');
    const correction = table.getByRole('row').filter({ hasText: 'Manuelle Korrektur' });
    await expect(correction.getByText('Anna Lager')).toBeVisible();
    await expect(correction.getByText(/Karton gerissen/)).toBeVisible();
    await expect(correction.getByTestId('ledger-balance-after')).toHaveText('Bestand 11 Stk.');
    const receipt = table.getByRole('row').filter({ hasText: 'PO-2026-0042' });
    await expect(receipt.getByTestId('ledger-author')).toHaveCount(0);
    // AUT-2562: empty values are left out, never replaced by a dash.
    await expect(table.getByRole('cell', { name: '—', exact: true })).toHaveCount(0);
    await expect(receipt.getByTestId('ledger-balance-after')).toHaveText('Bestand 12 Stk.');
    // The table fits the card: nothing is hidden behind a horizontal scroll.
    const overflow = await table.evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await table.scrollIntoViewIfNeeded();
    await testInfo.attach('aut-1455-ledger-author-note-balance-de-1280', {
      body: await table.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    const list = page.getByTestId('inventory-ledger-mobile-list');
    const card = list.getByRole('listitem').filter({ hasText: 'Manuelle Korrektur' });
    await card.scrollIntoViewIfNeeded();
    await expect(card).toContainText(`${DE_INVENTORY.ledger.columns.by}: Anna Lager`);
    await expect(card).toContainText('Karton gerissen');
    await expect(card).toContainText(`${DE_INVENTORY.ledger.columns.balanceAfter}: 11`);
    const receiptCard = list.getByRole('listitem').filter({ hasText: 'PO-2026-0042' });
    await expect(receiptCard).not.toContainText(`${DE_INVENTORY.ledger.columns.reason}:`);
    await expect(receiptCard).not.toContainText(`${DE_INVENTORY.ledger.columns.by}:`);
    await expect(list.getByText('—', { exact: true })).toHaveCount(0);
    await expect(list).not.toContainText(`${DE_INVENTORY.ledger.columns.value}: —`);
    await expect(list).not.toContainText(`${DE_INVENTORY.ledger.systemUser}`);
    await expectNoPageScroll(page);
    expect(errors).toEqual([]);
    await testInfo.attach('aut-1455-ledger-author-note-balance-de-375', {
      body: await list.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-1456: WHEN the ledger is opened on a 768px tablet THEN quantity is visible without horizontal scroll', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const uuid = '3f2a9c1e-7b4d-4e86-9a15-c0d2e8b6f471';
    await mockLedger(page, [{ ...transactions[0], reference_id: uuid, reference: { kind: 'TRANSFER', number: null, document_id: null } }]);
    await page.setViewportSize({ width: 768, height: 1024 });
    await new AutoCorePage(page, '').navigate(`/inventory/${ledgerItem.id}/ledger`);

    const list = page.getByTestId('inventory-ledger-mobile-list');
    await expect(list).toBeVisible();
    await expect(page.getByTestId('inventory-ledger-table')).toBeHidden();
    const qty = list.getByText('+12 Stk.', { exact: true });
    await expect(qty).toBeVisible();
    const box = (await qty.boundingBox())!;
    const listBox = (await list.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(listBox.x + listBox.width);
    await expect(list.getByText(DE_INVENTORY.ledger.reference.TRANSFER, { exact: true })).toBeVisible();
    await expect(list.getByText(uuid)).toHaveCount(0);
    await expectNoPageScroll(page);
    expect(errors).toEqual([]);
    await testInfo.attach('aut-1456-ledger-tablet-de-768', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-966: WHEN a bare item URL has query parameters THEN the ledger preserves them', async ({ page }) => {
    await mockLedger(page);
    await mockCursorList(page, { path: '/api/inventory', rows: [ledgerItem] });
    const query = '?sku=06J-115-403-Q&search=oil%20filter&location=warehouse-a';
    await new AutoCorePage(page, '').navigate(`/inventory/${ledgerItem.id}${query}`);

    await expect(page).toHaveURL(`/inventory/${ledgerItem.id}/ledger${query}`);
    await expect(page.getByText(ledgerItem.name, { exact: true })).toBeVisible();
    await expect(page.getByTestId('inventory-ledger-table').getByText('PO-2026-0042')).toBeVisible();
  });

  test('AUT-966: WHEN the list opens an item THEN its canonical ledger URL still works', async ({ page }) => {
    await mockLedger(page);
    await mockCursorList(page, { path: '/api/inventory', rows: [ledgerItem] });
    const corePage = new AutoCorePage(page, 'Artikel');
    await corePage.navigate('/inventory');
    await corePage.openRowDetails(ledgerItem.sku);

    await expect(page).toHaveURL(`/inventory/${ledgerItem.id}/ledger?sku=06J-115-403-Q`);
    await expect(page.getByTestId('inventory-ledger-table').getByText('PO-2026-0042')).toBeVisible();
    await page.reload();
    await expect(page.getByText(ledgerItem.name, { exact: true })).toBeVisible();
  });

  test('AUT-1450: WHEN a searched list opens an item and "Zurück zum Lager" is used THEN search and filter are back in field and URL', async ({ page }, testInfo) => {
    await mockLedger(page);
    await mockCursorList(page, { path: '/api/inventory', rows: [ledgerItem] });
    const corePage = new AutoCorePage(page, 'Artikel');
    await corePage.navigate('/inventory?filter_name=OF-1007&sortField=name&sortDirection=desc');
    await corePage.openRowDetails(ledgerItem.sku);
    await expect(page.getByTestId('inventory-ledger-table').getByText('PO-2026-0042')).toBeVisible();

    await page.getByRole('link', { name: DE_INVENTORY.ledger.backToInventory }).click();

    await expect(page).toHaveURL('/inventory?filter_name=OF-1007&sortField=name&sortDirection=desc');
    await expect(page.getByPlaceholder(DE_INVENTORY.partsList.searchPlaceholder)).toHaveValue('OF-1007');
    await testInfo.attach('aut-1450-back-keeps-search-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-1450: WHEN the ledger is opened directly at 375px THEN "Zurück zum Lager" leads to the bare /inventory with a 44px target', async ({ page }, testInfo) => {
    await mockLedger(page);
    await mockCursorList(page, { path: '/api/inventory', rows: [ledgerItem] });
    await page.setViewportSize({ width: 375, height: 812 });
    await new AutoCorePage(page, '').navigate(`/inventory/${ledgerItem.id}`);

    const back = page.getByRole('link', { name: DE_INVENTORY.ledger.backToInventory });
    await expect(back).toBeVisible();
    expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await back.click();

    await expect(page).toHaveURL('/inventory');
    await expect(page.getByPlaceholder(DE_INVENTORY.partsList.searchPlaceholder)).toHaveValue('');
    await testInfo.attach('aut-1450-back-direct-visit-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-966: WHEN an unknown bare item URL resolves THEN not-found is shown in DE and EN', async ({ page }, testInfo) => {
    await page.addInitScript((language) => window.localStorage.setItem('acp:ui-language', language), 'de');
    await mockCursorList(page, { path: '/api/inventory', rows: [] });
    let requested = false;
    let resolveItem!: () => void;
    const itemResponse = new Promise<void>((resolve) => { resolveItem = resolve; });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-9000-0000000000ff'), async (route) => {
      requested = true;
      await itemResponse;
      await route.fulfill({ status: 404, json: { message: 'Item not found' } });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-9000-0000000000ff/history'), (route) =>
      route.fulfill({ status: 200, json: inventoryHistoryPage([]) }),
    );
    await page.goto('/inventory/00000000-0000-4000-9000-0000000000ff');

    try {
      await expect(page).toHaveURL('/inventory/00000000-0000-4000-9000-0000000000ff/ledger');
      await expect.poll(() => requested).toBe(true);
      await expect(page.getByText(DE_COMMON.notFound.title, { exact: true })).toHaveCount(0);
      await expect(page.getByText(enCommon.notFound.title, { exact: true })).toHaveCount(0);
    } finally {
      resolveItem();
    }
    await expect(page.getByText(DE_INVENTORY.ledger.notFoundTitle, { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('link', { name: DE_INVENTORY.ledger.backToInventory })).toBeVisible();
    await expect(page.getByTestId('inventory-ledger-table')).toHaveCount(0);
    await testInfo.attach('aut-966-not-found-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.addInitScript((language) => window.localStorage.setItem('acp:ui-language', language), 'en');
    await page.reload();
    await expect(page.getByText(enInventory.ledger.notFoundTitle, { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('link', { name: enInventory.ledger.backToInventory })).toBeVisible();
    await expect(page.getByText(DE_INVENTORY.ledger.notFoundTitle, { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('inventory-ledger-table')).toHaveCount(0);
    await testInfo.attach('aut-966-not-found-en', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('Scenario 6: EN copy fits at 375px and desktop renders the full ledger table', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'));
    await mockLedger(page);

    await page.setViewportSize({ width: 375, height: 812 });
    await new AutoCorePage(page, '').navigate(`/inventory/${ledgerItem.id}/ledger`);
    await expect(page.getByText('(11 pcs)')).toBeVisible();
    expect((await page.getByText('(11 pcs)').boundingBox())!.height).toBeLessThanOrEqual(28);
    await expect(page.getByTestId('inventory-ledger-mobile-list').getByText('PO-2026-0042')).toBeVisible();
    await expectNoPageScroll(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    const table = page.getByTestId('inventory-ledger-table');
    await expect(table).toBeVisible();
    const costHeader = table.getByRole('columnheader', { name: 'Cost' });
    await expect(costHeader).toBeVisible();
    const tableOverflow = await table.evaluate((el) => {
      const region = el.parentElement!;
      return region.scrollWidth - region.clientWidth;
    });
    expect(tableOverflow, 'desktop ledger table fits without clipping Cost').toBeLessThanOrEqual(0);
  });
});

/** AUT-2292: Lagerort column shows "Code — Name", the bin quantity and "+N" for further bins. */
test.describe('Inventory — Lagerort column (AUT-2292)', () => {
  test('WHEN a part has stock in two bins THEN the list shows Code — Name, its quantity and +1; a single bin shows no +N', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockCursorList(page, {
      path: '/api/inventory',
      rows: [
        createMockInventoryItem({
          id: '80bab63b-c489-52e5-a167-4d049585765a',
          sku: 'BP-1026-HEL',
          name: 'Bremsbelag',
          quantity_available: 32,
          warehouse_location: 'WH-VIE-01-A01 — Regal A',
          warehouse_location_quantity: 26,
          warehouse_location_more: 1,
        }),
        createMockInventoryItem({
          id: '5f79c4d7-67b9-5504-a33b-43a124c68815',
          sku: 'AF-1006-BOS',
          name: 'Luftfilter',
          quantity_available: 4,
          warehouse_location: 'WH-VIE-01-BIN-01 — Standardplatz',
          warehouse_location_quantity: 4,
          warehouse_location_more: 0,
        }),
      ],
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups', '/api/brands']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
      route.fulfill({ json: priceDiscoveryPage([]) }),
    );

    await page.goto('/inventory');

    const two = page.locator('[data-table-row="true"]').filter({ hasText: 'BP-1026-HEL' });
    const one = page.locator('[data-table-row="true"]').filter({ hasText: 'AF-1006-BOS' });
    await expect(two.getByText('WH-VIE-01-A01 — Regal A +1')).toBeVisible();
    await expect(one.getByText('WH-VIE-01-BIN-01 — Standardplatz', { exact: false })).toBeVisible();
    await expect(one).not.toContainText('Standardplatz +');
    await testInfo.attach('aut-2292-lagerort-code-name-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    // Ctrl+K shows the same main bin plus "+1" for the same part.
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({ json: { mechanics: [], bays: [] } }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson',
        body: `${JSON.stringify({
          type: 'part',
          results: [
            {
              type: 'part',
              id: '80bab63b-c489-52e5-a167-4d049585765a',
              title: 'Bremsbelag',
              subtitle: 'BP-1026-HEL',
              href: '/inventory/80bab63b-c489-52e5-a167-4d049585765a/ledger?sku=BP-1026-HEL',
              score: 1,
              availableQuantity: 32,
              binLocation: 'WH-VIE-01-A01 — Regal A',
              binLocationMore: 1,
            },
          ],
        })}\n`,
      }),
    );
    await page.keyboard.press('ControlOrMeta+k');
    const palette = page.getByPlaceholder(DE_NAV_SEARCH_PLACEHOLDER);
    await expect(palette).toBeVisible();
    await palette.fill('BP-1026');
    await expect(page.getByRole('option', { name: /WH-VIE-01-A01 — Regal A \+1/ })).toBeVisible();
    await testInfo.attach('aut-2292-ctrlk-code-name-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });

  test('WHEN a warehouse filter is set THEN Lagerort and its quantity come from the filtered warehouse while Verfügbar stays the site total', async ({ page }, testInfo) => {
    const warehouseId = '11111111-1111-4111-8111-111111111111';
    const errors = trackErrors(page);
    const filtered = createMockInventoryItem({
      id: '80bab63b-c489-52e5-a167-4d049585765a',
      sku: 'BP-1026-HEL',
      name: 'Bremsbelag',
      quantity_available: 32,
      warehouse_location: 'WH-VIE-01-A01 — Regal A',
      warehouse_location_quantity: 6,
      warehouse_location_more: 0,
    });
    await mockCursorList(page, { path: '/api/inventory', rows: [filtered] });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: warehouseId, name: 'Main Showroom (Vienna)', code: 'WH-VIE-01', type: 'warehouse' }]),
      }),
    );
    for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups', '/api/brands']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
      route.fulfill({ json: priceDiscoveryPage([]) }),
    );

    await page.goto('/inventory');
    await page.getByRole('combobox', { name: DE_INVENTORY.partsList.locationAria }).click();
    await page.getByRole('option', { name: 'Main Showroom (Vienna)' }).click();
    await expect(page).toHaveURL(new RegExp(warehouseId));

    const row = page.locator('[data-table-row="true"]').filter({ hasText: 'BP-1026-HEL' });
    await expect(row.getByText(/WH-VIE-01-A01 — Regal A · 6/)).toBeVisible();
    await expect(row).toContainText('32');
    await testInfo.attach('aut-2292-lagerort-filtered-warehouse-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });
});

/** AUT-1440: the warehouse filter sends the warehouse id (subtree match happens in the API); the name is display only. */
test.describe('Inventory — warehouse filter by id (AUT-1440)', () => {
  const WAREHOUSE_ID = '11111111-1111-4111-8111-111111111111';

  test('WHEN a warehouse is chosen THEN the list is requested by warehouse id and the URL stays shareable', async ({ page }, testInfo) => {
    const requests = await mockCursorList(page, {
      path: '/api/inventory',
      rows: [createMockInventoryItem({ sku: 'AF-1006-BOS', name: 'Luftfilter' })],
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: WAREHOUSE_ID, name: 'Main Showroom (Vienna)', code: 'WH-VIE-01', type: 'warehouse' }]),
      });
    });
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })));
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
      route.fulfill(json(priceDiscoveryPage([]))),
    );
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const failedResponses: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('response', (response) => {
      if (response.status() >= 400 && new URL(response.url()).pathname.startsWith('/api/')) {
        failedResponses.push(`${response.status()} ${response.url()}`);
      }
    });
    await new AutoCorePage(page, 'Artikel').navigate('/inventory');

    await page.getByRole('combobox', { name: DE_INVENTORY.partsList.locationAria }).click();
    await page.getByRole('option', { name: 'Main Showroom (Vienna)' }).click();

    await expect(page).toHaveURL(new RegExp(WAREHOUSE_ID));
    await expect
      .poll(() => requests.list.some((url) => url.searchParams.get('location') === WAREHOUSE_ID))
      .toBe(true);
    await expect(page.getByText('AF-1006-BOS')).toBeVisible();
    expect({ pageErrors, consoleErrors, failedResponses }).toEqual({ pageErrors: [], consoleErrors: [], failedResponses: [] });
    await testInfo.attach('aut-1440-warehouse-filter-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

/**
 * AUT-1460: a refused "Artikel anlegen" must not cost the entries. Simple checks run in the dialog; a server refusal
 * leaves an error row whose "Erneut bearbeiten" reopens the dialog with the entries and the refused field marked.
 */
test.describe('Inventory — create item keeps entries on error (AUT-1460)', () => {
  const COPY = DE_INVENTORY.addItemDialog;

  async function openCreate(page: Page, refusal?: { status: number; body: unknown }) {
    const flowErrors = trackFlowErrors(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
      route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 0 } } }),
    );
    await page.route(/\/api\/margin-rules\/retail-suggestion/, (route) =>
      route.fulfill({ json: { retail_price: null, rule_name: null } }),
    );
    for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
      route.fulfill({ json: priceDiscoveryPage([]) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }));
    await mockCursorList(page, { path: '/api/inventory', rows: [createMockInventoryItem({ sku: 'MOCK-SKU-001' })] });
    // The list prefetches the detail of a hovered row; answer it so the flow has no failed request of its own.
    await page.route(/\/api\/inventory\/00000000-0000-4000-8000-000000000001(\?.*)?$/, (route) =>
      route.fulfill({ json: createMockInventoryItem({ id: '00000000-0000-4000-8000-000000000001', sku: 'MOCK-SKU-001' }) }),
    );
    // The SKU field checks for an existing part number when it is left (AUT-1459).
    await page.route(/\/api\/inventory\/sku-lookup\//, (route) => route.fulfill({ json: { exists: false, itemId: null } }));
    const posts: unknown[] = [];
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      posts.push(route.request().postDataJSON());
      return route.fulfill({ status: refusal?.status ?? 201, json: refusal?.body ?? { id: 'new-1' } });
    });
    await page.goto('/inventory');
    await page.locator('[data-table-row="true"]').first().waitFor();
    await page.getByRole('button', { name: COPY.trigger }).click();
    return { posts, dialog: page.getByRole('dialog'), flowErrors };
  }

  async function fill(dialog: ReturnType<Page['getByRole']>, values: { sku: string; name: string; cost: string; retail: string }) {
    await dialog.getByLabel(COPY.sku).fill(values.sku);
    await dialog.getByLabel(COPY.name).fill(values.name);
    await dialog.getByLabel(COPY.costPrice).fill(values.cost);
    await dialog.getByLabel(COPY.retailPrice).fill(values.retail);
  }

  test('WHEN the cost price is negative and the name is blank THEN the dialog marks both fields and sends nothing', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const { posts, dialog, flowErrors } = await openCreate(page);
    await fill(dialog, { sku: '  UIA-TEST-01 ', name: '   ', cost: '-5', retail: '0' });
    await dialog.getByRole('button', { name: COPY.submit }).click();

    await expect(dialog.getByText(COPY.errors.required)).toBeVisible();
    await expect(dialog.getByText(COPY.errors.priceMin)).toBeVisible();
    await expect(dialog.getByLabel(COPY.costPrice)).toHaveAttribute('aria-invalid', 'true');
    await expect(dialog.getByLabel(COPY.sku)).toHaveValue('  UIA-TEST-01 ');
    expect(posts).toEqual([]);
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
    await testInfo.attach('aut1460-dialog-client-validation-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the server refuses the cost price THEN "Erneut bearbeiten" reopens the dialog with all entries and the price error', async ({ page }, testInfo) => {
    const { posts, dialog, flowErrors } = await openCreate(page, {
      status: 400,
      body: { statusCode: 400, message: ['cost_price must not be less than 0'], error: 'Bad Request' },
    });
    await fill(dialog, { sku: 'UIA-TEST-02', name: 'Bremsbelag', cost: '5', retail: '9' });
    await dialog.getByRole('button', { name: COPY.submit }).click();

    const failedRow = page.getByRole('alert').filter({ hasText: COPY.createFailed });
    await expect(failedRow).toBeVisible();
    expect(posts).toHaveLength(1);
    await testInfo.attach('aut1460-failed-row-edit-again-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await failedRow.getByRole('button', { name: COPY.editAgain }).click();
    await expect(dialog.getByLabel(COPY.sku)).toHaveValue('UIA-TEST-02');
    await expect(dialog.getByLabel(COPY.name)).toHaveValue('Bremsbelag');
    await expect(dialog.getByLabel(COPY.costPrice)).toHaveValue('5');
    await expect(dialog.getByLabel(COPY.retailPrice)).toHaveValue('9');
    await expect(dialog.getByText(COPY.errors.priceMin)).toBeVisible();
    await expect(failedRow).toHaveCount(0);
    expect(flowErrors.consoleErrors).toEqual([]);
    await expect.poll(() => flowErrors.failedResponses).toEqual([expect.stringMatching(/^POST \S+\/api\/inventory 400$/)]);
    await testInfo.attach('aut1460-dialog-reopened-price-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

/** AUT-1466: the unit is selectable when creating an article and quantities show it. */
test.describe('Inventory — unit of measure (AUT-1466)', () => {
  async function openUnitList(page: Page, rows: ReturnType<typeof createMockInventoryItem>[]) {
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
      route.fulfill({ json: priceDiscoveryPage([]) }),
    );
    await mockCursorList(page, { path: '/api/inventory', rows });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await new AutoCorePage(page, 'Artikel').navigate('/inventory');
    await expect(page.getByRole('heading', { name: DE_INVENTORY.partsList.title })).toBeVisible();
  }

  test('WHEN an article has unit l THEN the list shows litres, not pieces', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const errors = trackErrors(page);
    await openUnitList(page, [
      createMockInventoryItem({ id: '90e04e28-5552-5e79-9294-cbc73c274fc6', sku: 'OIL-5W30', name: 'Motoröl 5W-30', quantity_available: 20, unit: 'l' }),
      createMockInventoryItem({ id: 'a9a43cad-5fdf-5f75-b11c-00b6d113d190', sku: 'OF-1007-MAH', name: 'Ölfilter', quantity_available: 14, unit: 'pcs' }),
    ]);
    const oil = page.locator('li[data-table-row="true"]').filter({ hasText: 'OIL-5W30' });
    await expect(oil.getByText('20 l')).toBeVisible();
    await expect(oil.getByText('20 Stk.')).toHaveCount(0);
    await expect(page.locator('li[data-table-row="true"]').filter({ hasText: 'OF-1007-MAH' }).getByText('14 Stk.')).toBeVisible();
    await expectNoPageScroll(page);
    expect(errors, 'console or network errors').toEqual([]);
    await testInfo.attach('aut1466-inventory-list-unit-l-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  const oil = createMockInventoryItem({
    id: '93b66e13-94de-5010-92f2-2e695adb0bd5',
    sku: 'OIL-5W30',
    name: 'Motoröl 5W-30',
    brand: 'Castrol',
    price: 9,
    quantity_available: 20,
    unit: 'l',
  });

  async function openOilDetail(page: Page) {
    for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
    }
    await mockCursorList(page, { path: '/api/inventory', rows: [oil] });
    await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill({ json: createMockListResponse([]) }));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${oil.id}`), (route) => {
      if (route.request().method() === 'PATCH') return route.fulfill({ json: { ...oil, unit: 'kg' } });
      return route.fulfill({ json: { ...oil, cost_price: 4 } });
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${oil.id}/stock-other-sites`), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${oil.id}/history`), (route) =>
      route.fulfill({
        json: inventoryHistoryPage([
          {
            id: 'oil-tx-1',
            quantity: '12',
            type: 'PURCHASE_RECEIPT',
            reference_id: 'PO-OIL-1',
            cost_basis: '4',
            createdAt: '2026-10-10T09:15:00.000Z',
            item: { sku: oil.sku, name: oil.name, unit: 'l' },
            location: { name: 'Hauptlager Wien' },
          },
        ]),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${oil.id}/stock-by-location`), (route) =>
      route.fulfill({
        json: [
          { location_id: 'bin-a', location_code: 'WH-VIE-01-A01', location_name: 'A01', quantity_on_hand: 10, quantity_reserved: 0, last_movement_at: null },
        ],
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ json: [{ id: 'bin-a', name: 'A01', code: 'WH-VIE-01-A01', type: 'bin' }] }),
    );
    await new AutoCorePage(page, '').navigate(`/inventory/${oil.id}/ledger?sku=${oil.sku}`);
  }

  test('WHEN the detail of a litre item opens THEN availability, bin stock and ledger show l', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const errors = trackErrors(page);
    await openOilDetail(page);

    await expect(page.getByText('(20 l)')).toBeVisible();
    const card = page.getByTestId('inventory-stock-by-location');
    await expect(card.getByText('10 l', { exact: true })).toBeVisible();
    const mobileLedger = page.getByTestId('inventory-ledger-mobile-list');
    await expect(mobileLedger.getByText('+12 l')).toBeVisible();
    await expect(page.getByText('Stk.')).toHaveCount(0);
    await expectNoPageScroll(page);
    await testInfo.attach('aut1466-inventory-detail-unit-l-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId('inventory-ledger-table').getByText('+12 l')).toBeVisible();
    expect(errors, 'console or network errors').toEqual([]);
    await testInfo.attach('aut1466-inventory-ledger-unit-l-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });

  test('WHEN a litre item is edited THEN the select starts at Liter and the changed unit is patched', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const errors = trackErrors(page);
    await openOilDetail(page);
    let patched: Record<string, unknown> | null = null;
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && request.url().includes(`/api/inventory/${oil.id}`)) {
        patched = request.postDataJSON() as Record<string, unknown>;
      }
    });

    await page.getByRole('button', { name: DE_INVENTORY.actions.edit, exact: true }).click();
    const unit = page.getByTestId('inventory-unit-select');
    await expect(unit).toContainText(DE_INVENTORY.unit.option.l);
    await unit.click();
    await page.getByRole('option', { name: DE_INVENTORY.unit.option.kg }).click();
    await expect(unit).toContainText(DE_INVENTORY.unit.option.kg);
    await testInfo.attach('aut1466-inventory-edit-dialog-unit-kg-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    await page.getByRole('button', { name: DE_INVENTORY.actions.saveChanges }).click();
    await expect.poll(() => patched).toMatchObject({ sku: 'OIL-5W30', unit: 'kg' });
    expect(errors, 'console or network errors').toEqual([]);
  });
});
