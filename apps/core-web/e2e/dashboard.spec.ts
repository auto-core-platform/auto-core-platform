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
 *   2. Empty state when the server holds no widgets.
 *   3. Widget rendering for "list" display type with mocked API data.
 *   4. Widget rendering for "metric" display type.
 *   5. Widget empty-data state ("No data for this widget.").
 *   6. Widget removal via the X button.
 *
 * All API calls are mocked and widget state is served by a mocked /api/dashboard-widgets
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
    await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    );
    // A user who removed every widget keeps an empty dashboard (no role defaults are put back in).
    await page.addInitScript(() => window.localStorage.setItem('acp:dashboard-widgets:e2e-test-user:defaults', '1'));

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

  test('WHEN a list widget row is clicked THEN the record detail opens (AUT-1255)', async ({ page }, testInfo) => {
    await seedWidgetsForApp(page, [createListWidget()]);
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([createMockInventoryItem({ id: 'item-1', sku: 'BRK-001', name: 'Brake Pad Set', brand: 'Bosch', status: 'ACTIVE' })]),
        ),
      });
    });

    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    // The smoke run has no backend: unrelated dashboard cards 502, so only this widget's own request counts.
    page.on('response', (response) => {
      if (response.url().includes('/api/inventory') && response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
    });

    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/dashboard');
    const link = page.getByRole('link', { name: /BRK-001/ });
    await expect(link).toHaveAttribute('href', '/inventory/item-1/ledger');
    const box = await link.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await link.scrollIntoViewIfNeeded();
    await testInfo.attach('aut-1255-dashboard-list-row-link-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    await page.waitForLoadState('networkidle');
    expect(problems).toEqual([]);

    await link.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/inventory\/item-1\/ledger/);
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

  test('undo toast restores a removed widget at its old position (AUT-1257)', async ({ page }, testInfo) => {
    // Distinct createdAt values: the server list is createdAt-ordered, and undo restores the original createdAt.
    const first = createListWidget({ id: 'w-first', name: 'First Widget', createdAt: '2026-01-01T00:00:00Z' });
    const second = createListWidget({ id: 'w-second', name: 'Second Widget', createdAt: '2026-01-02T00:00:00Z' });
    const third = createListWidget({ id: 'w-third', name: 'Third Widget', createdAt: '2026-01-03T00:00:00Z' });
    await seedWidgetsForApp(page, [first, second, third]);
    // "Failed to load resource" lines come from unrelated cards without a backend; network health is asserted per
    // response on the widget endpoint instead.
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('response', (response) => {
      if (response.url().includes('/api/inventory') && response.status() >= 400) {
        errors.push(`${response.status()} ${response.url()}`);
      }
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) });
    });

    await page.goto('/dashboard');
    await page.waitForLoadState('networkidle');

    await page
      .getByRole('button', { name: DE_COMMON.dashboard.removeWidgetAria.replace('{{name}}', 'Second Widget') })
      .click();

    await expect(page.getByText('Second Widget')).toHaveCount(0);
    await expect(page.getByText(DE_COMMON.dashboard.widgetRemoved)).toBeVisible();
    // Wait for the enter animation so the screenshot shows the complete toast.
    await expect(page.getByRole('button', { name: DE_COMMON.dashboard.undoRemoveWidget })).toBeInViewport({ ratio: 1 });
    await testInfo.attach('dashboard-widget-removed-undo-toast-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.getByRole('button', { name: DE_COMMON.dashboard.undoRemoveWidget }).click();

    const titles = page.locator('.dashboard-widgets-grid h2');
    await expect(page.getByText('Second Widget')).toBeVisible();
    await expect(titles).toHaveText(['First Widget', 'Second Widget', 'Third Widget']);
    await testInfo.attach('dashboard-widget-restored-after-undo-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(errors).toEqual([]);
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
 * Serves the widgets from the server list the app reads in E2E skip-auth mode (AUT-1256): the widgets of a user live
 * on the server per tenant, not in the browser. Mirrors the API: create takes a client id, import keeps createdAt
 * (undo restores the old slot), and the list is ordered by createdAt asc, id asc (new widgets come last).
 */
async function seedWidgetsForApp(page: import('@playwright/test').Page, widgets: MockWidget[]) {
  let stored = [...widgets];
  let importCount = 0;
  const sorted = () =>
    [...stored].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  await page.route(/.*\/api\/dashboard-widgets(\/[^/?]+)?(\?.*)?$/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'DELETE') {
      const id = decodeURIComponent(path.split('/').pop() ?? '');
      stored = stored.filter((widget) => widget.id !== id);
      await route.fulfill({ status: 204 });
      return;
    }
    if (request.method() === 'PATCH') {
      const id = decodeURIComponent(path.split('/').pop() ?? '');
      stored = stored.map((widget) => (widget.id === id ? { ...widget, ...(request.postDataJSON() as Partial<MockWidget>) } : widget));
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stored.find((widget) => widget.id === id)) });
      return;
    }
    if (request.method() === 'POST' && path.endsWith('/swap')) {
      const { firstId, secondId } = request.postDataJSON() as { firstId: string; secondId: string };
      const first = stored.find((widget) => widget.id === firstId);
      const second = stored.find((widget) => widget.id === secondId);
      if (first && second) {
        const [firstTime, secondTime] = [first.createdAt, second.createdAt];
        stored = stored.map((widget) =>
          widget.id === firstId ? { ...widget, createdAt: secondTime } : widget.id === secondId ? { ...widget, createdAt: firstTime } : widget,
        );
      }
      await route.fulfill({ status: 204 });
      return;
    }
    if (request.method() === 'POST' && path.endsWith('/import')) {
      const body = request.postDataJSON() as { widgets: Array<Omit<MockWidget, 'id'> & { id?: string }> };
      const imported = body.widgets.map((widget) => ({ ...widget, id: widget.id ?? `imported-${importCount++}` } as MockWidget));
      stored = [...stored, ...imported];
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ imported: imported.length, skipped: 0 }) });
      return;
    }
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as MockWidget;
      const created = { ...body, createdAt: body.createdAt ?? new Date().toISOString() } as MockWidget;
      stored = [...stored, created];
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: sorted() }),
    });
  });
  return () => sorted();
}

test.describe('Dashboard widget edit and order (AUT-1258)', () => {
  type Page = import('@playwright/test').Page;
  const watchErrors = (page: Page) => {
    const errors = { console: [] as string[], page: [] as string[], responses: [] as string[] };
    page.on('console', (message) => {
      // Resource-load errors of unmocked, unrelated endpoints are covered by the response check below.
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.console.push(message.text());
    });
    page.on('pageerror', (error) => errors.page.push(error.message));
    page.on('response', (res) => {
      if (/\/api\/(inventory|sales-orders|customers)/.test(res.url()) && res.status() >= 400) {
        errors.responses.push(`${res.request().method()} ${res.url()} ${res.status()}`);
      }
    });
    return errors;
  };
  const expectNoErrors = (errors: ReturnType<typeof watchErrors>) => {
    expect(errors.console, 'console errors').toEqual([]);
    expect(errors.page, 'page errors').toEqual([]);
    expect(errors.responses, 'failed API responses').toEqual([]);
  };
  const emptyInventory = (page: import('@playwright/test').Page) =>
    page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([])),
      });
    });

  // The onboarding card probes the step lists with pageSize=1 on every dashboard visit; answer those so unrelated
  // 502s stay out of the error watch. Wider list reads fall through to the test's own mocks.
  test.beforeEach(async ({ page }) => {
    for (const path of ['/api/customers', '/api/vehicles', '/api/inventory', '/api/workshop/orders']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), async (route) => {
        if (new URL(route.request().url()).searchParams.get('pageSize') !== '1') {
          await route.fallback();
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockListResponse([])),
        });
      });
    }
  });


  test('WHEN a widget is renamed and moved up THEN name and order survive a reload', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await seedWidgetsForApp(page, [
      createListWidget({ id: 'w-a', name: 'Erstes Widget', createdAt: '2026-01-01T00:00:00Z' }),
      createListWidget({ id: 'w-b', name: 'Zweites Widget', createdAt: '2026-01-02T00:00:00Z' }),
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
    const grid = page.locator('.dashboard-widgets-grid');
    await grid.scrollIntoViewIfNeeded();
    expectNoErrors(errors);
    await testInfo.attach('aut-1258-widget-renamed-moved-de-1280', {
      body: await grid.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN two widgets look identical and one is moved up THEN both stay and keep their ids (AUT-1256)', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    const getStored = await seedWidgetsForApp(page, [
      createListWidget({ id: 'w-status', name: 'Aufträge Donut', displayType: 'donut', groupByField: 'status', createdAt: '2026-01-01T00:00:00Z' }),
      createListWidget({ id: 'w-brand', name: 'Aufträge Donut', displayType: 'donut', groupByField: 'brand', createdAt: '2026-01-02T00:00:00Z' }),
    ]);
    await emptyInventory(page);
    await page.goto('/dashboard');

    await page.getByRole('button', { name: 'Menü für Widget Aufträge Donut' }).nth(1).click();
    await page.getByRole('menuitem', { name: 'Nach oben' }).click();

    await expect.poll(() => getStored().map((widget) => widget.id)).toEqual(['w-brand', 'w-status']);
    await page.reload();
    await expect(page.locator('.dashboard-widgets-grid button[title]')).toHaveText(['Aufträge Donut', 'Aufträge Donut']);
    expectNoErrors(errors);
    const grid = page.locator('.dashboard-widgets-grid');
    await grid.scrollIntoViewIfNeeded();
    await testInfo.attach('aut-1256-identical-widgets-moved-de-1280', {
      body: await grid.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN display type, grouping and sum column are edited THEN the card shows the new display', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    const getStored = await seedWidgetsForApp(page, [
      createListWidget({ id: 'w-sum', name: 'Umsatz', sourceKey: 'sales-orders', sourceLabel: 'Kundenaufträge', href: '/sales-orders', createdAt: '2026-01-01T00:00:00Z' }),
      createListWidget({ id: 'w-donut', name: 'Teile nach Marke', createdAt: '2026-01-02T00:00:00Z' }),
    ]);
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([
            createMockSalesOrder({ id: 'so-1', order_number: 'SO-2026-0001', total_amount: '1250.00' }),
            createMockSalesOrder({ id: 'so-2', order_number: 'SO-2026-0002', total_amount: '750.00' }),
          ]),
        ),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([
            createMockInventoryItem({ id: '1', sku: 'BRK-001', name: 'Brake Pad Set', brand: 'Bosch' }),
            createMockInventoryItem({ id: '2', sku: 'OIL-005', name: 'Engine Oil', brand: 'Castrol' }),
          ]),
        ),
      });
    });
    await page.goto('/dashboard');

    // Liste -> Kennzahl (Summe of Gesamtbetrag)
    await page.getByRole('button', { name: 'Menü für Widget Umsatz' }).click();
    await page.getByRole('menuitem', { name: 'Bearbeiten' }).click();
    let dialog = page.getByRole('dialog', { name: 'Widget bearbeiten' });
    await dialog.getByRole('combobox', { name: 'Anzeigeart' }).click();
    await page.getByRole('option', { name: 'Kennzahl' }).click();
    await dialog.getByRole('combobox', { name: 'Berechnen' }).click();
    await page.getByRole('option', { name: 'Summe (Zahlen / Währung)' }).click();
    await dialog.getByRole('combobox', { name: 'Summenspalte' }).click();
    await page.getByRole('option', { name: 'Gesamtbetrag' }).click();
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    await expect(dialog).toBeHidden();

    // Liste -> Donut (grouped by Marke)
    await page.getByRole('button', { name: 'Menü für Widget Teile nach Marke' }).click();
    await page.getByRole('menuitem', { name: 'Bearbeiten' }).click();
    dialog = page.getByRole('dialog', { name: 'Widget bearbeiten' });
    await dialog.getByRole('combobox', { name: 'Anzeigeart' }).click();
    await page.getByRole('option', { name: 'Donut-Diagramm' }).click();
    await dialog.getByRole('combobox', { name: 'Gruppieren nach' }).click();
    await page.getByRole('option', { name: 'Marke' }).click();
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    await expect(dialog).toBeHidden();

    // The edit keeps the widget's id, name and position on the server.
    expect(getStored()).toMatchObject([
      { name: 'Umsatz', displayType: 'metric', metricCalculation: 'sum', metricField: 'total_amount' },
      { name: 'Teile nach Marke', displayType: 'donut', groupByField: 'brand' },
    ]);
    const grid = page.locator('.dashboard-widgets-grid');
    await expect(grid.getByText(DE_COMMON.dashboard.summedValue)).toBeVisible();
    await expect(grid.locator('.recharts-wrapper')).toBeVisible();
    expectNoErrors(errors);
    await grid.scrollIntoViewIfNeeded();
    await testInfo.attach('aut-1258-widget-display-edited-de-1280', {
      body: await grid.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN a widget is added from a list THEN it appears last on the dashboard', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await seedWidgetsForApp(page, [createListWidget({ id: 'w-a', name: 'Erstes Widget' })]);
    await emptyInventory(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([])),
      });
    });
    await page.goto('/customers');
    await page.getByRole('button', { name: 'Zum Dashboard hinzufügen' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Widget-Name').fill('Neues Widget');
    await dialog.getByRole('button', { name: 'Zum Dashboard hinzufügen' }).click();
    await expect(dialog).toBeHidden();

    await page.goto('/dashboard');
    await expect(page.locator('.dashboard-widgets-grid button[title]')).toHaveText(['Erstes Widget', 'Neues Widget']);
    const grid = page.locator('.dashboard-widgets-grid');
    await grid.scrollIntoViewIfNeeded();
    expectNoErrors(errors);
    await testInfo.attach('aut-1258-widget-added-last-de-1280', {
      body: await grid.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the widget menu is opened at 375px THEN trigger and items are at least 44px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await seedWidgetsForApp(page, [createListWidget({ id: 'w-a', name: 'Erstes Widget' })]);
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
    await seedWidgetsForApp(page, [createListWidget({ id: 'w-a', name: 'First widget' })]);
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
