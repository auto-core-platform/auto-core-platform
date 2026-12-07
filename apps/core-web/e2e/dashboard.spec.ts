import { expectNoCriticalA11yViolations } from "./utils/a11y";
import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_COMMON } from './helpers/de-common';
import { DE_SHELL } from './helpers/de-shell';
import { createMockInventoryItem, createMockSalesOrder, createMockListResponse } from './utils/mock-factories';

/**
 * Blueprint Validation Suite — Dashboard Page
 *
 * Tests cover:
 *   1. Page load with header (h1 "Dashboard", subtitle).
 *   2. Empty state when no widgets are saved in localStorage.
 *   3. Widget rendering for "list" display type with mocked API data.
 *   4. Widget rendering for "metric" display type.
 *   5. Widget empty-data state ("No data for this widget.").
 *   6. Widget removal via the X button.
 *
 * All API calls are mocked and widget state is seeded via localStorage
 * so tests are deterministic and do not depend on database seed state.
 */

/**
 * We need the app's DashboardWidgetsProvider to use the same userKey
 * that we seed here. Since the E2E env skips auth (VITE_E2E_SKIP_AUTH),
 * we look at how the app determines the userKey.
 */
function createListWidget(overrides: Partial<MockWidget> = {}): MockWidget {
  return {
    id: 'widget-list-1',
    name: 'Active Inventory',
    sourceKey: 'inventory',
    sourceLabel: 'Inventory',
    href: '/inventory?search=',
    displayType: 'list',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function createMetricWidget(overrides: Partial<MockWidget> = {}): MockWidget {
  return {
    id: 'widget-metric-1',
    name: 'Total Sales Value',
    sourceKey: 'sales-orders',
    sourceLabel: 'Sales Orders',
    href: '/sales-orders?search=',
    displayType: 'metric',
    metricCalculation: 'sum',
    metricField: 'total_amount',
    createdAt: '2026-01-02T00:00:00Z',
    ...overrides,
  };
}

type MockWidget = {
  id: string;
  name: string;
  sourceKey: string;
  sourceLabel: string;
  href: string;
  displayType: 'list' | 'donut' | 'metric';
  groupByField?: string;
  metricCalculation?: 'count' | 'sum';
  metricField?: string;
  createdAt: string;
};


test.describe('Blueprint: Dashboard Page', () => {
  test('renders page header with title and without explanatory subtitle', async ({ page }) => {
    // Navigate without seeding any widgets — just verify the header
    await page.goto('/dashboard');
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('heading', { level: 1, name: DE_COMMON.dashboard.title })).toBeVisible();
    await expect(page.getByText(DE_COMMON.dashboard.description)).toHaveCount(0);
  });

  test('shows empty state when no widgets are saved', async ({ page }) => {
    // Clear any stale localStorage before navigating
    await page.addInitScript(() => {
      // Remove all dashboard widget keys
      for (const key of Object.keys(window.localStorage)) {
        if (key.startsWith('acp:dashboard-widgets:')) {
          window.localStorage.removeItem(key);
        }
      }
    });

    await page.goto('/dashboard');
    await page.waitForLoadState('networkidle');

    // Empty state message
    await expect(page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible();
  });

  test('renders a list widget with mocked inventory data', async ({ page }) => {
    const widget = createListWidget();

    // Determine the actual storage key used by the app
    // First, let's find out what userKey the provider uses in E2E mode
    await seedWidgetsForApp(page, [widget]);

    // Mock the inventory API that the widget will call
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([
            createMockInventoryItem({ id: '1', sku: 'BRK-001', name: 'Brake Pad Set', brand: 'Bosch', status: 'ACTIVE' }),
            createMockInventoryItem({ id: '2', sku: 'OIL-005', name: '5W-30 Engine Oil', brand: 'Castrol', status: 'ACTIVE' }),
          ]),
        ),
      });
    });

    await page.goto('/dashboard');
    await page.waitForLoadState('networkidle');

    // Widget card should be visible with its title and source label
    await expect(page.getByText('Active Inventory')).toBeVisible();
    await expect(page.getByText('Inventory').first()).toBeVisible();

    // List preview rows should render (using listPreviewFields: sku, name, status)
    await expect(page.getByText('BRK-001')).toBeVisible();
    await expect(page.getByText('OIL-005')).toBeVisible();
  });

  test('renders a metric widget with summed value', async ({ page }) => {
    const widget = createMetricWidget();

    await seedWidgetsForApp(page, [widget]);

    // Mock the sales-orders API
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([
            createMockSalesOrder({ id: 'so-1', order_number: 'SO-2026-0001', status: 'CONFIRMED', total_amount: '1250.00' }),
            createMockSalesOrder({ id: 'so-2', order_number: 'SO-2026-0002', status: 'COMPLETED', total_amount: '750.00' }),
          ]),
        ),
      });
    });

    await page.goto('/dashboard');
    await page.waitForLoadState('networkidle');

    // Widget title
    await expect(page.getByText('Total Sales Value')).toBeVisible();

    // Metric label
    await expect(page.getByText(DE_COMMON.dashboard.summedValue)).toBeVisible();
  });

  test('shows "No data for this widget." when API returns empty data', async ({ page }) => {
    const widget = createListWidget({ id: 'widget-empty-1', name: 'Empty Widget' });

    await seedWidgetsForApp(page, [widget]);

    // Mock inventory API returning empty data
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([])),
      });
    });

    await page.goto('/dashboard');
    await page.waitForLoadState('networkidle');

    // Widget should show "No data for this widget."
    await expect(page.getByText(DE_COMMON.dashboard.noWidgetData)).toBeVisible();
  });

  test('removes a widget when the X button is clicked', async ({ page }) => {
    const widget = createListWidget({ name: 'Removable Widget' });

    await seedWidgetsForApp(page, [widget]);

    // Mock inventory API
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([])),
      });
    });

    await page.goto('/dashboard');
    await page.waitForLoadState('networkidle');

    // Widget is visible
    await expect(page.getByText('Removable Widget')).toBeVisible();

    // Click the remove button
    await page
      .getByRole('button', {
        name: DE_COMMON.dashboard.removeWidgetAria.replace('{{name}}', 'Removable Widget'),
      })
      .click();

    // Widget should disappear, empty state should appear
    await expect(page.getByText('Removable Widget')).not.toBeVisible();
    await expect(page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible();
  });

  test('renders multiple widgets in the grid', async ({ page }) => {
    const listWidget = createListWidget();
    const metricWidget = createMetricWidget();

    await seedWidgetsForApp(page, [listWidget, metricWidget]);

    // Mock both APIs
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([
            createMockInventoryItem({ id: '1', sku: 'BRK-001', name: 'Brake Pad Set', brand: 'Bosch', status: 'ACTIVE' }),
          ]),
        ),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([
            createMockSalesOrder({ id: 'so-1', order_number: 'SO-2026-0001', status: 'CONFIRMED', total_amount: '500.00' }),
          ]),
        ),
      });
    });

    await page.goto('/dashboard');
    await page.waitForLoadState('networkidle');

    // Both widgets should be visible
    await expect(page.getByText('Active Inventory')).toBeVisible();
    await expect(page.getByText('Total Sales Value')).toBeVisible();

    // Grid should have the correct layout class
    await expectNoCriticalA11yViolations(page);
    const grid = page.locator('.dashboard-widgets-grid');
    await expect(grid).toBeVisible();
  });
});

test.describe('Dashboard donut sample hint (AUT-1091)', () => {
  test('WHEN the donut is computed from the first 50 of 320 THEN the hint is one short line', async ({ page }, testInfo) => {
    const vehicles = Array.from({ length: 50 }, (_, index) => ({
      id: `v${index}`,
      make: index % 2 === 0 ? 'BMW' : 'Audi',
      model: 'A4',
      plate: `W-${index}`,
      year: 2020,
    }))
    await seedWidgetsForApp(page, [
      {
        id: 'veh-donut',
        name: 'Bestand nach Marke',
        sourceKey: 'vehicles',
        sourceLabel: 'Fahrzeuge',
        href: '/vehicles',
        displayType: 'donut',
        groupByField: 'make',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ])
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: vehicles, meta: { total: 320, page: 1, limit: 50, pageCount: 7 } }),
      })
    })

    for (const viewport of [
      { name: '1280', width: 1280, height: 800 },
      { name: '375', width: 375, height: 812 },
    ]) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.goto('/dashboard')
      const hint = page.getByTestId('widget-partial-hint')
      await expect(hint).toBeVisible()
      await expect(hint).toHaveText('Erste 50 von 320')
      const text = (await hint.textContent()) ?? ''
      expect(text.length).toBeLessThanOrEqual(40)
      await hint.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-1091-dashboard-donut-sample-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    }
  })
})

/**
 * Seeds widgets into the app's localStorage using the exact storage key
 * that the DashboardWidgetsProvider will read from in E2E skip-auth mode.
 *
 * The skip-auth flow uses a fixed email as the effective user key, so we can
 * seed the single deterministic storage entry without monkey-patching
 * localStorage access.
 */
async function seedWidgetsForApp(page: import('@playwright/test').Page, widgets: MockWidget[]) {
  const serialized = JSON.stringify(widgets);
  await page.addInitScript(
    ({ value }: { value: string }) => {
      const storageKey = 'acp:dashboard-widgets:e2e-test-user';
      window.localStorage.setItem(storageKey, value);
    },
    { value: serialized },
  );
}

test.describe('Dashboard widget edit and order (AUT-1258)', () => {
  // Seeds only when nothing is stored yet, so edits survive page.reload().
  const seedWidgetsOnce = (page: import('@playwright/test').Page, widgets: MockWidget[]) =>
    page.addInitScript(
      ({ value }: { value: string }) => {
        const storageKey = 'acp:dashboard-widgets:e2e-test-user';
        if (window.localStorage.getItem(storageKey) === null) window.localStorage.setItem(storageKey, value);
      },
      { value: JSON.stringify(widgets) },
    );

  const emptyInventory = (page: import('@playwright/test').Page) =>
    page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([])),
      });
    });


  test('WHEN a widget is renamed and moved up THEN name and order survive a reload', async ({ page }, testInfo) => {
    await seedWidgetsOnce(page, [
      createListWidget({ id: 'w-a', name: 'Erstes Widget' }),
      createListWidget({ id: 'w-b', name: 'Zweites Widget' }),
    ]);
    await emptyInventory(page);
    await page.goto('/dashboard');

    await page.getByRole('button', { name: 'Menü für Widget Zweites Widget' }).click();
    await page.getByRole('menuitem', { name: 'Bearbeiten' }).click();
    const dialog = page.getByRole('dialog', { name: 'Widget bearbeiten' });
    await expect(dialog.getByLabel('Widget-Name')).toHaveValue('Zweites Widget');
    await dialog.getByLabel('Widget-Name').fill('Wichtigste Kennzahl');
    await dialog.getByRole('button', { name: 'Speichern' }).click();

    await page.getByRole('button', { name: 'Menü für Widget Wichtigste Kennzahl' }).click();
    await page.getByRole('menuitem', { name: 'Nach oben' }).click();

    await page.reload();
    const titles = page.locator('.dashboard-widgets-grid button[title]');
    await expect(titles).toHaveText(['Wichtigste Kennzahl', 'Erstes Widget']);
    await testInfo.attach('aut-1258-widget-renamed-moved-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the widget menu is opened at 375px THEN trigger and items are at least 44px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await seedWidgetsOnce(page, [createListWidget({ id: 'w-a', name: 'Erstes Widget' })]);
    await emptyInventory(page);
    await page.goto('/dashboard');

    const trigger = page.getByRole('button', { name: 'Menü für Widget Erstes Widget' });
    const triggerBox = await trigger.boundingBox();
    expect(triggerBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(triggerBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    await trigger.click();
    for (const name of ['Bearbeiten', 'Nach oben', 'Nach unten']) {
      const box = await page.getByRole('menuitem', { name }).boundingBox();
      expect(box?.height ?? 0, `${name} height`).toBeGreaterThanOrEqual(44);
    }
    await testInfo.attach('aut-1258-widget-menu-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the locale is English THEN the menu texts are English', async ({ page }, testInfo) => {
    await seedWidgetsOnce(page, [createListWidget({ id: 'w-a', name: 'First widget' })]);
    await emptyInventory(page);
    await page.goto('/dashboard');
    await page.getByRole('button', { name: DE_SHELL.user.accountEmail }).click();
    await page.getByTestId('language-option-en').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Menu for widget First widget' }).click();
    await expect(page.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Move up' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Move down' })).toBeVisible();
    await testInfo.attach('aut-1258-widget-menu-en-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
