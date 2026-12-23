import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_INVENTORY } from './helpers/de-inventory';
import { DE_COMMON } from './helpers/de-common';
import { mockCursorList } from './utils/cursor-list-mock';
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock';
import { createMockInventoryItem } from './utils/mock-factories';
import { pageOverflow } from './utils/phone-layout';
import { trackRequests } from './utils/settled-requests';
import { trackErrors } from './utils/track-errors';

/**
 * AUT-1457: below 1024 px the sidebar starts as an icon rail, so the parts list keeps the full width on a
 * tablet. From 1280 px on, and for a stored choice, nothing changes.
 */

function iconRail(page: Page) {
  return page.locator('[data-slot="sidebar"]');
}

async function openParts(page: Page, path = '/inventory') {
  await mockInventoryPageChrome(page);
  const rows = Array.from({ length: 8 }, (_, index) =>
    createMockInventoryItem({ id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, sku: `SKU-000${index}`, name: `Bremsscheibe 000${index}` }),
  );
  await mockCursorList(page, { path: '/api/inventory', rows });
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }));
  await page.goto(path);
  await expect(page.getByRole('heading', { name: DE_INVENTORY.partsList.title })).toBeVisible();
  await expect(page.getByText('SKU-0000').first()).toBeVisible();
}

test.describe('AUT-1457: sidebar on a tablet', () => {
  test.use({ hasTouch: true });

  test('WHEN a tablet at 768 px loads the parts list for the first time THEN the sidebar is an icon rail and the table does not scroll sideways', async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 768, height: 1024 });
    await openParts(page);

    await expect(iconRail(page)).toHaveAttribute('data-state', 'collapsed');
    await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0);
    // The table scrolls inside its own container, so the page-level check above is not enough.
    const scroller = page.locator('table').first().locator('xpath=ancestor::*[contains(@class,"overflow-x-auto") or contains(@class,"overflow-auto")][1]');
    await expect.poll(() => scroller.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    for (const name of [DE_INVENTORY.partsList.columns.part, DE_INVENTORY.partsList.columns.description, DE_INVENTORY.partsList.columns.available, DE_INVENTORY.partsList.columns.onOrder]) {
      const header = page.getByRole('columnheader', { name: new RegExp(name) });
      await expect(header).toBeVisible();
      const box = (await header.boundingBox())!;
      expect(box.x + box.width, `${name} inside the viewport`).toBeLessThanOrEqual(768);
    }
    const main = await page.locator('#main-content').boundingBox();
    expect(main!.x, 'content starts next to the icon rail').toBeLessThan(100);
    expect(main!.width, 'content gets nearly the full width').toBeGreaterThan(680);
    expect(errors, 'console, page and network errors').toEqual([]);
    await testInfo.attach('inventory-sidebar-collapsed-de-768', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-2418: WHEN a touch tablet at 1024x768 loads the parts list for the first time THEN the sidebar is an icon rail and the table does not scroll sideways', async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 1024, height: 768 });
    await openParts(page);

    await expect(iconRail(page)).toHaveAttribute('data-state', 'collapsed');
    await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0);
    const scroller = page.locator('table').first().locator('xpath=ancestor::*[contains(@class,"overflow-x-auto") or contains(@class,"overflow-auto")][1]');
    await expect.poll(() => scroller.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    expect(errors, 'console, page and network errors').toEqual([]);
    await testInfo.attach('inventory-sidebar-collapsed-de-1024-touch', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-2418: WHEN a touch tablet at 1024x768 has a stored expanded choice THEN the sidebar stays expanded', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.addInitScript(() => window.localStorage.setItem('acp:sidebar-collapsed', 'false'));
    await openParts(page);

    await expect(iconRail(page)).toHaveAttribute('data-state', 'expanded');
    await testInfo.attach('inventory-sidebar-stored-expanded-de-1024-touch', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN a tablet visitor expands the sidebar THEN it stays expanded after a reload', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const requestsSettled = trackRequests(page);
    await page.setViewportSize({ width: 768, height: 1024 });
    await openParts(page);
    await expect(iconRail(page)).toHaveAttribute('data-state', 'collapsed');
    await page.locator('[data-sidebar="trigger"]').first().click();
    await expect(iconRail(page)).toHaveAttribute('data-state', 'expanded');
    // The page still loads text bundles in the background; a reload would cancel them.
    await requestsSettled();
    await page.reload();
    await expect(page.getByRole('heading', { name: DE_INVENTORY.partsList.title })).toBeVisible();

    await expect(iconRail(page)).toHaveAttribute('data-state', 'expanded');
    expect(errors, 'console, page and network errors').toEqual([]);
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

test.describe('AUT-1457: icon rail on touch', () => {
  test.use({ hasTouch: true });

  test('WHEN a touch tablet at 768 px loads the app THEN every rail button fits inside the rail and is at least 44 px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await openParts(page);

    const sidebar = iconRail(page);
    await expect(sidebar).toHaveAttribute('data-state', 'collapsed');
    const rail = page.locator('[data-slot="sidebar-container"]');
    const railBox = (await rail.boundingBox())!;
    const buttons = rail.locator('[data-sidebar="menu-button"]:visible, [data-sidebar="header"] button:visible, [data-sidebar="footer"] button:visible');
    const count = await buttons.count();
    expect(count).toBeGreaterThan(0);
    for (let index = 0; index < count; index += 1) {
      const box = (await buttons.nth(index).boundingBox())!;
      expect(box.x, `button ${index} left edge`).toBeGreaterThanOrEqual(railBox.x);
      expect(box.x + box.width, `button ${index} right edge`).toBeLessThanOrEqual(railBox.x + railBox.width + 0.5);
      expect(box.width, `button ${index} width`).toBeGreaterThanOrEqual(44);
      expect(box.height, `button ${index} height`).toBeGreaterThanOrEqual(44);
    }
    // The nav list is the rail's scroll area: it must not scroll sideways.
    const content = rail.locator('[data-sidebar="content"]');
    expect(await content.evaluate((node) => node.scrollWidth - node.clientWidth), 'rail horizontal overflow').toBeLessThanOrEqual(0);
    // Icon-only rail: no label text may be left next to an icon (a visible span is wider than 1 px).
    const visibleLabels = await buttons.evaluateAll((nodes) =>
      nodes.flatMap((node) => [...node.querySelectorAll('span')].filter((span) => span.textContent?.trim() && span.getBoundingClientRect().width > 1).map((span) => span.textContent)),
    );
    expect(visibleLabels, 'label text visible in the icon rail').toEqual([]);
    await testInfo.attach('sidebar-touch-rail-de-768', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('AUT-1457: column menu on a tablet', () => {
  test.use({ hasTouch: true });

  test('WHEN a tablet visitor checks Standardplatz in the column menu THEN the column shows and ?cols= stays as it was', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 768, height: 1024 });
    await openParts(page);
    const available = new RegExp(DE_INVENTORY.partsList.columns.defaultLocation);
    await expect(page.getByRole('columnheader', { name: available })).toHaveCount(0);

    await page.getByRole('button', { name: DE_COMMON.dataTable.columns, exact: true }).click();
    const item = page.getByRole('menuitemcheckbox', { name: available });
    await expect(item).toHaveAttribute('aria-checked', 'false');
    await item.click();

    await expect(item).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('columnheader', { name: available })).toBeVisible();
    expect(new URL(page.url()).searchParams.get('cols'), 'cols is not written').toBeNull();
    expect(errors, 'console, page and network errors').toEqual([]);
    await testInfo.attach('inventory-column-menu-available-shown-de-768', { body: await page.screenshot(), contentType: 'image/png' });
  });
  test('WHEN a tablet visitor resets the columns THEN a shown tablet column is hidden again and ?cols= is cleared', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 768, height: 1024 });
    // Closing the menu leaves the pointer on a row, which prefetches that part's detail.
    await page.route(/\/api\/inventory\/00000000-0000-4000-8000-\d+$/, (route) => route.fulfill({ json: createMockInventoryItem({ id: '00000000-0000-4000-8000-000000000000' }) }));
    await openParts(page, '/inventory?cols=name');
    const available = new RegExp(DE_INVENTORY.partsList.columns.defaultLocation);
    await page.getByRole('button', { name: DE_COMMON.dataTable.columns, exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: available }).click();
    await expect(page.getByRole('menuitemcheckbox', { name: available })).toHaveAttribute('aria-checked', 'true');

    await page.getByRole('menuitem', { name: DE_COMMON.dataTable.reset }).click();
    await expect(page.getByRole('menuitemcheckbox', { name: available })).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');

    await expect(page.getByRole('columnheader', { name: available })).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: new RegExp(DE_INVENTORY.partsList.columns.description) })).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.get('cols'), { message: 'cols is cleared' }).toBeNull();
    expect(errors, 'console, page and network errors').toEqual([]);
    await testInfo.attach('inventory-column-menu-reset-de-768', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('AUT-1457: ?cols= means the same on every width', () => {
  for (const { width, height } of [{ width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
    test(`WHEN /inventory?cols=status loads at ${width} px THEN Status is toggled away at every width`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height });
      await openParts(page, '/inventory?cols=status');
      // `cols=status` toggles Status away from its default (visible), so it is hidden at every width.
      await expect(page.getByRole('columnheader', { name: new RegExp(DE_INVENTORY.partsList.columns.status) })).toHaveCount(0);
      await testInfo.attach(`inventory-cols-status-hidden-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }
});
