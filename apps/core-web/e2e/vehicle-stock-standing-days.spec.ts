import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockVehicleStockRow } from './utils/mock-factories';
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock';
import { mockCursorList } from './utils/cursor-list-mock';
import { deVehicleStock } from '../src/test/de-vehicleStock';
import { pageOverflow } from './utils/phone-layout';

/** AUT-1695: the Verkaufsleiter spots long-standers in the stock list. Demo data only, no backend. */
const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

const volvo = createMockVehicleStockRow({
  id: 'veh-volvo',
  make: 'Volvo',
  model: 'V60',
  vin: 'YV1ZZZ1111A000001',
  plate: 'W-VO-60',
  stock_status: 'RESERVED',
  mileage: 45000,
});
const rows = [
  { ...createMockVehicleStockRow({ id: 'veh-new', make: 'Audi', model: 'A4', vin: 'WAUZZZ0000A000002', plate: 'W-AU-4', inventory_role: 'NEW', mileage: 10 }), stock_received_at: daysAgo(2), listing_price_gross_eur: '41500.00', reserved_for_customer: null },
  { ...volvo, inventory_role: 'USED', stock_received_at: daysAgo(220), listing_price_gross_eur: '24990.00', reserved_for_customer: { id: 'c-1', first_name: 'Eva', last_name: 'Huber', company_name: null } },
  { ...createMockVehicleStockRow({ id: 'veh-mid', make: 'BMW', model: '320d', vin: 'WBAZZZ2222A000003', plate: 'W-BM-3', inventory_role: 'DEMO', mileage: 3200 }), stock_received_at: daysAgo(120), listing_price_gross_eur: null, reserved_for_customer: null },
];

type Row = (typeof rows)[number];

/** Console errors, uncaught page errors and failed vehicle-stock responses of the flow (failed loads of unmocked shell calls are not part of it). */
function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  const isFlowUrl = (url: string) => /\/api\/vehicle-stock/.test(url);
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const isResourceNoise = message.text().startsWith('Failed to load resource') && !isFlowUrl(message.location().url);
    if (!isResourceNoise) errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && isFlowUrl(response.url())) errors.push(`${response.status()} ${response.url()}`);
  });
  return errors;
}

/** Server-side stand-in: search incl. reserving customer, sort by Standtage (most days = oldest receipt date). */
function filterRows(all: Row[], params: URLSearchParams): Row[] {
  const search = (params.get('search') ?? '').toLowerCase();
  const matches = all.filter((row) => {
    // Like the API: vehicle fields match the whole text; the reserving customer matches word by word (all words, any name column).
    const vehicleText = `${row.make} ${row.model} ${row.vin}`.toLowerCase();
    const customer = row.reserved_for_customer;
    const names = customer ? [customer.first_name, customer.last_name, customer.company_name ?? ''].map((name) => name.toLowerCase()) : [];
    const words = search.split(/\s+/).filter(Boolean);
    const customerMatch = names.length > 0 && words.every((word) => names.some((name) => name.includes(word)));
    return !search || vehicleText.includes(search) || customerMatch;
  });
  if (params.get('sortField') !== 'stock_days') return matches;
  const factor = params.get('sortDirection') === 'desc' ? -1 : 1;
  return [...matches].sort((a, b) => (Date.parse(b.stock_received_at) - Date.parse(a.stock_received_at)) * factor);
}

const STOCK_URL = '/vehicle-stock?filter_stock_status=IN_STOCK';

test.describe('AUT-1695: Vehicle stock list — Standtage, price, km, Art, Reserviert für', () => {
  test('WHEN the list opens THEN Standtage, price, km, Art and Reserviert für show and the long-stander is flagged', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
    await mockCursorList(page, { path: '/api/vehicle-stock', rows, filterRows });
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(STOCK_URL);

    const volvoRow = page.locator('[data-table-row="true"]').filter({ hasText: 'Volvo V60' });
    await expect(volvoRow.getByTestId('stock-standing-days')).toHaveAttribute('data-tier', 'critical');
    await expect(volvoRow.getByTestId('stock-standing-days')).toHaveText('220 T.');
    await expect(volvoRow).toContainText('24.990');
    await expect(volvoRow).toContainText('45.000');
    await expect(volvoRow).toContainText('Gebraucht');
    await expect(volvoRow).toContainText('Eva Huber');
    // No price, no reservation: dashes instead of values.
    const bmwRow = page.locator('[data-table-row="true"]').filter({ hasText: 'BMW 320d' });
    await expect(bmwRow.getByRole('cell', { name: '—', exact: true })).toHaveCount(2);
    const tiers = await page.getByTestId('stock-standing-days').evaluateAll((els) => els.map((el) => el.getAttribute('data-tier')));
    expect(tiers.sort()).toEqual(['critical', 'normal', 'warning']);

    await testInfo.attach('aut1695-stock-list-columns-flags-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors, 'no console or network errors').toEqual([]);
  });

  test('WHEN Standtage is sorted descending THEN the request is cursor-based and the Volvo V60 is on top', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
    const requests = await mockCursorList(page, { path: '/api/vehicle-stock', rows, filterRows });
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(STOCK_URL);
    await expect(page.getByText('Volvo V60')).toBeVisible();

    const sortButton = page.getByRole('button', { name: 'Standtage', exact: true });
    await sortButton.click();
    await sortButton.click();

    await expect(page.getByRole('columnheader', { name: 'Standtage' })).toHaveAttribute('aria-sort', 'descending');
    const sorted = requests.list.filter(
      (url) => url.searchParams.get('sortField') === 'stock_days' && url.searchParams.get('sortDirection') === 'desc',
    );
    expect(sorted.length).toBeGreaterThan(0);
    expect(sorted[0].searchParams.get('pagination')).toBe('cursor');
    await expect(page.locator('[data-table-row="true"]').first()).toContainText('Volvo V60');

    await testInfo.attach('aut1695-stock-list-sorted-standtage-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors, 'no console or network errors').toEqual([]);
  });

  test('WHEN the reserving customer is searched THEN the reserved vehicle is found, and an unknown name shows the empty state', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
    const requests = await mockCursorList(page, { path: '/api/vehicle-stock', rows, filterRows });
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(STOCK_URL);
    const search = page.getByPlaceholder(deVehicleStock.stockList.searchPlaceholder);

    await search.fill('Eva Huber');
    await expect(page.locator('[data-table-row="true"]')).toHaveCount(1);
    await expect(page.locator('[data-table-row="true"]').first()).toContainText('Volvo V60');
    expect(requests.list.some((url) => url.searchParams.get('search') === 'Eva Huber')).toBe(true);
    await testInfo.attach('aut1695-stock-list-search-customer-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await search.fill('Niemand');
    await expect(page.locator('[data-table-row="true"]')).toHaveCount(0);
    await testInfo.attach('aut1695-stock-list-search-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors, 'no console or network errors').toEqual([]);
  });

  test.describe('at 375px', () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test('WHEN the viewport is 375px THEN the long-stander card shows Standtage and price without horizontal scroll', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockCursorList(page, { path: '/api/vehicle-stock', rows, filterRows });
      await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(STOCK_URL);

      const card = page.locator('li[data-table-row="true"]').filter({ hasText: 'Volvo V60' });
      await expect(card).toBeVisible();
      await expect(card.getByTestId('stock-standing-days')).toHaveAttribute('data-tier', 'critical');
      expect((await card.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

      await testInfo.attach('aut1695-stock-list-long-stander-card-de-375', { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors, 'no console or network errors').toEqual([]);
    });
  });
});
