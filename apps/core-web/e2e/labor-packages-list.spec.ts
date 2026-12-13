import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';
import { expectNoPageScroll } from './utils/phone-layout';
import { mockCommonSettingsApi } from './utils/settings-api-mocks';

/** AUT-2164: package list shows price, validity, item count and brand, with a "currently valid" filter. API is mocked. */

const version = (extra: Record<string, unknown>) => ({
  id: 'v1',
  version: 1,
  valid_from: '2020-01-01',
  valid_to: null,
  fixed_price_net: null,
  items: [
    { id: 'i1', type: 'LABOR', quantity: '1', labor_operation_code: 'BRK-003' },
    { id: 'i2', type: 'PART', quantity: '2', catalog_item_sku: 'SKU-1' },
  ],
  ...extra,
});

const PACKAGES = [
  { id: 'p1', code: 'CUPRA-SVC', name: 'Cupra Service', is_active: true, versions: [version({ fixed_price_net: '199.00', fit_make: 'Cupra' })] },
  { id: 'p2', code: 'INSP-K', name: 'Kleine Inspektion', is_active: true, versions: [version({ id: 'v2', valid_to: '2020-12-31' })] },
];

async function json(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function openList(page: Page, items: unknown[]) {
  await mockCommonSettingsApi(page);
  await json(page, '/api/inventory/locations/tree', []);
  await json(page, '/api/saved-views', []);
  await json(page, '/api/labor/price-groups', { data: [] });
  await json(page, '/api/labor/categories', { data: [], meta: { total: 0, topLevelCount: 0, childCount: 0 } });
  await json(page, '/api/labor/operations', { data: [], meta: { total: 0, page: 1, limit: 25, totalPages: 1 } });
  await json(page, '/api/labor/packages', { items, nextCursor: null });
  await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/labor');
}

test.describe('Labor packages list columns and filter', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('list shows price, validity, positions and brand (happy)', async ({ page }, testInfo) => {
    await openList(page, PACKAGES);
    const cupra = page.getByTestId('labor-package-meta-CUPRA-SVC');
    await expect(cupra).toContainText('Festpreis');
    await expect(cupra).toContainText('01.01.2020 – offen');
    await expect(cupra).toContainText('2 Positionen');
    await expect(cupra).toContainText('Cupra');
    await expect(page.getByTestId('labor-package-meta-INSP-K')).toContainText('Preis berechnet');
    await page.getByTestId('labor-packages-section').scrollIntoViewIfNeeded();
    await expectNoPageScroll(page);
    await testInfo.attach('labor-packages-list-columns-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('filter keeps only currently valid packages', async ({ page }, testInfo) => {
    await openList(page, PACKAGES);
    await page.getByTestId('labor-packages-filter-current').click();
    await expect(page.getByTestId('labor-package-CUPRA-SVC')).toBeVisible();
    await expect(page.getByTestId('labor-package-INSP-K')).toHaveCount(0);
    await testInfo.attach('labor-packages-filter-current-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('filter shows an empty state when nothing is valid (empty)', async ({ page }, testInfo) => {
    await openList(page, [PACKAGES[1]]);
    await page.getByTestId('labor-packages-filter-current').click();
    await expect(page.getByTestId('labor-packages-empty')).toHaveText('Keine aktuell gültigen Pakete');
    await testInfo.attach('labor-packages-filter-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
