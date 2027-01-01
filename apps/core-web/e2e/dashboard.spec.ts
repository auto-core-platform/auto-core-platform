import { expectNoCriticalA11yViolations } from "./utils/a11y";
import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_COMMON } from './helpers/de-common';
import { expectPaletteActions } from './utils/palette';
import { DE_SHELL } from './helpers/de-shell';
import { createMockInventoryItem, createMockSalesOrder, createMockListResponse, createMockVehicleListItem } from './utils/mock-factories';
import { mockSetupStatus, routeSetupStatus, SETUP_STEP_IDS } from './utils/tenant-setup-mock';
import { openListMenu } from './utils/list-menu'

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

// The setup checklist is not under test here: nothing left to do, so it stays away.
test.beforeEach(async ({ page }) => {
  await routeSetupStatus(page, mockSetupStatus(SETUP_STEP_IDS));
});

test.describe('Blueprint: Dashboard Page', () => {

  test('WHEN a list widget row is clicked THEN the record detail opens (AUT-1255)', async ({ page }, testInfo) => {
    await seedWidgetsForApp(page, [createListWidget()]);
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([createMockInventoryItem({ id: '00000000-0000-4000-8000-000000000001', sku: 'BRK-001', name: 'Brake Pad Set', brand: 'Bosch', status: 'ACTIVE' })]),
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
    await expect(link).toHaveAttribute('href', '/inventory/00000000-0000-4000-8000-000000000001/ledger');
    const box = await link.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await link.scrollIntoViewIfNeeded();
    await testInfo.attach('aut-1255-dashboard-list-row-link-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    await page.waitForLoadState('networkidle');
    expect(problems).toEqual([]);

    await link.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/inventory\/00000000-0000-4000-8000-000000000001\/ledger/);
  });

  // AUT-2724: "remove widget" is a registry action with one child per widget on screen, also offered in Strg+K.
  for (const width of [375, 1280]) {
    test(`WHEN the dashboard shows widgets at ${width}px THEN "Dashboard-Widget entfernen" is in Strg+K`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const first = createListWidget({ id: 'w-first', name: 'First Widget', createdAt: '2026-01-01T00:00:00Z' });
      const second = createListWidget({ id: 'w-second', name: 'Second Widget', createdAt: '2026-01-02T00:00:00Z' });
      await seedWidgetsForApp(page, [first, second]);
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) });
      });
      await page.goto('/dashboard');
      await expect(
        page.getByRole('button', { name: DE_COMMON.dashboard.removeWidgetAria.replace('{{name}}', 'Second Widget') }),
      ).toBeVisible();
      await expectPaletteActions(page, [
        new RegExp(DE_COMMON.dashboard.removeWidgetAction),
      ], async () => {
      await testInfo.attach(`registry-parity-dashboard-palette-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    });
    });
  }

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

  test('renders multiple widgets in the grid', { tag: ['@smoke'] }, async ({ page }) => {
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

    await test.step('both widgets render in the grid', async () => {
      await expect(page.getByText('Active Inventory')).toBeVisible();
      await expect(page.getByText('Total Sales Value')).toBeVisible();

      // Grid should have the correct layout class
      await expectNoCriticalA11yViolations(page);
      const grid = page.locator('.dashboard-widgets-grid');
      await expect(grid).toBeVisible();
    });

    await test.step('metric widget shows the summed value label', async () => {
      await expect(page.getByText('Total Sales Value')).toBeVisible();
      await expect(page.getByText(DE_COMMON.dashboard.summedValue)).toBeVisible();
    });
  });
});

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
      if (/\/api\/(inventory|sales-orders|customers|vehicles(?=\?|$))/.test(res.url()) && res.status() >= 400) {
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
  // The customer list reads its hidden (legacy-restricted) count from the capped-count endpoint (AUT-2474).
  const emptyCustomerCount = (page: import('@playwright/test').Page) =>
    page.route(AutoCorePage.apiRouteMatcher('/api/customers/capped-count'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: 0, isCapped: false }) }),
    );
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
    await expect(grid.getByTestId('widget-donut-chart')).toBeVisible();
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
    await emptyCustomerCount(page);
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

  test('AUT-1264: WHEN the list has a search THEN the dialog suggests a name with it, warns about a duplicate and marks an empty name at the field', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await seedWidgetsForApp(page, []);
    await emptyInventory(page);
    await emptyCustomerCount(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) });
    });
    await page.goto('/customers?search=Wien');
    const trigger = page.getByRole('button', { name: 'Zum Dashboard hinzufügen' });
    const dialog = page.getByRole('dialog');
    const nameInput = dialog.getByLabel('Widget-Name');

    await trigger.click();
    await expect(nameInput).toHaveValue('Kunden · Suche „Wien“');
    await expect(dialog.getByText('Dieses Widget ist schon auf dem Dashboard')).toHaveCount(0);
    await testInfo.attach('aut-1264-dialog-name-with-search-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await dialog.getByRole('button', { name: 'Zum Dashboard hinzufügen' }).click();
    await expect(dialog).toBeHidden();

    await trigger.click();
    await expect(dialog.getByText('Dieses Widget ist schon auf dem Dashboard')).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Zum Dashboard' })).toHaveAttribute('href', '/dashboard');
    await testInfo.attach('aut-1264-dialog-duplicate-hint-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await nameInput.fill('   ');
    await dialog.getByRole('button', { name: 'Zum Dashboard hinzufügen' }).click();
    await expect(nameInput).toHaveAttribute('aria-invalid', 'true');
    await expect(dialog.getByRole('alert')).toHaveText('Bitte geben Sie einen Widget-Namen ein.');
    await expect(dialog).toBeVisible();
    await testInfo.attach('aut-1264-dialog-empty-name-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expectNoErrors(errors);
  });

  test('AUT-1264: WHEN the empty-name error shows at 375px THEN the field and buttons are at least 44px', async ({ page }, testInfo) => {
    await seedWidgetsForApp(page, []);
    await emptyInventory(page);
    await emptyCustomerCount(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) });
    });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/customers?search=Wien');
    await page.getByRole('button', { name: 'Zum Dashboard hinzufügen' }).click();
    const dialog = page.getByRole('dialog');
    const nameInput = dialog.getByLabel('Widget-Name');
    await nameInput.fill('');
    await dialog.getByRole('button', { name: 'Zum Dashboard hinzufügen' }).click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await testInfo.attach('aut-1264-dialog-empty-name-error-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    // Add the widget once, reopen: the duplicate hint and its link must be tappable.
    await nameInput.fill('Kunden Wien');
    await dialog.getByRole('button', { name: 'Zum Dashboard hinzufügen' }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: 'Zum Dashboard hinzufügen' }).click();
    const link = dialog.getByRole('link', { name: 'Zum Dashboard' });
    await expect(link).toBeVisible();
    for (const box of [await nameInput.boundingBox(), await dialog.getByRole('button', { name: 'Abbrechen' }).boundingBox(), await link.boundingBox()]) {
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await testInfo.attach('aut-1264-dialog-duplicate-hint-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-1264: WHEN the orders list has filter_status=INTAKE THEN the suggested name shows the label "Annahme", not the code', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await seedWidgetsForApp(page, []);
    await emptyInventory(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) });
    });
    await page.goto('/workshop/orders?filter_status=INTAKE');
    await openListMenu(page);
    await page.getByRole('button', { name: 'Zum Dashboard hinzufügen' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Widget-Name')).toHaveValue('Werkstattaufträge · Annahme');
    await expect(dialog.getByLabel('Widget-Name')).not.toHaveValue(/INTAKE/);
    await testInfo.attach('aut-1264-dialog-name-with-filter-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expectNoErrors(errors);
  });

  test('AUT-2845: WHEN the vehicle list has the search "VW Golf" THEN metric, list and donut widgets show the list number 3', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    // "Volkswagen" / "Golf" never contain the whole text "vw golf": only the server search matches these rows.
    const golfs = [1, 2, 3].map((index) =>
      createMockVehicleListItem({ id: `veh-golf-${index}`, make: 'Volkswagen', model: 'Golf', plate: `W-GOLF-${index}` }),
    );
    await seedWidgetsForApp(page, [
      createListWidget({ id: 'w-metric', name: 'Golf Anzahl', sourceKey: 'vehicles', sourceLabel: 'Fahrzeuge', href: '/vehicles?search=VW%20Golf', displayType: 'metric', metricCalculation: 'count', createdAt: '2026-01-01T00:00:00Z' }),
      createListWidget({ id: 'w-donut', name: 'Golf nach Marke', sourceKey: 'vehicles', sourceLabel: 'Fahrzeuge', href: '/vehicles?search=VW%20Golf', displayType: 'donut', groupByField: 'make', createdAt: '2026-01-02T00:00:00Z' }),
    ]);
    const searches: string[] = [];
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('pageSize') === '1') {
        await route.fallback();
        return;
      }
      searches.push(url.searchParams.get('search') ?? '');
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: golfs, meta: { total: 3, page: 1, pageSize: 25, totalPages: 1 } }) });
    });

    await page.goto('/vehicles?search=VW%20Golf');
    await page.getByRole('button', { name: 'Zum Dashboard hinzufügen' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Widget-Name').fill('Golf Liste');
    await dialog.getByRole('button', { name: 'Zum Dashboard hinzufügen' }).click();
    await expect(dialog).toBeHidden();

    await page.goto('/dashboard');
    const metric = page.locator('div.rounded-xl', { hasText: 'Golf Anzahl' }).first();
    await expect(metric.getByText('3', { exact: true })).toBeVisible();
    const list = page.locator('div.rounded-xl', { hasText: 'Golf Liste' }).first();
    for (const plate of ['W-GOLF-1', 'W-GOLF-2', 'W-GOLF-3']) {
      await expect(list.getByText(plate)).toBeVisible();
    }
    await expect(page.getByText('Keine Daten für dieses Widget.')).toHaveCount(0);
    expect(searches.length).toBeGreaterThan(0);
    expect(new Set(searches)).toEqual(new Set(['VW Golf']));
    await testInfo.attach('aut-2845-widget-search-vw-golf-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    expectNoErrors(errors);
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
