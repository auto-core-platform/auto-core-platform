import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_INVENTORY } from './helpers/de-inventory';
import { mockCursorList } from './utils/cursor-list-mock';
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock';
import { createMockInventoryItem } from './utils/mock-factories';
import { pageOverflow } from './utils/phone-layout';
import { trackErrors } from './utils/track-errors';

/**
 * AUT-1457: below 1024 px the sidebar starts as an icon rail, so the parts list keeps the full width on a
 * tablet. From 1280 px on, and for a stored choice, nothing changes.
 */

const SIDEBAR_KEY = 'acp:sidebar-collapsed';

function iconRail(page: Page) {
  return page.locator('[data-slot="sidebar"]');
}

async function openParts(page: Page) {
  await mockInventoryPageChrome(page);
  const rows = Array.from({ length: 8 }, (_, index) =>
    createMockInventoryItem({ id: `item-${index}`, sku: `SKU-000${index}`, name: `Bremsscheibe 000${index}` }),
  );
  await mockCursorList(page, { path: '/api/inventory', rows });
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }));
  await page.goto('/inventory');
  await expect(page.getByRole('heading', { name: DE_INVENTORY.partsList.title })).toBeVisible();
  await expect(page.getByText('SKU-0000').first()).toBeVisible();
}

test.describe('AUT-1457: sidebar on a tablet', () => {
  test('WHEN a tablet at 768 px loads the parts list for the first time THEN the sidebar is an icon rail and the table does not scroll sideways', async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 768, height: 1024 });
    await openParts(page);

    await expect(iconRail(page)).toHaveAttribute('data-state', 'collapsed');
    await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0);
    const main = await page.locator('#main-content').boundingBox();
    expect(main!.x, 'content starts next to the icon rail').toBeLessThan(100);
    expect(main!.width, 'content gets nearly the full width').toBeGreaterThan(680);
    expect(errors, 'console, page and network errors').toEqual([]);
    await testInfo.attach('inventory-sidebar-collapsed-de-768', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN a tablet visitor expanded the sidebar before THEN it stays expanded after a reload', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.addInitScript((key) => window.localStorage.setItem(key, 'false'), SIDEBAR_KEY);
    await openParts(page);

    await expect(iconRail(page)).toHaveAttribute('data-state', 'expanded');
    await testInfo.attach('inventory-sidebar-stored-expanded-de-768', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the screen is 1280 px wide and nothing is stored THEN the sidebar is expanded as before', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await openParts(page);

    await expect(iconRail(page)).toHaveAttribute('data-state', 'expanded');
    expect(errors, 'console, page and network errors').toEqual([]);
    await testInfo.attach('inventory-sidebar-expanded-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
