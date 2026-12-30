import { test, expect, type Page, type Route } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_COMMON } from './helpers/de-common';
import { DE_WORKSHOP } from './helpers/de-workshop';
import { deErrorCode } from './helpers/de-errors';
import { DE_SETTINGS } from './helpers/de-settings';
import { mockSettingsBootstrap } from './helpers/settings-bootstrap';
import { collectFlowErrors, trackFlowErrors } from './helpers/flow-errors';
import { scanWithKeyboard } from './utils/keyboard-scanner';

const PICK = DE_WORKSHOP.pick;
import {
  createMockListResponse,
  createMockStorageLocation,
  createMockWorkshopOrder,
} from './utils/mock-factories';
import { createMockPickListResponse } from './utils/pick-list-rows'

/** Failing /api/workshop/ responses and page or console errors of the flow (other bootstrap calls are unmocked). */
function collectWorkshopFlowErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.url().includes('/api/workshop/') && response.status() >= 400) {
      errors.push(`http ${response.status()}: ${response.url()}`);
    }
  });
  return errors;
}

const LIVE_PICK_SKU = '06J-115-403-Q';
const RUN_SEEDED_SMOKE_TESTS = process.env.E2E_LIVE_BACKEND === 'true';

async function seedWorkshopOrderForPick(page: Page) {
  const searchResponse = await page.request.get('/api/workshop/search?q=max');
  expect(searchResponse.ok(), 'Expected workshop search API to succeed').toBeTruthy();

  const searchPayload = await searchResponse.json();
  const vehicles = Array.isArray(searchPayload?.data?.vehicles)
    ? (searchPayload.data.vehicles as Array<{ customer?: { id?: string } | null; id: string }>)
    : [];
  const vehicle = vehicles.find((entry) => entry.customer?.id);
  expect(vehicle, 'Expected at least one seeded vehicle with a linked customer').toBeTruthy();

  const createOrderResponse = await page.request.post('/api/workshop/orders', {
    data: {
      customerId: vehicle.customer.id,
      vehicleId: vehicle.id,
      odometer: 123456,
      fuelLevel: 50,
      reportedIssue: 'E2E parts pick queue smoke',
    },
  });
  expect(createOrderResponse.ok(), 'Expected workshop order creation to succeed').toBeTruthy();
  const createdOrder = await createOrderResponse.json();

  const createTaskResponse = await page.request.post(
    `/api/workshop/orders/${createdOrder.id}/tasks`,
    {
      data: { title: 'E2E pickable task' },
    },
  );
  expect(createTaskResponse.ok(), 'Expected workshop task creation to succeed').toBeTruthy();
  const createdTask = await createTaskResponse.json();

  const replaceLineItemsResponse = await page.request.patch(
    `/api/workshop/orders/${createdOrder.id}/tasks/${createdTask.id}/line-items`,
    {
      data: {
        items: [
          {
            type: 'PART',
            itemNo: LIVE_PICK_SKU,
            description: 'E2E smoke pick part',
            qty: 1,
            unitPrice: 19.9,
          },
        ],
      },
    },
  );
  expect(
    replaceLineItemsResponse.ok(),
    'Expected workshop task line item replacement to succeed',
  ).toBeTruthy();

  const orderWithPartLines = await replaceLineItemsResponse.json();

  return {
    orderId: orderWithPartLines.id as string,
    orderNumber: (orderWithPartLines.order_number ?? createdOrder.order_number) as string,
  };
}

const pickPart = (id: string, itemNo: string, status: string) => ({
  id,
  type: 'PART',
  catalogItemId: `catalog-${id}`,
  itemNo,
  description: itemNo,
  qty: 2,
  unitPrice: 10,
  partExecutionStatus: status,
});

const pickTask = (lineItems: unknown[]) => [
  { id: 'task-1', title: 'Service', done: false, status: 'NOT_STARTED', mechanicNotes: '', lineItems },
];

/** AUT-2051: the API already filters to open pick quantity; the queue reads one page from `/pick-list`. */
async function mockQueueOrders(page: Page, orders: unknown[]) {
  await page.route(/.*\/api\/workshop\/pick-shortages(\?.*)?$/, (route) => route.fulfill({ json: { shortageOrderIds: [] } }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/part-requests'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) });
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/pick-list'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockPickListResponse(orders)),
    });
  });
}

/** The pick-list API drops the fully staged order; only the order with an open line is returned. */
async function mockMixedQueue(page: Page) {
  await mockQueueOrders(page, [
    createMockWorkshopOrder({
      id: 'ws-open',
      order_number: 'WO-2026-0004',
      status: 'IN_PROGRESS',
      tasks: pickTask([
        pickPart('l-staged', 'STAGED-1', 'STAGED'),
        pickPart('l-open', 'OPEN-1', 'PENDING_PICK'),
      ]),
    }),
  ]);
}

/**
 * After a tote is chosen the drawer moves the focus to the scan field. `fill()` types into the focused element, so a
 * fill that starts earlier can land there instead of in the quantity field.
 */
async function expectScanFieldFocused(page: Page): Promise<void> {
  await expect(page.getByTestId('pick-scan-input')).toBeFocused();
}

async function mockPickQueueBaseRoutes(
  page: Page,
  orderId = 'ws-123',
  pickedQty?: number,
  lineOverrides: Record<string, unknown> = {},
) {
  const mockedOrder = createMockWorkshopOrder({
    id: orderId,
    order_number: 'WO-2026-0099',
    status: 'INTAKE',
    tasks: [
      {
        id: 'task-1',
        title: 'Oil Service',
        done: false,
        status: 'NOT_STARTED',
        mechanicNotes: '',
        lineItems: [
          {
            id: 'line-1',
            type: 'PART',
            catalogItemId: 'catalog-oil-filter',
            itemNo: '06J-115-403-Q',
            description: 'Oil Filter',
            qty: 2,
            unitPrice: 19.9,
            ...(pickedQty === undefined ? {} : { pickedQty }),
            ...lineOverrides,
          },
        ],
      },
    ],
  });

  const mockedLocations = [
    createMockStorageLocation({
      id: 'loc-tote-001',
      code: 'TOTE-001',
      name: 'Staging Tote 001',
      type: 'staging_tote',
    }),
    createMockStorageLocation({
      id: 'loc-bin-001',
      code: 'BIN-001',
      name: 'Primary Bin 001',
      type: 'bin',
    }),
  ];

  await page.route(/.*\/api\/workshop\/pick-shortages(\?.*)?$/, (route) => route.fulfill({ json: { shortageOrderIds: [] } }));

  await page.route(new RegExp(`.*/api/workshop/orders/${orderId}/pick-availability(\\?.*)?$`), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        lines: [
          {
            workshopTaskLineItemId: 'line-1',
            remaining: '2',
            shortage: '0',
            reserved: '2',
            available: '4',
            location: { id: 'loc-bin-001', code: 'BIN-001', name: 'Fach 01', parentName: 'Regal A' },
          },
        ],
      }),
    });
  });

  // AUT-4097: only codes no line matches are looked up.
  await page.route(new RegExp(`.*/api/workshop/orders/${orderId}/pick-scan-code\\?.*`), (route) =>
    route.fulfill({
      json: { part: route.request().url().includes('OF-1007-MAH') ? { name: 'Oil Filter', brand: 'Mahle' } : null },
    }),
  );

  await page.route(new RegExp(`.*/api/workshop/orders/${orderId}/staging-totes(\\?.*)?$`), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        totes: [{ id: 'loc-tote-001', code: 'TOTE-001', name: 'Staging Tote 001', occupiedByOrderNumber: null }],
        suggestedLocationId: null,
      }),
    });
  });

  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/part-requests'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    });
  });

  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([mockedOrder])),
    });
  });
  await mockQueueOrders(page, [mockedOrder]);

  await page.route(new RegExp(`.*/api/workshop/orders/${orderId}(\\?.*)?$`), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(mockedOrder),
    });
  });

  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(mockedLocations),
    });
  });

  return { mockedOrder, mockedLocations };
}

test.describe('Parts pick queue — Smoke Tests (seed-based)', () => {
  test.skip(
    !RUN_SEEDED_SMOKE_TESTS,
    'Seed-based smoke tests require E2E_LIVE_BACKEND=true and a seeded backend.',
  );

  test('should open pick drawer from a seeded parts pick queue row', async ({ page }) => {
    const seededOrder = await seedWorkshopOrderForPick(page);
    const corePage = new AutoCorePage(page, 'Order');

    await corePage.navigate('/workshop/pick-list');

    await expect(
      page.getByRole('heading', { name: PICK.queue.title, exact: true }),
    ).toBeVisible();

    const searchInput = page.getByPlaceholder(PICK.queue.searchPlaceholder);
    await searchInput.fill(seededOrder.orderNumber);

    await corePage.openRowDetails(seededOrder.orderNumber);

    await expect(page.getByRole('heading', { name: PICK.drawer.title, exact: true })).toBeVisible();
    await expect(
      page
        .locator('[data-pick-drawer-header="true"]')
        .getByRole('button', { name: PICK.drawer.confirm, exact: true }),
    ).toBeVisible();
  });
});

test.describe('Parts pick queue — Entry From Workshop Orders (mocked)', () => {
  test('should reach the parts pick queue from the orders header link with the keyboard', async ({
    page,
  }) => {
    await mockPickQueueBaseRoutes(page);

    await page.goto('/workshop/orders');
    await page.waitForLoadState('networkidle');
    const pickQueueLink = page.locator('#main-content').getByRole('link', { name: PICK.queue.title, exact: true });
    await pickQueueLink.focus();
    await expect(page.getByRole('tooltip')).toHaveText(DE_WORKSHOP.orders.list.partsPickHint);

    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/\/workshop\/pick-list$/);
    await expect(page.getByRole('heading', { name: PICK.queue.title, exact: true })).toBeVisible();
    await expect(page.getByPlaceholder(PICK.queue.searchPlaceholder)).toBeVisible();
  });
});

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
]) {
  test.describe(`Parts pick queue without description at ${viewport.width}px (AUT-2629, mocked)`, () => {
    test.use({ viewport });

    test('WHEN the pick list opens THEN no description sits under the title; title, search and header links stay', async ({
      page,
    }, testInfo) => {
      await mockPickQueueBaseRoutes(page);
      await page.goto('/workshop/pick-list');

      await expect(page.getByRole('heading', { name: PICK.queue.title, exact: true })).toBeVisible();
      await expect(page.getByText('Auftragszeile wählen, um die Kommissionierung zu öffnen')).toHaveCount(0);
      await expect(page.getByPlaceholder(PICK.queue.searchPlaceholder)).toBeVisible();
      await expect(page.getByRole('main').getByRole('link', { name: PICK.queue.orderShortages })).toBeVisible();
      await expect(page.getByRole('link', { name: PICK.queue.manageContainers })).toBeVisible();
      await testInfo.attach(`aut-2629-pick-list-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}

test.describe('Parts pick queue — read-only role (AUT-2055, mocked)', () => {
  async function openAs(page: Page, permissions: string[]) {
    await mockPickQueueBaseRoutes(page)
    await page.addInitScript((p) => {
      window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p))
    }, permissions)
    const errors = collectWorkshopFlowErrors(page)
    await page.goto('/workshop/pick-list')
    await expect(page.getByText('WO-2026-0099', { exact: true }).first()).toBeVisible()
    return errors
  }

  test('ACCOUNTING sees the queue, rows do nothing and no pick drawer opens', async ({ page }, testInfo) => {
    const errors = await openAs(page, ['workshop.order.read'])
    const row = page.locator('[data-table-row="true"]').first()
    await row.click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(row).not.toHaveAttribute('tabindex', '0')
    expect(errors).toEqual([])
    await testInfo.attach('pick-queue-read-only-no-drawer-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('a role with workshop.task.update still opens the pick drawer', async ({ page }, testInfo) => {
    await openAs(page, ['workshop.order.read', 'workshop.task.update'])
    await page.locator('[data-table-row="true"]').first().click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await testInfo.attach('pick-queue-writer-drawer-open-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Parts pick queue — Menu and Cmd+K (AUT-2053, mocked)', () => {
  test('marks its own menu entry active and is found by Kommission and Teile bereitstellen', async ({
    page,
  }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    await mockPickQueueBaseRoutes(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
    );

    await page.goto('/workshop/pick-list');
    await expect(page.getByRole('heading', { name: PICK.queue.title, exact: true })).toBeVisible();

    const sidebar = page.locator('[data-sidebar="sidebar"]');
    const pickEntry = sidebar.getByRole('link', { name: 'Teile-Kommissionierung', exact: true });
    const ordersEntry = sidebar.getByRole('link', { name: 'Werkstattaufträge', exact: true });
    await expect(pickEntry).toHaveAttribute('aria-current', 'page');
    await expect(ordersEntry).not.toHaveAttribute('aria-current', 'page');
    await pickEntry.scrollIntoViewIfNeeded();
    await expect(pickEntry).toBeInViewport();
    await testInfo.attach('pick-menu-entry-active-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    for (const query of ['Kommission', 'Teile bereitstellen']) {
      await page.goto('/workshop/orders');
      await expect(
        page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' }),
      ).toBeVisible();
      await page.keyboard.press('ControlOrMeta+k');
      const input = page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…');
      await expect(input).toBeVisible();
      await input.fill(query);
      const option = page.getByRole('option', { name: /Teile-Kommissionierung/ });
      await expect(option).toBeVisible();
      if (query === 'Kommission') {
        await testInfo.attach('pick-palette-kommission-de-1280', {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      }
      await option.click();
      await expect(page).toHaveURL(/\/workshop\/pick-list$/);
      if (query === 'Teile bereitstellen') {
        await expect(page.getByRole('heading', { name: PICK.queue.title, exact: true })).toBeVisible();
        await testInfo.attach('pick-palette-teile-bereitstellen-opened-de-1280', {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      }
    }

    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
  });
});

test.describe('Parts pick queue — Blueprint Validation (mocked)', () => {
  test('renders pick queue rows as cards at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockPickQueueBaseRoutes(page)
    await page.goto('/workshop/pick-list')

    await expect(page.locator('[data-table-list="true"]')).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)

    const row = page.locator('[data-table-row="true"]').first()
    await expect(row.getByText('John Doe', { exact: true })).toBeVisible()
    await expect(row.getByText('2020 Skoda Octavia', { exact: true })).toBeVisible()
    await expect(row.getByText('0/1 bereitgelegt', { exact: true })).toBeVisible()
    await expect(row.getByText('Annahme', { exact: true })).toHaveCount(0)
    await expect(row.getByText('WO-2026-0099', { exact: true })).toBeVisible()
    await testInfo.attach('pick-queue-cards-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN an urgent order is queued THEN it is marked in list and drawer and the priority filter narrows to it at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const flowErrors = collectWorkshopFlowErrors(page)
    const { mockedOrder } = await mockPickQueueBaseRoutes(page)
    const urgent = { ...mockedOrder, priority: 'URGENT' }
    const normal = { ...mockedOrder, id: 'ws-normal', order_number: 'WO-2026-0100', priority: null }
    await page.route(new RegExp(`.*/api/workshop/orders/${mockedOrder.id}(\\?.*)?$`), (route) => route.fulfill({ json: urgent }))
    // Server order and facet: urgent first, `priority` narrows.
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/pick-list'), (route) => {
      const onlyUrgent = new URL(route.request().url()).searchParams.get('priority') === 'URGENT'
      return route.fulfill({ json: createMockPickListResponse(onlyUrgent ? [urgent] : [urgent, normal]) })
    })
    await page.goto('/workshop/pick-list')

    const rows = page.locator('[data-table-row="true"]')
    await expect(rows).toHaveCount(2)
    await expect(rows.first().getByText(DE_WORKSHOP.orderPriorityBadge.URGENT, { exact: true })).toBeVisible()
    await expect(rows.nth(1).getByText(DE_WORKSHOP.orderPriorityBadge.URGENT, { exact: true })).toHaveCount(0)

    await page.getByRole('button', { name: PICK.queue.columns.priority }).first().click()
    await page.getByRole('option', { name: DE_WORKSHOP.taskList.priority.URGENT }).click()
    await expect(rows).toHaveCount(1)
    await page.keyboard.press('Escape')

    await rows.first().getByText('WO-2026-0099', { exact: true }).click()
    const drawer = page.getByRole('dialog')
    await expect(drawer.getByText(DE_WORKSHOP.orderPriorityBadge.URGENT, { exact: true })).toBeVisible()
    await testInfo.attach('pick-queue-urgent-drawer-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(flowErrors).toEqual([])
  })

  for (const viewport of [{ name: '375', width: 375, height: 812 }, { name: 'desktop', width: 1280, height: 800 }]) {
    // AUT-2056: parts-staff header actions replace "Werkstattaufträge" and "Annahme".
    test(`shows parts-staff header actions without intake at ${viewport.name}`, async ({ page }, testInfo) => {
      const flowErrors = collectFlowErrors(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mockPickQueueBaseRoutes(page);
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }));
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }));
      await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }));
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/part-requests'), (route) =>
        route.fulfill({
          json: {
            data: [
              {
                lineItemId: 'li-req-1',
                orderId: 'ws-123',
                orderNumber: 'WO-2026-0099',
                itemNo: 'X-1',
                description: 'Bremsbelag',
                qty: 1,
                mechanicName: 'Max',
                requestedAt: '2026-12-10T08:00:00.000Z',
              },
            ],
          },
        }),
      );
      await page.goto('/workshop/pick-list');

      const requests = page.getByRole('link', { name: 'Anforderungen (1)' });
      const shortages = page.getByRole('main').getByRole('link', { name: PICK.queue.orderShortages });
      const containers = page.getByRole('link', { name: PICK.queue.manageContainers });
      await expect(requests).toBeVisible();
      await expect(shortages).toBeVisible();
      await expect(containers).toBeVisible();
      await expect(page.getByRole('main').getByRole('link', { name: 'Annahme' })).toHaveCount(0);
      await expect(page.getByRole('main').getByRole('link', { name: 'Werkstattaufträge' })).toHaveCount(0);

      const boxes = await Promise.all([requests, shortages, containers].map((button) => button.boundingBox()));
      const tops = boxes.map((box) => Math.round(box?.y ?? -1));
      expect(new Set(tops).size, 'header actions share one row').toBe(1);
      for (const box of boxes) {
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(viewport.width === 375 ? 44 : 32);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
      }
      expect(flowErrors, 'no console, page or /api/ response errors').toEqual([]);
      await testInfo.attach(`pick-header-actions-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('lists the order with an open line in the queue at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockMixedQueue(page);

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');

    const rows = page.locator('[data-table-row="true"]');
    await expect(rows).toHaveCount(1);
    await expect(rows.first().getByText('WO-2026-0004', { exact: true })).toBeVisible();
    await testInfo.attach('pick-queue-only-open-orders-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('counts only open lines in the queue row at desktop width', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockMixedQueue(page);

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');

    // WO-2026-0004 has one STAGED line (qty 2) and one PENDING_PICK line (qty 2): only the open one counts.
    const row = page.getByRole('row').filter({ hasText: 'WO-2026-0004' });
    await expect(row).toHaveCount(1);
    // Progress is open / pickable lines (1 / 2), never a quantity summed over different parts (AUT-2049).
    const cells = row.getByRole('cell');
    await expect(cells.nth(5)).toHaveText('1 / 2');
    await expect(page.getByRole('columnheader', { name: 'Gesamtmenge' })).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await testInfo.attach('pick-queue-open-line-counts-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
  });

  // AUT-2049: urgency order, plate, start and mechanic visible.
  test('sorts by urgency and shows plate, start and mechanic at desktop width', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    const open = (id: string) => pickTask([pickPart(`l-${id}`, `OPEN-${id}`, 'PENDING_PICK')]);
    // The pick-list API returns the urgency order (AUT-2051 sorts server-side; see workshop-pick-list.helpers.spec.ts).
    await mockQueueOrders(page, [
      createMockWorkshopOrder({
        id: 'ws-running', order_number: 'WO-2026-0002', status: 'IN_PROGRESS', tasks: open('r'),
        createdAt: '2026-06-04T08:00:00.000Z', scheduled_start_at: '2026-06-20T09:00:00.000Z',
      }),
      createMockWorkshopOrder({
        id: 'ws-soon', order_number: 'WO-2026-0003', status: 'INTAKE', tasks: open('s'),
        createdAt: '2026-06-01T08:00:00.000Z', scheduled_start_at: '2026-06-10T07:30:00.000Z',
        mechanic_name: 'Max Mechaniker',
        vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'W-12345A' },
      }),
      createMockWorkshopOrder({
        id: 'ws-late', order_number: 'WO-2026-0004', status: 'INTAKE', tasks: open('l'),
        createdAt: '2026-06-02T08:00:00.000Z', scheduled_start_at: '2026-06-12T09:00:00.000Z',
      }),
      createMockWorkshopOrder({
        id: 'ws-newest', order_number: 'WO-2026-0005', status: 'INTAKE', tasks: open('n'),
        createdAt: '2026-06-03T08:00:00.000Z', scheduled_start_at: null,
      }),
    ]);

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');

    for (const name of [PICK.queue.columns.plate, PICK.queue.columns.neededFrom, PICK.queue.columns.mechanic]) {
      await expect(page.getByRole('columnheader', { name })).toBeVisible();
    }
    const orderNumbers = page.locator('[data-table-row="true"], tbody tr').locator('td:first-child');
    await expect(orderNumbers).toHaveText(['WO-2026-0002', 'WO-2026-0003', 'WO-2026-0004', 'WO-2026-0005']);
    const soonRow = page.getByRole('row').filter({ hasText: 'WO-2026-0003' });
    await expect(soonRow.getByText('W-12345A', { exact: true })).toBeVisible();
    await expect(soonRow.getByText('Max Mechaniker', { exact: true })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await testInfo.attach('pick-queue-urgency-order-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
  });

  test('shows plate, start and mechanic on the card at 375px', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await mockQueueOrders(page, [
      createMockWorkshopOrder({
        id: 'ws-card', order_number: 'WO-2026-0003', status: 'INTAKE',
        tasks: pickTask([pickPart('l-c', 'OPEN-C', 'PENDING_PICK')]),
        scheduled_start_at: '2026-06-10T07:30:00.000Z', mechanic_name: 'Max Mechaniker',
      }),
    ]);
    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    const card = page.locator('[data-table-row="true"]').first();
    await expect(card.getByText('Max Mechaniker')).toBeVisible();
    await expect(card.getByText('SK-2020-OCT')).toBeVisible();
    await expect(card.getByText(/10\.06\.2026/)).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await testInfo.attach('pick-queue-columns-card-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
  });

  // AUT-2043: queue shows the pick progress, Fehlmenge and tote instead of the order status.
  const pickShortageRequests: string[] = [];
  const pickListFacets: Array<string | null> = [];
  async function mockProgressQueue(page: Page, availabilityStatus = 200) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/part-requests'), (route) =>
      route.fulfill({ json: { data: [] } }),
    );
    const progressOrders = [
      createMockWorkshopOrder({
        id: 'ws-open',
        order_number: 'WO-2026-0004',
        status: 'IN_PROGRESS',
        staging_location_id: 'loc-tote-007',
        tasks: pickTask([
          pickPart('l-staged', 'STAGED-1', 'STAGED'),
          pickPart('l-open', 'OPEN-1', 'PENDING_PICK'),
        ]),
      }),
      createMockWorkshopOrder({
        id: 'ws-fresh',
        order_number: 'WO-2026-0005',
        status: 'INTAKE',
        tasks: pickTask([pickPart('l-fresh', 'FRESH-1', 'PENDING_PICK')]),
      }),
    ];
    // The API applies the pick facet; the mock mirrors it and records the requests.
    pickListFacets.length = 0;
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/pick-list'), (route) => {
      const pickState = new URL(route.request().url()).searchParams.get('pickState');
      pickListFacets.push(pickState);
      const orders = pickState === 'partial' ? progressOrders.filter((order) => order.id === 'ws-open') : progressOrders;
      return route.fulfill({ json: createMockPickListResponse(orders) });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({
        json: [createMockStorageLocation({ id: 'loc-tote-007', code: 'TOTE-007', name: 'Behälter 7', type: 'staging_tote' })],
      }),
    );
    pickShortageRequests.length = 0;
    await page.route(/.*\/api\/workshop\/pick-shortages(\?.*)?$/, (route) => {
      pickShortageRequests.push(route.request().url());
      return availabilityStatus === 200
        ? route.fulfill({ json: { shortageOrderIds: ['ws-open'] } })
        : route.fulfill({ status: availabilityStatus, json: { message: 'boom' } });
    });
  }

  test('shows pick progress, Fehlmenge and tote per order at desktop width', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockProgressQueue(page);

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');

    const partial = page.getByRole('row').filter({ hasText: 'WO-2026-0004' });
    await expect(partial.getByText('1/2 bereitgelegt', { exact: true })).toBeVisible();
    await expect(partial.getByTestId('pick-queue-shortage')).toHaveText(PICK.queue.progress.shortage);
    await expect(partial.getByText('Behälter TOTE-007', { exact: true })).toBeVisible();
    const fresh = page.getByRole('row').filter({ hasText: 'WO-2026-0005' });
    await expect(fresh.getByText('0/1 bereitgelegt', { exact: true })).toBeVisible();
    await expect(fresh.getByTestId('pick-queue-shortage')).toHaveCount(0);
    // One request for the whole page, not one per row.
    expect(pickShortageRequests).toHaveLength(1);
    await expect(partial.getByText('1/2 bereitgelegt', { exact: true })).toBeInViewport();
    expect(flowErrors).toEqual([]);
    await expect(page.getByText(DE_WORKSHOP.pick.requests.loadFailed)).toHaveCount(0);
    await testInfo.attach('pick-queue-progress-shortage-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('shows pick progress on the phone cards at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockProgressQueue(page);

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');

    const card = page.locator('[data-table-row="true"]').filter({ hasText: 'WO-2026-0004' });
    await expect(card.getByText('1/2 bereitgelegt', { exact: true })).toBeVisible();
    await expect(card.getByTestId('pick-queue-shortage')).toBeVisible();
    // The card title keeps its width and the cell stays inside the card.
    const cardBox = (await card.boundingBox())!;
    const titleBox = (await card.getByText('John Doe', { exact: true }).boundingBox())!;
    const toteBox = (await card.getByText('Behälter TOTE-007', { exact: true }).boundingBox())!;
    expect(titleBox.width).toBeGreaterThan(60);
    expect(toteBox.x + toteBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
    await testInfo.attach('pick-queue-progress-cards-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN a box holds part of a line THEN the phone card says Teilweise and 1 started (AUT-4093)', async ({ page }, testInfo) => {
    const flowErrors = collectWorkshopFlowErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await mockQueueOrders(page, [
      createMockWorkshopOrder({
        id: 'ws-begun',
        order_number: 'WO-2026-0006',
        status: 'IN_PROGRESS',
        tasks: pickTask([
          { ...pickPart('l-begun', 'BEGUN-1', 'PENDING_PICK'), pickedQty: 1 },
          pickPart('l-open-1', 'OPEN-1', 'PENDING_PICK'),
          pickPart('l-open-2', 'OPEN-2', 'PENDING_PICK'),
        ]),
      }),
    ]);

    await page.goto('/workshop/pick-list');

    const card = page.locator('[data-table-row="true"]').filter({ hasText: 'WO-2026-0006' });
    const progress = card.getByTestId('pick-queue-progress');
    await expect(progress.getByText(PICK.queue.progress.state.partial, { exact: true })).toBeVisible();
    await expect(progress.getByText('0 von 3 Positionen fertig, 1 begonnen', { exact: true })).toBeVisible();
    await expect(async () => {
      const cardBox = (await card.boundingBox())!;
      const progressBox = (await progress.boundingBox())!;
      expect(Math.round(progressBox.x + progressBox.width)).toBeLessThanOrEqual(Math.round(cardBox.x + cardBox.width));
    }).toPass();
    expect(flowErrors).toEqual([]);
    await testInfo.attach('pick-queue-progress-started-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('filters the queue by pick progress and keeps the list without Fehlmenge data', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const flowErrors = collectFlowErrors(page);
    await mockProgressQueue(page, 500);

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-table-row="true"]')).toHaveCount(2);
    // Error state: no availability means no Fehlmenge badge, the progress stays.
    await expect(page.getByTestId('pick-queue-shortage')).toHaveCount(0);
    // Only the deliberate pick-shortages 500 fails.
    expect(flowErrors.filter((entry) => !entry.includes('/api/workshop/pick-shortages') && !entry.includes('status of 500'))).toEqual([]);

    await page.getByRole('button', { name: PICK.queue.columns.staging }).first().click();
    await page.getByRole('option', { name: PICK.queue.progress.state.partial }).click();

    const rows = page.locator('[data-table-row="true"]');
    await expect(rows).toHaveCount(1);
    await expect(rows.first().getByText('WO-2026-0004', { exact: true })).toBeVisible();
    await expect(rows.first().getByText('1/2 bereitgelegt', { exact: true })).toBeVisible();
    expect(pickListFacets).toContain('partial');
    await testInfo.attach('pick-queue-filter-partial-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  // AUT-2050: the search box sends the typed text to the backend, which matches part number, description and plate.
  for (const term of ['BP-1014', 'bp1014', 'Brake', 'W7741UA']) {
    test(`finds the order for "${term}" in the queue search at 375px`, async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      await page.setViewportSize({ width: 375, height: 812 });
      await mockPickQueueBaseRoutes(page);
      await mockSettingsBootstrap(page);
      const searches: string[] = [];
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/pick-list'), async (route) => {
        const search = new URL(route.request().url()).searchParams.get('search') ?? '';
        searches.push(search);
        const hit = search.toLowerCase() === term.toLowerCase();
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            createMockPickListResponse(
              hit
                ? [
                    createMockWorkshopOrder({
                      id: 'ws-search',
                      order_number: 'WO-2026-0003',
                      status: 'IN_PROGRESS',
                      tasks: pickTask([pickPart('l-open', 'BP-1014', 'PENDING_PICK')]),
                    }),
                  ]
                : [],
            ) as never,
          ),
        });
      });

      await page.goto('/workshop/pick-list');
      await page.getByPlaceholder(PICK.queue.searchPlaceholder).fill(term);

      const rows = page.locator('[data-table-row="true"]');
      await expect(rows).toHaveCount(1);
      await expect(rows.first().getByText('WO-2026-0003', { exact: true })).toBeVisible();
      expect(searches).toContain(term);
      expect(flowErrors.consoleErrors).toEqual([]);
      expect(flowErrors.failedResponses).toEqual([]);
      await testInfo.attach(`pick-queue-search-${term.toLowerCase()}-de-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('shows no row when the queue search matches nothing at 375px', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await mockPickQueueBaseRoutes(page);
    await mockSettingsBootstrap(page);
    await mockQueueOrders(page, []);

    await page.goto('/workshop/pick-list?search=NOPE-0000');
    await page.waitForLoadState('networkidle');

    await expect(page.locator('[data-table-row="true"]')).toHaveCount(0);
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
    await testInfo.attach('pick-queue-search-no-match-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('shows an empty queue when every order is fully picked at 375px', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockQueueOrders(page, []);

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('heading', { name: PICK.queue.title, exact: true })).toBeVisible();
    await expect(page.locator('[data-table-row="true"]')).toHaveCount(0);
    await testInfo.attach('pick-queue-empty-all-picked-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN list and stock requests fail THEN both say so and reload at 375px (AUT-4103)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockPickQueueBaseRoutes(page);
    await mockSettingsBootstrap(page);
    let fail = true;
    const failWhileBroken = (route: Route) =>
      fail ? route.fulfill({ status: 500, json: { message: 'boom' } }) : route.fallback();
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/pick-list'), failWhileBroken);
    await page.route(/.*\/api\/workshop\/orders\/ws-123\/pick-availability(\?.*)?$/, failWhileBroken);

    await page.goto('/workshop/pick-list');
    const listError = page.getByRole('alert').filter({ hasText: PICK.queue.loadFailed });
    await expect(listError).toBeVisible();
    await expect(page.getByText(PICK.queue.allStaged)).toHaveCount(0);
    fail = false;
    await listError.getByRole('button', { name: DE_COMMON.dataTable.loading.retry }).click();
    await expect(listError).toHaveCount(0);

    fail = true;
    await page.getByText('WO-2026-0099').click();
    const stockError = page.getByRole('alert').filter({ hasText: PICK.drawer.stockUnavailable });
    await expect(stockError).toBeVisible();
    await testInfo.attach('aut-4103-pick-drawer-stock-error-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    fail = false;
    await stockError.getByRole('button', { name: DE_COMMON.dataTable.loading.retry }).click();
    await expect(stockError).toHaveCount(0);
    await expect(page.getByTestId('pick-line-stock')).toBeVisible();
  });

  // AUT-2051: one request per list page, none to the order list, search and sort reach the API.
  test('loads the queue with one pick-list request per page at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const flowErrors = collectWorkshopFlowErrors(page);
    await mockMixedQueue(page);
    await mockSettingsBootstrap(page);
    const pickListUrls: string[] = [];
    const orderListUrls: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/workshop/pick-list') pickListUrls.push(url.search);
      if (url.pathname === '/api/workshop/orders') orderListUrls.push(url.search);
    });

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-table-row="true"]')).toHaveCount(1);
    expect(pickListUrls).toHaveLength(1);
    expect(orderListUrls).toHaveLength(0);

    await page.getByPlaceholder(PICK.queue.searchPlaceholder).fill('0004');
    await expect.poll(() => pickListUrls.length).toBe(2);
    await page.waitForLoadState('networkidle');
    expect(new URLSearchParams(pickListUrls[1]).get('search')).toBe('0004');
    expect(pickListUrls.every((query) => new URLSearchParams(query).get('pageSize') !== '100')).toBe(true);
    expect(orderListUrls).toHaveLength(0);
    // Any failing /api call or console error in the flow, and no error alert on the page.
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(flowErrors).toEqual([]);
    await testInfo.attach('pick-queue-single-request-search-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  // AUT-2041: partial pick shows picked/open and prefills only the open quantity.
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ] as const) {
    test(`prefills the open quantity after a partial pick at ${viewport.width}px`, { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const { mockedOrder } = await mockPickQueueBaseRoutes(page, 'ws-123', 1);
      const requestBodies: Array<Record<string, unknown>> = [];
      await page.route(
        new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
        async (route) => {
          requestBodies.push(JSON.parse(route.request().postData() ?? '{}'));
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({ id: mockedOrder.id, stagingLocationId: 'loc-tote-001', transferGroupId: 'T-1', movedLines: [] }),
          });
        },
      );

      await page.goto('/workshop/pick-list');
      await page.waitForLoadState('networkidle');
      await page.getByText(mockedOrder.order_number).first().click();

      const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
      const quantityInput = dialog.getByLabel(
        PICK.drawer.qtyAria.replace('{{description}}', 'Oil Filter').replace('{{itemNo}}', '06J-115-403-Q'),
      );
      await expect(quantityInput).toHaveValue('1');

      await quantityInput.fill('0');
      await dialog.getByRole('button', { name: PICK.drawer.pickAll, exact: true }).click();
      await expect(quantityInput).toHaveValue('1');

      await dialog.getByRole('combobox').click();
      await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();
      await testInfo.attach(`pick-drawer-partial-open-qty-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await dialog
        .locator('[data-pick-drawer-header="true"]')
        .getByRole('button', { name: PICK.drawer.confirm, exact: true })
        .click();
      await expect(page.getByText(PICK.drawer.success)).toBeVisible();
      expect(requestBodies[0]).toEqual({
        destinationLocationId: 'loc-tote-001',
        items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }],
      });
    });
  }

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ] as const) {
    test(`shows 2 of 3 and open 1 after the quantity was raised at ${viewport.width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const raised = { qty: 3, partExecutionStatus: 'PENDING_PICK' };
      const { mockedOrder } = await mockPickQueueBaseRoutes(page, 'ws-123', 2, raised);
      await mockQueueOrders(page, [mockedOrder]);
      const errors = collectWorkshopFlowErrors(page);

      await page.goto('/workshop/pick-list');
      await expect(page.getByTestId('pick-queue-progress')).toContainText('2 von 3 bereitgelegt');
      await testInfo.attach(`aut-4076-pick-queue-raised-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.getByText(mockedOrder.order_number).first().click();
      const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
      await expect(
        dialog.getByLabel(
          PICK.drawer.qtyAria.replace('{{description}}', 'Oil Filter').replace('{{itemNo}}', '06J-115-403-Q'),
        ),
      ).toHaveValue('1');
      await testInfo.attach(`aut-4076-pick-drawer-raised-open-1-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(errors).toEqual([]);
    });
  }

  // AUT-4095: the head of the drawer says which car the parts are for.
  for (const viewport of [
    { width: 375, height: 812 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 },
  ] as const) {
    test(`names the car, mechanic and appointment in the drawer head at ${viewport.width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const { mockedOrder } = await mockPickQueueBaseRoutes(page);
      const appointment = new Date();
      appointment.setHours(10, 0, 0, 0);
      Object.assign(mockedOrder, { mechanic_name: 'Lukas Hofer', scheduled_start_at: appointment.toISOString() });
      const errors = collectWorkshopFlowErrors(page);

      await page.goto('/workshop/pick-list');
      await page.getByText(mockedOrder.order_number).first().click();

      const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
      const line = dialog.getByTestId('pick-drawer-vehicle-line');
      await expect(line).toContainText(mockedOrder.vehicle.plate);
      await expect(line).toContainText('Lukas Hofer · Heute 10:00');
      await expect(line).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByRole('link', { name: mockedOrder.order_number })).toBeInViewport({ ratio: 1 });
      await testInfo.attach(`aut-4095-pick-drawer-head-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(errors).toEqual([]);
    });
  }

  // AUT-4081: a real browser would read "1.200" in a number field as 1.2.
  test('books a typed "1.200" as 1200 pieces at 375px', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page, 'ws-123', undefined, { qty: 1500, unit: 'pcs' });
    const requestBodies: Array<Record<string, unknown>> = [];
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
      async (route) => {
        requestBodies.push(JSON.parse(route.request().postData() ?? '{}'));
        await route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.getByText(mockedOrder.order_number).first().click();
    const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();
    await expectScanFieldFocused(page);

    await dialog.getByRole('textbox', { name: /06J-115-403-Q/ }).fill('1.200');
    await expect(dialog.getByTestId('pick-quantity-readback')).toContainText('= 1.200');
    await testInfo.attach('aut-4081-pick-drawer-thousands-readback-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await dialog.getByRole('button', { name: PICK.drawer.confirm, exact: true }).click();
    await expect(page.getByText(PICK.drawer.success)).toBeVisible();
    expect(requestBodies[0]).toMatchObject({ items: [{ workshopTaskLineItemId: 'line-1', quantity: 1200 }] });
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
  });

  test('should handle 409 conflict with refetch and submit normalized payload on retry', { tag: ['@golden-stock'] }, async ({ page }) => {
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);

    let requestCount = 0;
    const requestBodies: Array<Record<string, unknown>> = [];

    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
      async (route) => {
        requestCount += 1;
        requestBodies.push(JSON.parse(route.request().postData() ?? '{}'));

        if (requestCount === 1) {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({ message: 'Conflict while picking parts' }),
          });
          return;
        }

        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            id: mockedOrder.id,
            stagingLocationId: 'loc-tote-001',
            transferGroupId: 'WO-PICK-MOCK-RETRY',
            movedLines: [
              {
                workshopTaskLineItemId: 'line-1',
                movedQuantity: 2,
                allocations: [
                  {
                    sourceLocationId: 'loc-bin-001',
                    quantity: 2,
                    referenceId: 'WO-PICK-MOCK-RETRY:line-1:1',
                  },
                ],
              },
            ],
          }),
        });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');

    await page.getByRole('cell', { name: mockedOrder.order_number }).first().click();

    await page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]').click();
    await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();

    const confirmPickButton = page
      .locator('[data-pick-drawer-header="true"]')
      .getByRole('button', { name: PICK.drawer.confirm, exact: true });

    await confirmPickButton.click();
    await expect(
      page.getByText(PICK.drawer.conflict),
    ).toBeVisible();

    // Keep the user-entered values after conflict for correction/retry.
    await expect(
      page.getByLabel(
        PICK.drawer.qtyAria.replace('{{description}}', 'Oil Filter').replace('{{itemNo}}', '06J-115-403-Q'),
      ),
    ).toHaveValue('2');

    await confirmPickButton.click();
    await expect(page.getByText(PICK.drawer.success)).toBeVisible();

    await expect(requestCount).toBe(2);
    expect(requestBodies[0]).toEqual({
      destinationLocationId: 'loc-tote-001',
      items: [{ workshopTaskLineItemId: 'line-1', quantity: 2 }],
    });
    expect(requestBodies[1]).toEqual({
      destinationLocationId: 'loc-tote-001',
      items: [{ workshopTaskLineItemId: 'line-1', quantity: 2 }],
    });
  });

  test('names part and quantities for the stock shortage the backend returns', async ({
    page,
  }, testInfo) => {
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    const unexpectedErrors = trackUnexpectedErrors(page);

    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
      async (route) => {
        await route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 422,
            code: 'PICK_STOCK_SHORTAGE',
            message: 'Shortage for line line-1: 1 more needed than available in stock (0 available).',
            lineId: 'line-1',
            itemNo: '06J-115-403-Q',
            requested: '2',
            missing: '1',
            available: '0',
            pickable: '1',
          }),
        });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByRole('cell', { name: mockedOrder.order_number }).first().click();
    await page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]').click();
    await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();

    await page
      .locator('[data-pick-drawer-header="true"]')
      .getByRole('button', { name: PICK.drawer.confirm, exact: true })
      .click();

    const expectedMessage = deErrorCode('PICK_STOCK_SHORTAGE')
      .replace('{{itemNo}}', '06J-115-403-Q')
      .replace('{{requested}}', '2')
      .replace('{{pickable}}', '1');
    const rowAlert = page.getByRole('alert').filter({ hasText: expectedMessage });
    await expect(rowAlert).toBeVisible();
    await expect(
      rowAlert.getByRole('button', { name: PICK.drawer.useAvailable.replace('{{available}}', '1') }),
    ).toBeVisible();
    await expect(page.getByText('Die Anfrage konnte nicht verarbeitet werden.')).toHaveCount(0);
    expect(unexpectedErrors).toEqual([]);
    await testInfo.attach('pick-drawer-shortage-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  // AUT-2052: scan mode in the drawer (keyboard-emulating scanner).
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ] as const) {
    test(`counts tote, OE and carton scans and tells a foreign part from an unknown code at ${viewport.width}px`, async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      await page.setViewportSize(viewport);
      const { mockedOrder } = await mockPickQueueBaseRoutes(page);
      Object.assign(mockedOrder.tasks![0].lineItems![0], { ean: '4006381333931', oemCodes: ['06J115403A'] });
      const pickRequests: string[] = [];
      await page.route(
        new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
        async (route) => {
          pickRequests.push(route.request().postData() ?? '');
          await route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
        },
      );

      // AUT-4782: the locations answer only after the drawer is open, so the tote picker appears late.
      let answerLocations = () => {};
      const locationsHeld = new Promise<void>((resolve) => { answerLocations = resolve; });
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
        await locationsHeld;
        await route.fallback();
      });

      await page.goto('/workshop/pick-list');
      await page.waitForLoadState('networkidle');
      await page.getByText(mockedOrder.order_number).first().click();

      const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
      await expect(dialog.getByTestId('pick-scan-input')).toBeVisible();
      await expect(dialog.getByRole('combobox')).toHaveCount(0);
      answerLocations();
      const quantityInput = dialog.getByLabel(
        PICK.drawer.qtyAria.replace('{{description}}', 'Oil Filter').replace('{{itemNo}}', '06J-115-403-Q'),
      );
      const feedback = dialog.getByTestId('pick-scan-feedback');
      await expect(dialog.getByRole('combobox')).toBeFocused();
      await testInfo.attach(`pick-drawer-late-tote-focus-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await scanWithKeyboard(page, 'TOTE-001');
      await expect(feedback).toHaveText('Kiste TOTE-001 gewählt');
      await expect(dialog.getByTestId('pick-scan-input')).toBeFocused();

      // Carton code (leading zero) and OE number count like the part number.
      await page.keyboard.type('04006381333931\n');
      await expect(feedback).toHaveText('06J-115-403-Q: 1 von 2');
      await expect(quantityInput).toHaveValue('1');
      await page.keyboard.type('06J115403A\n');
      await expect(feedback).toHaveText('06J-115-403-Q: 2 von 2');
      await expect(quantityInput).toHaveValue('2');
      await testInfo.attach(`pick-drawer-scan-counted-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.keyboard.type('OF-1007-MAH\n');
      await expect(feedback).toHaveText('Oil Filter – Mahle gehört nicht zu diesem Auftrag');
      await page.keyboard.type('W-1234\n');
      await expect(feedback).toHaveText('W-1234: Code unbekannt');
      await expect(quantityInput).toHaveValue('2');
      expect(pickRequests).toEqual([]);
      await testInfo.attach(`pick-drawer-scan-wrong-article-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(flowErrors.consoleErrors).toEqual([]);
      expect(flowErrors.failedResponses).toEqual([]);
    });
  }

  test('keeps the scanned quantity and reopens the order after a reload at 375px', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);

    await page.goto('/workshop/pick-list');
    await page.getByText(mockedOrder.order_number).first().click();
    const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();
    await expectScanFieldFocused(page);
    await scanWithKeyboard(page, '06J115403Q');
    await expect(dialog.getByTestId('pick-line-counted')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]pick=${mockedOrder.id}`));

    await page.reload();

    await expect(dialog.getByRole('textbox', { name: /06J-115-403-Q/ })).toHaveValue('1');
    await expect(dialog.getByTestId('pick-line-counted')).toHaveText(PICK.drawer.counted);
    await expect(dialog.getByRole('button', { name: PICK.drawer.discard })).toBeVisible();
    await testInfo.attach('pick-drawer-draft-after-reload-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
  });

  test('explains the empty tote picker and links to Lagerorte at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    // Registered last, so it wins over the base mock (no staging totes).
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          createMockStorageLocation({ id: 'loc-bin-001', code: 'BIN-001', name: 'Primary Bin 001', type: 'bin' }),
        ]),
      });
    });

    await page.goto('/workshop/pick-list');
    await page.getByText(mockedOrder.order_number).first().click();
    await page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]').click();

    await expect(page.getByText(PICK.drawer.noTote)).toBeVisible();
    await expect(page.getByText(PICK.drawer.noToteHint)).toBeVisible();
    const link = page.getByRole('link', { name: PICK.drawer.createTote });
    await expect(link).toHaveAttribute(
      'href',
      `/settings/locations?type=staging_tote&returnTo=${encodeURIComponent(`/workshop/pick-list?pick=${mockedOrder.id}`)}`,
    );
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await testInfo.attach('pick-drawer-no-tote-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('offers a tote created in Einstellungen → Lagerorte in the pick drawer at 375px', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    await mockSettingsBootstrap(page);
    const locations: Array<Record<string, unknown>> = [
      createMockStorageLocation({ id: 'wh-vie-01', code: 'WH-VIE-01', name: 'Lager Wien', type: 'warehouse' }),
      createMockStorageLocation({ id: 'loc-bin-001', code: 'BIN-001', name: 'Primary Bin 001', type: 'bin' }),
    ];
    // Registered last, so they win over the base mock: in-memory store that POST extends.
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), (route) =>
      route.fulfill({ json: locations }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      if (route.request().method() === 'POST') {
        const created = { id: `loc-${locations.length + 1}`, ...(route.request().postDataJSON() as object) };
        locations.push(created);
        return route.fulfill({ status: 201, json: created });
      }
      return route.fulfill({ json: locations });
    });

    const form = DE_SETTINGS.storageLocations.form;
    await page.goto('/settings/locations');
    await page.getByLabel(form.name, { exact: true }).fill('Behälter');
    await page.getByLabel(form.code, { exact: true }).fill('TOTE-001');
    await page.getByRole('combobox', { name: form.type }).click();
    await page.getByRole('option', { name: DE_SETTINGS.storageLocations.types.staging_tote }).click();
    await page.getByRole('button', { name: form.submit }).click();
    await expect(page.getByText('TOTE-001', { exact: true })).toBeVisible();
    expect(locations.find((entry) => entry.code === 'TOTE-001')).toMatchObject({
      type: 'staging_tote',
      parentId: 'wh-vie-01',
    });

    await page.goto('/workshop/pick-list');
    await page.getByText(mockedOrder.order_number).first().click();
    await page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]').click();
    const option = page.getByRole('option', { name: /TOTE-001 - Behälter/ });
    await expect(option).toBeVisible();
    await option.click();
    await expect(page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]')).toContainText('TOTE-001');
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
    await testInfo.attach('pick-drawer-created-tote-selected-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  // AUT-2310: drawer link preselects tote type + warehouse, series shows a preview, link leads back to picking.
  test('creates a tote series from the drawer link with preview and returns to picking at 375px', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    await mockSettingsBootstrap(page);
    const locations: Array<Record<string, unknown>> = [
      createMockStorageLocation({ id: 'wh-vie-01', code: 'WH-VIE-01', name: 'Lager Wien', type: 'warehouse' }),
      createMockStorageLocation({ id: 'loc-bin-009', code: 'BIN-009', name: 'Fach Neun', type: 'bin' }),
    ];
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), (route) =>
      route.fulfill({ json: locations }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      if (route.request().method() === 'POST') {
        const created = { id: `loc-${locations.length + 1}`, ...(route.request().postDataJSON() as object) };
        locations.push(created);
        return route.fulfill({ status: 201, json: created });
      }
      return route.fulfill({ json: locations.filter((entry) => entry.type !== 'staging_tote') });
    });

    await page.goto('/workshop/pick-list');
    await page.getByText(mockedOrder.order_number).first().click();
    await page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]').click();
    const treeLoaded = page.waitForResponse((response) => response.url().includes('/api/inventory/locations/tree'));
    await page.getByRole('link', { name: PICK.drawer.createTote }).click();
    await treeLoaded;

    const form = DE_SETTINGS.storageLocations.form;
    await expect(page.getByRole('combobox', { name: form.type })).toContainText(DE_SETTINGS.storageLocations.types.staging_tote);
    await expect(page.getByRole('combobox', { name: form.parent })).toContainText('Lager Wien');
    await page.getByRole('combobox', { name: form.parent }).click();
    await expect(page.getByRole('option')).toHaveCount(1);
    await expect(page.getByRole('option', { name: /Lager Wien/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByLabel(form.name, { exact: true }).fill('ZS-TOTE-');
    await page.getByLabel(form.code, { exact: true }).fill('ZS-TOTE-');
    await page.getByLabel(DE_SETTINGS.storageLocations.series.toggle).check();
    await page.getByLabel(DE_SETTINGS.storageLocations.series.to, { exact: true }).fill('5');
    await expect(page.getByTestId('location-series-preview')).toHaveText('Codes: ZS-TOTE-001 … ZS-TOTE-005');
    await testInfo.attach('locations-series-preview-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    await page.getByRole('button', { name: DE_SETTINGS.storageLocations.series.submit }).click();
    await expect.poll(() => locations.filter((entry) => entry.type === 'staging_tote').length).toBe(5);
    expect(locations.map((entry) => entry.code)).toContain('ZS-TOTE-005');
    await expect(page.getByText(/Behälter angelegt: 5/)).toBeVisible();

    // The success toast may overlay the link at 375px; dispatch the click so the test does not depend on toast timing.
    await page.getByRole('link', { name: DE_SETTINGS.storageLocations.series.backToPicking }).dispatchEvent('click');
    await expect(page).toHaveURL(/\/workshop\/pick-list/);
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
    await testInfo.attach('pick-list-after-tote-series-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  // AUT-2057: litre/metre articles take decimal quantities with a comma; piece articles stay whole.
  test('picks 4,5 l of a litre article and shows the unit at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const problems: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        problems.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    page.on('response', (response) => {
      if (response.url().includes('/api/workshop/') && response.status() >= 400) {
        problems.push(`http ${response.status()}: ${response.url()}`);
      }
    });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page, 'ws-123', undefined, { qty: 4.5, unit: 'l' });
    const requestBodies: Array<Record<string, unknown>> = [];
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
      async (route) => {
        requestBodies.push(JSON.parse(route.request().postData() ?? '{}'));
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ id: mockedOrder.id, stagingLocationId: 'loc-tote-001', transferGroupId: 'T-1', movedLines: [] }),
        });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByText(mockedOrder.order_number).first().click();

    const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
    const quantityInput = dialog.getByLabel(
      PICK.drawer.qtyAria.replace('{{description}}', 'Oil Filter').replace('{{itemNo}}', '06J-115-403-Q'),
    );
    await expect(quantityInput).toHaveValue('4,5');
    await expect(dialog.getByText(/Benötigt: 4,5 l/)).toBeVisible();
    await quantityInput.fill('4,5');
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();
    await testInfo.attach('pick-drawer-litre-decimal-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await dialog
      .locator('[data-pick-drawer-header="true"]')
      .getByRole('button', { name: PICK.drawer.confirm, exact: true })
      .click();
    await expect(page.getByText(PICK.drawer.success)).toBeVisible();
    expect(requestBodies[0]).toEqual({
      destinationLocationId: 'loc-tote-001',
      items: [{ workshopTaskLineItemId: 'line-1', quantity: 4.5 }],
    });
    expect(problems).toEqual([]);
  });

  test('rejects 0,5 for a piece article without calling the API at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page, 'ws-123', undefined, { unit: 'pcs' });
    let pickCalls = 0;
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
      async (route) => {
        pickCalls += 1;
        await route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByText(mockedOrder.order_number).first().click();

    const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
    await expect(dialog.getByText(/Benötigt: 2 Stk\./)).toBeVisible();
    await dialog
      .getByLabel(PICK.drawer.qtyAria.replace('{{description}}', 'Oil Filter').replace('{{itemNo}}', '06J-115-403-Q'))
      .fill('0.5');
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();
    await dialog
      .locator('[data-pick-drawer-header="true"]')
      .getByRole('button', { name: PICK.drawer.confirm, exact: true })
      .click();

    const message = PICK.drawer.qtyInvalid.replace('{{itemNo}}', '06J-115-403-Q');
    await expect(dialog.getByText(message)).toBeVisible();
    expect(pickCalls).toBe(0);
    await testInfo.attach('pick-drawer-piece-fraction-rejected-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('marks a line without stock as Fehlmenge before picking', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    // Registered last, so it wins over the base mock (no shortage).
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-availability(\\?.*)?$`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            lines: [
              {
                workshopTaskLineItemId: 'line-1',
                remaining: '2',
                shortage: '1',
                reserved: '0',
                available: '1',
                location: { id: 'loc-bin-001', code: 'BIN-001', name: 'Fach 01', parentName: 'Regal A' },
              },
            ],
          }),
        });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByText(mockedOrder.order_number).first().click();

    const marker = page.getByTestId('pick-line-blocked');
    await expect(marker).toBeVisible();
    await expect(marker).toHaveText(
      `${PICK.drawer.shortage.replace('{{qty}}', '1')} · ${PICK.drawer.reason.partialStock}`,
    );
    await testInfo.attach('pick-drawer-line-shortage-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('shows an ordered line with its purchase order and takes free stock from it (AUT-2762)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const flowErrors = collectWorkshopFlowErrors(page);
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    const stockLine = {
      workshopTaskLineItemId: 'line-1',
      remaining: '2',
      shortage: '0',
      reserved: '0',
      available: '20',
      location: { id: 'loc-bin-001', code: 'BIN-001', name: 'Fach 01', parentName: 'Regal A' },
    };
    let released = false;
    const releaseCalls: string[] = [];
    // Registered last, so it wins over the base mock (no ordered quantity).
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-availability(\\?.*)?$`),
      async (route) => {
        const line = released
          ? { ...stockLine, ordered: '0', releasable: '0', purchaseOrder: null }
          : { ...stockLine, ordered: '2', releasable: '2', purchaseOrder: { id: 'po-1', number: 'PO-2026-0007' } };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ lines: [line] }) });
      },
    );
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-lines/line-1/release-ordered$`),
      async (route) => {
        releaseCalls.push(route.request().method());
        released = true;
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ lineId: 'line-1', released: '2' }),
        });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByText(mockedOrder.order_number).first().click();

    const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
    const ordered = dialog.getByTestId('pick-line-ordered');
    await expect(ordered).toContainText(PICK.drawer.ordered.replace('{{qty}}', '2'));
    await expect(ordered.getByRole('link', { name: 'PO-2026-0007' })).toHaveAttribute('href', '/purchase-orders/po-1');
    const qtyInput = dialog.getByLabel(
      PICK.drawer.qtyAria.replace('{{description}}', 'Oil Filter').replace('{{itemNo}}', '06J-115-403-Q'),
    );
    await expect(qtyInput).toHaveValue('');
    const row = qtyInput.locator('xpath=ancestor::tr');
    await expect(row).toContainText(`${PICK.drawer.colOpen}: 0`);
    await testInfo.attach('pick-drawer-ordered-line-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await dialog.getByRole('button', { name: PICK.drawer.takeFromStock }).click();

    await expect(qtyInput).toHaveValue('2');
    await expect(dialog.getByTestId('pick-line-ordered')).toHaveCount(0);
    expect(releaseCalls).toEqual(['POST']);
    expect(flowErrors).toEqual([]);
    await testInfo.attach('pick-drawer-taken-from-stock-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the bin is empty THEN "Nicht gefunden" reports it and offers the other bin and ordering (AUT-4108)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const flowErrors = collectWorkshopFlowErrors(page);
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    const otherBin = { id: 'loc-bin-007', code: 'BIN-007', name: 'Fach 07', parentName: 'Regal A' };
    const reports: unknown[] = [];
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-lines/line-1/not-found$`),
      async (route) => {
        reports.push(route.request().postDataJSON());
        await route.fulfill({
          status: 201,
          json: {
            catalogItemId: 'catalog-oil-filter',
            locationId: 'loc-bin-001',
            expectedQuantity: '3',
            countNumber: 'INV-2026-0007',
            otherBins: [{ ...otherBin, available: '2' }],
          },
        });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.getByText(mockedOrder.order_number).first().click();
    const drawer = page.getByRole('dialog', { name: PICK.drawer.title });
    const action = drawer.getByRole('button', { name: PICK.notFound.action, exact: true });
    await expect.poll(async () => Math.round((await action.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);

    await action.click();
    const dialog = page.getByRole('dialog', {
      name: PICK.notFound.title.replace('{{itemNo}}', '06J-115-403-Q').replace('{{bin}}', 'Regal A · Fach 01'),
    });
    await expect(dialog.getByLabel(PICK.notFound.question)).toHaveValue('0');
    await dialog.getByRole('button', { name: PICK.notFound.report, exact: true }).click();

    await expect(dialog.getByText(PICK.notFound.reported.replace('{{count}}', 'INV-2026-0007'))).toBeVisible();
    await expect(dialog.getByRole('link', { name: PICK.notFound.order, exact: true })).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: PICK.notFound.useBin.replace('{{bin}}', 'Regal A · Fach 07').replace('{{qty}}', '2') }),
    ).toBeVisible();
    expect(reports).toEqual([{ locationId: 'loc-bin-001', countedQuantity: 0 }]);
    expect(flowErrors).toEqual([]);
    await testInfo.attach('pick-not-found-reported-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test.describe('stock facts per line', () => {
    async function mockTwoLines(page: Page, secondLocation: unknown = null) {
      const secondStock = secondLocation ? { shortage: '0', available: '3' } : { shortage: '1', available: '0' };
      const { mockedOrder } = await mockPickQueueBaseRoutes(page);
      const [task] = mockedOrder.tasks;
      const twoLineOrder = {
        ...mockedOrder,
        tasks: [
          {
            ...task,
            lineItems: [
              ...task.lineItems,
              {
                id: 'line-2',
                type: 'PART',
                catalogItemId: 'catalog-brake-pad',
                itemNo: 'WB-1034-BOS',
                description: 'Brake Pad',
                qty: 1,
                unitPrice: 30,
              },
            ],
          },
        ],
      };
      // Registered last, so these win over the base mocks.
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/pick-list'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockPickListResponse([twoLineOrder])),
        });
      });
      await page.route(new RegExp(`.*/api/workshop/orders/${mockedOrder.id}(\\?.*)?$`), async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(twoLineOrder) });
      });
      await page.route(
        new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-availability(\\?.*)?$`),
        async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              lines: [
                {
                  workshopTaskLineItemId: 'line-1',
                  remaining: '2',
                  shortage: '0',
                  reserved: '2',
                  available: '4',
                  location: { id: 'bin-b', code: 'B-02', name: 'Fach 02', parentName: 'Regal B' },
                },
                {
                  workshopTaskLineItemId: 'line-2',
                  remaining: '1',
                  shortage: secondStock.shortage,
                  reserved: '0',
                  available: secondStock.available,
                  location: secondLocation,
                },
              ],
            }),
          });
        },
      );
      return mockedOrder;
    }

    test('shows bin, reserved and available quantity and marks the unpickable line with a reason', async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 });
      const flowErrors = trackFlowErrors(page);
      const order = await mockTwoLines(page);

      await page.goto('/workshop/pick-list');
      await page.getByText(order.order_number).first().click();

      const drawer = page.getByRole('dialog', { name: PICK.drawer.title });
      const locations = drawer.getByTestId('pick-line-location');
      await expect(locations.first()).toHaveText('Regal B · Fach 02');
      await expect(locations.nth(1)).toHaveText(PICK.drawer.locationNone);
      await expect(drawer.getByText(`${PICK.drawer.reserved}: 2 · ${PICK.drawer.available}: 4`)).toBeVisible();
      await expect(drawer.getByTestId('pick-line-blocked')).toHaveCount(1);
      await expect(drawer.getByTestId('pick-line-blocked')).toHaveText(
        `${PICK.drawer.shortage.replace('{{qty}}', '1')} · ${PICK.drawer.reason.noStock}`,
      );
      expect(flowErrors.consoleErrors).toEqual([]);
      expect(flowErrors.failedResponses).toEqual([]);
      await testInfo.attach('pick-drawer-stock-facts-blocked-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN a part lies in two bins THEN the row names both and the chosen bin is booked', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 });
      const flowErrors = trackFlowErrors(page);
      const { mockedOrder } = await mockPickQueueBaseRoutes(page);
      const bin = (id: string, name: string, planned: string, available: string) => ({
        id,
        code: id,
        name,
        parentName: 'Regal B',
        planned,
        available,
      });
      // Registered last, so these win over the base mocks.
      await page.route(new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-availability(\\?.*)?$`), (route) =>
        route.fulfill({
          json: {
            lines: [
              {
                workshopTaskLineItemId: 'line-1',
                remaining: '2',
                shortage: '0',
                reserved: '0',
                available: '4',
                ordered: '0',
                releasable: '0',
                purchaseOrder: null,
                location: null,
                bins: [bin('bin-03', 'Fach 03', '1', '1'), bin('bin-12', 'Fach 12', '1', '1'), bin('bin-20', 'Fach 20', '0', '2')],
              },
            ],
          },
        }),
      );
      let sentItems: unknown = null;
      await page.route(new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts$`), async (route) => {
        sentItems = route.request().postDataJSON().items;
        await route.fulfill({
          status: 201,
          json: { id: mockedOrder.id, stagingLocationId: 'loc-tote-001', transferGroupId: 'WO-PICK-1', movedLines: [] },
        });
      });

      await page.goto('/workshop/pick-list');
      await page.getByText(mockedOrder.order_number).first().click();

      const drawer = page.getByRole('dialog', { name: PICK.drawer.title });
      const source = drawer.getByTestId('pick-line-location');
      await expect(drawer.getByTestId('pick-line-bin')).toHaveText(['Regal B · Fach 03: 1', 'Regal B · Fach 12: 1']);
      await expect.poll(async () => Math.round((await source.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
      await source.click();
      const option = page.getByRole('menuitemradio', {
        name: PICK.drawer.binOption.replace('{{bin}}', 'Regal B · Fach 20').replace('{{qty}}', '2'),
      });
      await expect(option).toBeInViewport();
      await testInfo.attach('pick-drawer-bin-choice-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await option.click();
      await expect(drawer.getByTestId('pick-line-bin')).toHaveText(['Regal B · Fach 20: 2']);

      await drawer.getByRole('combobox').click();
      await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();
      await drawer.getByRole('button', { name: PICK.drawer.confirm }).click();

      await expect.poll(() => sentItems).toEqual([
        { workshopTaskLineItemId: 'line-1', quantity: 2, sourceLocationId: 'bin-20' },
      ]);
      expect(flowErrors.consoleErrors).toEqual([]);
      expect(flowErrors.failedResponses).toEqual([]);
    });

    test('sorts the lines by bin for the walking order', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 });
      const order = await mockTwoLines(page, {
        id: 'bin-a',
        code: 'A-01',
        name: 'Fach 01',
        parentName: 'Regal A',
      });

      await page.goto('/workshop/pick-list');
      await page.getByText(order.order_number).first().click();

      const drawer = page.getByRole('dialog', { name: PICK.drawer.title });
      const sortButton = drawer.getByRole('button', { name: PICK.drawer.sortByLocation });
      await expect(sortButton).toHaveAttribute('aria-pressed', 'false');
      await sortButton.click();
      await expect(sortButton).toHaveAttribute('aria-pressed', 'true');
      const rows = drawer.getByRole('row');
      await expect(rows.nth(1)).toContainText('WB-1034-BOS');
      await expect(rows.nth(2)).toContainText('06J-115-403-Q');
      await testInfo.attach('pick-drawer-sorted-by-location-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN litres are scanned and a number is typed after a scan THEN both lines hold the full quantity', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      await page.setViewportSize({ width: 375, height: 812 });
      const order = await mockTwoLines(page, { id: 'bin-a', code: 'A-01', name: 'Fach 01', parentName: 'Regal A' });
      const [task] = order.tasks;
      const pads = { id: 'line-2', type: 'PART', catalogItemId: 'catalog-brake-pad', itemNo: 'WB-1034-BOS', description: 'Brake Pad', qty: 20, unit: 'pcs', unitPrice: 30 };
      const bulkOrder = { ...order, tasks: [{ ...task, lineItems: [{ ...task.lineItems[0], qty: 4.5, unit: 'l' }, pads] }] };
      await page.route(new RegExp(`.*/api/workshop/orders/${order.id}(\\?.*)?$`), async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bulkOrder) });
      });
      await page.goto('/workshop/pick-list');
      await page.getByText(order.order_number).first().click();
      const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
      await dialog.getByRole('combobox').click();
      await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();
      await expectScanFieldFocused(page);
      const feedback = dialog.getByTestId('pick-scan-feedback');

      await scanWithKeyboard(page, '06J-115-403-Q');
      await expect(feedback).toHaveText('06J-115-403-Q: 4,5 von 4,5');
      await scanWithKeyboard(page, 'WB-1034-BOS');
      await expect(feedback).toHaveText('WB-1034-BOS: 1 von 20');
      await page.keyboard.type('20');
      await page.keyboard.press('Enter');

      await expect(feedback).toHaveText('WB-1034-BOS: 20 von 20');
      await expect(dialog.getByRole('textbox', { name: /06J-115-403-Q/ })).toHaveValue('4,5');
      await expect(dialog.getByRole('textbox', { name: /WB-1034-BOS/ })).toHaveValue('20');
      expect(flowErrors.consoleErrors).toEqual([]);
      expect(flowErrors.failedResponses).toEqual([]);
      await testInfo.attach('pick-drawer-scan-bulk-quantities-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    // AUT-4078: a scan counts wherever the cursor is, and Enter in a quantity field never books.
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 375, height: 812 },
    ] as const) {
      async function openWithTote(page: Page) {
        await page.setViewportSize(viewport);
        const order = await mockTwoLines(page, { id: 'bin-a', code: 'A-01', name: 'Fach 01', parentName: 'Regal A' });
        const requestBodies: unknown[] = [];
        await page.route(new RegExp(`.*/api/workshop/orders/${order.id}/pick-parts(\\?.*)?$`), async (route) => {
          requestBodies.push(route.request().postDataJSON());
          await route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
        });
        await page.goto('/workshop/pick-list');
        await page.getByText(order.order_number).first().click();
        const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
        await dialog.getByRole('combobox').click();
        await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();
        await expectScanFieldFocused(page);
        return {
          dialog,
          requestBodies,
          filter: dialog.getByRole('textbox', { name: /06J-115-403-Q/ }),
          pads: dialog.getByRole('textbox', { name: /WB-1034-BOS/ }),
        };
      }

      /** Types like a person, then pauses so that a following scan is a burst of its own. */
      async function typeQuantity(page: Page, field: ReturnType<Page['getByRole']>, value: string) {
        await field.click();
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.type(value);
        await page.waitForTimeout(200);
      }

      test(`Enter in a quantity field books nothing and returns to the scan field at ${viewport.width}px`, async ({ page }, testInfo) => {
        const flowErrors = trackFlowErrors(page);
        const { dialog, requestBodies, filter } = await openWithTote(page);

        await typeQuantity(page, filter, '1');
        await page.keyboard.press('Enter');

        await expectScanFieldFocused(page);
        await expect(filter).toHaveValue('1');
        await expect(dialog).toBeVisible();
        expect(requestBodies).toEqual([]);
        expect(flowErrors.consoleErrors).toEqual([]);
        expect(flowErrors.failedResponses).toEqual([]);
        await testInfo.attach(`pick-drawer-enter-no-booking-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      });

      test(`a scan into a quantity field counts the part and keeps the typed quantity at ${viewport.width}px`, async ({ page }, testInfo) => {
        const flowErrors = trackFlowErrors(page);
        const { dialog, requestBodies, filter, pads } = await openWithTote(page);

        await typeQuantity(page, filter, '1');
        await scanWithKeyboard(page, 'WB-1034-BOS');

        await expect(dialog.getByTestId('pick-scan-feedback')).toHaveText('WB-1034-BOS: 1 von 1');
        await expect(filter).toHaveValue('1');
        await expect(pads).toHaveValue('1');
        await expectScanFieldFocused(page);
        expect(requestBodies).toEqual([]);
        await pads.scrollIntoViewIfNeeded();
        await testInfo.attach(`pick-drawer-scan-in-quantity-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });

        // Ctrl/Cmd+Enter books exactly what is shown.
        await page.keyboard.press('ControlOrMeta+Enter');
        await expect(page.getByText(PICK.drawer.success)).toBeVisible();
        expect(requestBodies).toEqual([
          {
            destinationLocationId: 'loc-tote-001',
            items: [
              { workshopTaskLineItemId: 'line-1', quantity: 1 },
              { workshopTaskLineItemId: 'line-2', quantity: 1 },
            ],
          },
        ]);
        expect(flowErrors.consoleErrors).toEqual([]);
        expect(flowErrors.failedResponses).toEqual([]);
      });

      test(`a wrong EAN scanned into a quantity field leaves the quantities alone at ${viewport.width}px`, async ({ page }, testInfo) => {
        const flowErrors = trackFlowErrors(page);
        const { dialog, requestBodies, filter, pads } = await openWithTote(page);

        await typeQuantity(page, filter, '1');
        await scanWithKeyboard(page, '4006381333931');

        await expect(dialog.getByTestId('pick-scan-feedback')).toHaveText('4006381333931: Code unbekannt');
        await expect(filter).toHaveValue('1');
        await expect(pads).toHaveValue('1');
        await expectScanFieldFocused(page);
        expect(requestBodies).toEqual([]);
        expect(flowErrors.consoleErrors).toEqual([]);
        expect(flowErrors.failedResponses).toEqual([]);
        await testInfo.attach(`pick-drawer-scan-unknown-in-quantity-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      });
    }
  });

  // AUT-2307: a line with Fehlmenge is prefilled with the bookable quantity and confirms in one request.
  test('prefills the available quantity for a Fehlmenge line and confirms without a 422 at 375px', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page, 'ws-123', undefined, { qty: 39 });
    const unexpectedErrors = trackUnexpectedErrors(page);
    const requestBodies: Array<Record<string, unknown>> = [];
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-availability(\\?.*)?$`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            lines: [
              {
                workshopTaskLineItemId: 'line-1',
                remaining: '39',
                shortage: '1',
                reserved: '38',
                available: '0',
                location: { id: 'loc-bin-001', code: 'BIN-001', name: 'Fach 01', parentName: 'Regal A' },
              },
            ],
          }),
        });
      },
    );
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
      async (route) => {
        requestBodies.push(JSON.parse(route.request().postData() ?? '{}'));
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            id: mockedOrder.id,
            stagingLocationId: 'loc-tote-001',
            transferGroupId: 'WO-PICK-MOCK-SHORT',
            movedLines: [],
          }),
        });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByText(mockedOrder.order_number).first().click();
    const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
    await dialog.locator('[role="combobox"]').click();
    await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();

    await expect(page.getByTestId('pick-line-blocked')).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: /06J-115-403-Q/ })).toHaveValue('38');
    await testInfo.attach('pick-drawer-fehlmenge-prefilled-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    // "Alles kommissionieren" resets an over-typed value to the bookable quantity, not the open one.
    const quantityInput = dialog.getByRole('textbox', { name: /06J-115-403-Q/ });
    await expectScanFieldFocused(page);
    await quantityInput.fill('39');
    await dialog.getByRole('button', { name: PICK.drawer.pickAll, exact: true }).click();
    await expect(quantityInput).toHaveValue('38');
    await testInfo.attach('pick-drawer-fehlmenge-pick-all-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page
      .locator('[data-pick-drawer-header="true"]')
      .getByRole('button', { name: PICK.drawer.confirm, exact: true })
      .click();
    await expect(page.locator('[data-sonner-toast]', { hasText: PICK.drawer.success })).toBeVisible();
    expect(requestBodies).toHaveLength(1);
    expect(requestBodies[0]).toMatchObject({ items: [{ workshopTaskLineItemId: 'line-1', quantity: 38 }] });
    expect(unexpectedErrors).toEqual([]);
    await testInfo.attach('pick-drawer-fehlmenge-confirmed-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('picks without a prior reservation and confirms success at 375px', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const problems: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        problems.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    page.on('response', (response) => {
      if (response.url().includes('/api/workshop/') && response.status() >= 400) {
        problems.push(`http ${response.status()}: ${response.url()}`);
      }
    });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);

    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
      async (route) => {
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            id: mockedOrder.id,
            stagingLocationId: 'loc-tote-001',
            transferGroupId: 'WO-PICK-AUTO-RESERVE',
            movedLines: [],
          }),
        });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByText(mockedOrder.order_number).first().click();
    await page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]').click();
    await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();

    await page
      .locator('[data-pick-drawer-header="true"]')
      .getByRole('button', { name: PICK.drawer.confirm, exact: true })
      .click();

    const successToast = page.locator('[data-sonner-toast]', { hasText: PICK.drawer.success });
    await expect(successToast).toBeVisible();
    await expect(successToast).toHaveCSS('opacity', '1');
    expect(problems).toEqual([]);
    await testInfo.attach('pick-drawer-success-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  // AUT-2058: after staging, the toast offers the tote slip; its print view has no app shell.
  test('opens the tote slip from the success toast and prints it without the app shell', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const flowErrors = trackFlowErrors(page);
    const failedApi: string[] = [];
    page.on('response', (response) => {
      const url = response.url();
      if ((url.includes('/api/workshop/') || url.includes('/api/locations')) && response.status() >= 400) {
        failedApi.push(`${response.status()} ${url}`);
      }
    });
    const { mockedOrder: baseOrder } = await mockPickQueueBaseRoutes(page);
    const mockedOrder = { ...baseOrder, mechanic_name: 'Max Mechaniker' };
    await mockQueueOrders(page, [mockedOrder]);
    // The order detail reports the line as staged from the pick on: the app reloads it right after the pick answers.
    let picked = false;
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
      (route) => {
        picked = true;
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ id: mockedOrder.id, stagingLocationId: 'loc-tote-001', transferGroupId: 'g', movedLines: [] }),
        });
      },
    );
    await page.route(new RegExp(`.*/api/workshop/orders/${mockedOrder.id}(\\?.*)?$`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...mockedOrder,
          tasks: mockedOrder.tasks.map((task) => ({
            ...task,
            lineItems: task.lineItems.map((line) => (picked ? { ...line, pickedQty: 2, stagedQty: 2 } : line)),
          })),
        }),
      }),
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByText(mockedOrder.order_number).first().click();
    await page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]').click();
    await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();
    await page
      .locator('[data-pick-drawer-header="true"]')
      .getByRole('button', { name: PICK.drawer.confirm, exact: true })
      .click();

    const successToast = page.locator('[data-sonner-toast]', { hasText: PICK.drawer.success });
    await expect(successToast).toBeVisible();
    await successToast.getByRole('button', { name: PICK.drawer.printSlip }).click();

    await expect(page).toHaveURL(new RegExp(`/workshop/pick-list/${mockedOrder.id}/tote-slip\\?`));
    const slip = page.getByTestId('tote-slip');
    await expect(slip).toContainText(mockedOrder.order_number);
    await expect(slip).toContainText('TOTE-001 - Staging Tote 001');
    await expect(slip).toContainText('06J-115-403-Q');
    await expect(slip).toContainText('Oil Filter');
    await expect(slip).toContainText('Max Mechaniker');
    await testInfo.attach('pick-tote-slip-screen-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    await page.emulateMedia({ media: 'print' });
    await expect(slip).toBeVisible();
    await expect(page.getByRole('button', { name: DE_WORKSHOP.toteSlip.print })).toBeHidden();
    await expect(page.getByRole('navigation')).toBeHidden();
    await testInfo.attach('pick-tote-slip-print-de', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(failedApi).toEqual([]);
  });

  test('WHEN an order was staged THEN Bereitgelegt finds its box and opens the slip at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const flowErrors = trackFlowErrors(page);
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    await mockQueueOrders(page, []);
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/pick-staged'), (route) =>
      route.fulfill({
        json: {
          data: [
            {
              orderId: mockedOrder.id,
              orderNumber: mockedOrder.order_number,
              toteCode: 'TOTE-001',
              toteName: 'Staging Tote 001',
              mechanicName: 'Max Mechaniker',
              stagedAt: '2026-03-01T08:00:00.000Z',
              stagedByName: 'Tina Teile',
              overdue: true,
            },
          ],
        },
      }),
    );

    await page.goto('/workshop/pick-list');
    await page.getByRole('radio', { name: PICK.queue.view.staged }).click();
    await page.getByRole('searchbox', { name: PICK.staged.search }).fill('tote-001');
    const card = page.getByTestId('staged-box');
    await expect(card).toContainText(mockedOrder.order_number);
    await expect(card).toContainText(PICK.staged.overdue);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await testInfo.attach('pick-staged-boxes-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    await card.getByRole('link', { name: PICK.drawer.printSlip }).click();

    const slip = page.getByTestId('tote-slip');
    await expect(slip).toContainText('TOTE-001 - Staging Tote 001');
    await expect(slip).toContainText('Max Mechaniker');
    await expect(slip).toContainText('Tina Teile');
    expect(flowErrors.consoleErrors).toEqual([]);
  });

  // AUT-4100: partial quantities and open parts; 12 positions fit on one A6 page, 15 continue with the order number.
  test('prints the tote slip with partial quantities on A6 and continues after 12 positions', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const flowErrors = trackFlowErrors(page);
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    const partLine = (index: number) => ({
      ...mockedOrder.tasks[0].lineItems[0],
      id: `line-${index}`,
      itemNo: `06J-115-403-${index}`,
      description: `Bremsscheibe Vorderachse ${index}`,
      qty: 3,
      pickedQty: 1,
      stagedQty: 1,
    });
    let positions = 15;
    await page.route(new RegExp(`.*/api/workshop/orders/${mockedOrder.id}(\\?.*)?$`), (route) =>
      route.fulfill({
        json: {
          ...mockedOrder,
          scheduled_start_at: '2026-03-12T07:00:00.000Z',
          tasks: [{ ...mockedOrder.tasks[0], lineItems: Array.from({ length: positions }, (_, index) => partLine(index + 1)) }],
        },
      }),
    );
    const slipUrl = `/workshop/pick-list/${mockedOrder.id}/tote-slip?mechanic=Max+Mechaniker&tote=TOTE-001&stagedBy=Lisa+Lager`;
    // Width and height in points of every page; A6 is 298 x 420.
    const pdfPageSizes = async () =>
      [...(await page.pdf({ preferCSSPageSize: true })).toString('latin1').matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)]
        .map(([, width, height]) => `${Math.round(Number(width))}x${Math.round(Number(height))}`);

    await page.goto(slipUrl);
    const sheets = page.getByTestId('tote-slip-page');
    await expect(sheets).toHaveCount(2);
    await expect(sheets.first().getByRole('cell', { name: /^1 von 3/ })).toHaveCount(12);
    await expect(sheets.first()).toContainText('Noch offen: 2');
    await expect(sheets.last()).toContainText(mockedOrder.order_number);
    await expect(sheets.last()).toContainText('Seite 2 von 2');
    await expect(page.getByRole('img', { name: DE_WORKSHOP.toteSlip.qrAlt })).toBeVisible();
    await testInfo.attach('pick-tote-slip-partial-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(await pdfPageSizes()).toEqual(['298x420', '298x420']);
    await testInfo.attach('pick-tote-slip-15-positions-pdf', {
      body: await page.pdf({ preferCSSPageSize: true }),
      contentType: 'application/pdf',
    });

    positions = 12;
    await page.reload();
    await expect(sheets).toHaveCount(1);
    expect(await pdfPageSizes()).toEqual(['298x420']);
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
  });

  test('tote slip shows the empty state when nothing is staged', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    await page.goto(`/workshop/pick-list/${mockedOrder.id}/tote-slip`);
    await expect(page.getByText(DE_WORKSHOP.toteSlip.noParts)).toBeVisible();
    await testInfo.attach('pick-tote-slip-empty-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });

  test('should disable confirm action while mutation is pending to prevent duplicate submits', { tag: ['@golden-stock'] }, async ({
    page,
  }) => {
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    let requestCount = 0;

    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
      async (route) => {
        requestCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 600));
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            id: mockedOrder.id,
            stagingLocationId: 'loc-tote-001',
            transferGroupId: 'WO-PICK-MOCK-PENDING',
            movedLines: [],
          }),
        });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');

    await page.getByRole('cell', { name: mockedOrder.order_number }).first().click();
    await page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]').click();
    await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();

    const confirmPickButton = page
      .locator('[data-pick-drawer-header="true"]')
      .getByRole('button', { name: PICK.drawer.confirm, exact: true });

    await confirmPickButton.click();
    await expect(confirmPickButton).toBeDisabled();

    await expect(page.getByText(PICK.drawer.success)).toBeVisible();
    expect(requestCount).toBe(1);
  });

  // AUT-1023: pick-line table must fit within 375px and 390px drawers with Komm.-Menge visible and >=44px tap target, without regressing desktop.
  test('keeps pick-line table and quantity input visible without horizontal overflow at 375px and 390px', async ({
    page,
  }) => {
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    for (const viewportWidth of [375, 390] as const) {
      await test.step(`pick-line table and quantity input fit the drawer at ${viewportWidth}px`, async () => {
        await page.setViewportSize({ width: viewportWidth, height: 812 });

        await page.goto('/workshop/pick-list');
        await page.waitForLoadState('networkidle');

        await page.getByText(mockedOrder.order_number).first().click();

        const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
        await expect(dialog).toBeVisible();

        const dialogBox = await dialog.boundingBox();
        expect(dialogBox).not.toBeNull();
        expect(Math.round(dialogBox!.width)).toBe(viewportWidth);

        const pickQtyHeader = dialog.getByRole('columnheader', { name: PICK.drawer.colPickQty, exact: true });
        await expect(pickQtyHeader).toBeVisible();

        const quantityInput = dialog.getByLabel(
          PICK.drawer.qtyAria.replace('{{description}}', 'Oil Filter').replace('{{itemNo}}', '06J-115-403-Q'),
        );
        await expect(quantityInput).toBeVisible();

        const inputBox = await quantityInput.boundingBox();
        expect(inputBox).not.toBeNull();
        expect(inputBox!.x).toBeGreaterThanOrEqual(dialogBox!.x);
        expect(inputBox!.x + inputBox!.width).toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width + 1);
        expect(inputBox!.height).toBeGreaterThanOrEqual(44);

        const hasHorizontalOverflow = await dialog.evaluate((el) => {
          const scrollRegions = Array.from(el.querySelectorAll('[role="region"], table'));
          return (
            el.scrollWidth > el.clientWidth + 1 ||
            scrollRegions.some((node) => node.scrollWidth > node.clientWidth + 1)
          );
        });
        expect(hasHorizontalOverflow).toBe(false);
      });
      if (viewportWidth === 375) {
        await test.step('drawer header shows the localized status label without overflow at 375px', async () => {
          const header = page.locator('[data-pick-drawer-header="true"]');
          await expect(header).toBeVisible();

          const statusBadge = header.getByText('Annahme', { exact: true });
          await expect(statusBadge).toBeVisible();
          await expect(header.getByText('INTAKE', { exact: true })).toHaveCount(0);

          expect(await header.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
          expect(await statusBadge.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

          const headerBox = await header.boundingBox();
          const badgeBox = await statusBadge.boundingBox();
          expect(headerBox).not.toBeNull();
          expect(badgeBox).not.toBeNull();
          expect(badgeBox!.x).toBeGreaterThanOrEqual(headerBox!.x - 1);
          expect(badgeBox!.x + badgeBox!.width).toBeLessThanOrEqual(headerBox!.x + headerBox!.width + 1);

          for (const buttonName of [PICK.drawer.cancel, PICK.drawer.confirm]) {
            const button = header.getByRole('button', { name: buttonName, exact: true });
            const buttonBox = await button.boundingBox();
            expect(buttonBox).not.toBeNull();
            expect(buttonBox!.x).toBeGreaterThanOrEqual(headerBox!.x - 1);
            expect(buttonBox!.x + buttonBox!.width).toBeLessThanOrEqual(headerBox!.x + headerBox!.width + 1);
            expect(buttonBox!.height).toBeGreaterThanOrEqual(44);
          }
        });
      }
    }
  });

  test('keeps all four pick-line columns visible at desktop width', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');

    await page.getByText(mockedOrder.order_number).first().click();

    const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
    await expect(dialog).toBeVisible();

    for (const col of [
      PICK.drawer.colPart,
      PICK.drawer.colTask,
      PICK.drawer.colRequired,
      PICK.drawer.colPickQty,
    ]) {
      await expect(dialog.getByRole('columnheader', { name: col, exact: true })).toBeVisible();
    }

    const quantityInput = dialog.getByLabel(
      PICK.drawer.qtyAria.replace('{{description}}', 'Oil Filter').replace('{{itemNo}}', '06J-115-403-Q'),
    );
    await expect(quantityInput).toBeVisible();

    const dialogBox = await dialog.boundingBox();
    const inputBox = await quantityInput.boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(inputBox).not.toBeNull();
    expect(inputBox!.x).toBeGreaterThanOrEqual(dialogBox!.x);
    expect(inputBox!.x + inputBox!.width).toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width + 1);

    const confirmButton = dialog.getByRole('button', { name: PICK.drawer.confirm, exact: true });
    const closeButton = dialog.getByRole('button', { name: DE_COMMON.actions.close, exact: true });
    const confirmBox = await confirmButton.boundingBox();
    const closeBox = await closeButton.boundingBox();
    expect(confirmBox).not.toBeNull();
    expect(closeBox).not.toBeNull();
    const overlapsHorizontally =
      confirmBox!.x < closeBox!.x + closeBox!.width &&
      confirmBox!.x + confirmBox!.width > closeBox!.x;
    const overlapsVertically =
      confirmBox!.y < closeBox!.y + closeBox!.height &&
      confirmBox!.y + confirmBox!.height > closeBox!.y;
    expect(overlapsHorizontally && overlapsVertically).toBe(false);
  });
});

/** Console and page errors; "Failed to load resource" is network noise (mocked 422, unmocked endpoints without backend). */
function trackUnexpectedErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

test.describe('Parts pick queue — shortfall errors (mocked)', () => {
  for (const viewport of [
    { name: 'desktop', width: 1280, height: 800 },
    { name: '375', width: 375, height: 812 },
  ]) {
    test(`marks the short line and sets the reserved quantity (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const { mockedOrder } = await mockPickQueueBaseRoutes(page);
      const requestBodies: Array<Record<string, unknown>> = [];
      const unexpectedErrors = trackUnexpectedErrors(page);

      await page.route(
        new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
        async (route) => {
          requestBodies.push(JSON.parse(route.request().postData() ?? '{}'));
          if (requestBodies.length === 1) {
            await route.fulfill({
              status: 422,
              contentType: 'application/json',
              body: JSON.stringify({
                statusCode: 422,
                message: 'Requested quantity 2 exceeds OPEN ON_HAND reservation quantity 1 for line line-1',
                code: 'WORKSHOP_PICK_QUANTITY_EXCEEDS_RESERVED',
                params: { lineId: 'line-1', itemNo: '06J-115-403-Q', requested: '2', available: '1' },
              }),
            });
            return;
          }
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              id: mockedOrder.id,
              stagingLocationId: 'loc-tote-001',
              transferGroupId: 'WO-PICK-MOCK-SHORT',
              movedLines: [],
            }),
          });
        },
      );

      await page.goto('/workshop/pick-list');
      await page.waitForLoadState('networkidle');
      await page.getByText(mockedOrder.order_number).first().click();
      await page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]').click();
      await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();

      await page
        .locator('[data-pick-drawer-header="true"]')
        .getByRole('button', { name: PICK.drawer.confirm, exact: true })
        .click();

      const expectedMessage = deErrorCode('WORKSHOP_PICK_QUANTITY_EXCEEDS_RESERVED')
        .replace('{{available}}', '1')
        .replace('{{itemNo}}', '06J-115-403-Q')
        .replace('{{requested}}', '2');
      const quantityInput = page.getByLabel(
        PICK.drawer.qtyAria.replace('{{description}}', 'Oil Filter').replace('{{itemNo}}', '06J-115-403-Q'),
      );
      const rowAlert = page.getByRole('alert').filter({ hasText: expectedMessage });
      await expect(rowAlert).toBeVisible();
      await expect(quantityInput).toHaveAttribute('aria-invalid', 'true');
      await expect(quantityInput).toHaveValue('2');
      await testInfo.attach(`pick-shortfall-error-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      const useAvailable = rowAlert.getByRole('button', {
        name: PICK.drawer.useAvailable.replace('{{available}}', '1'),
      });
      const box = await useAvailable.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(viewport.width < 768 ? 44 : 32);
      await useAvailable.click();
      await expect(quantityInput).toHaveValue('1');
      await expect(quantityInput).not.toHaveAttribute('aria-invalid', 'true');
      await expect(rowAlert).toHaveCount(0);
      await testInfo.attach(`pick-shortfall-set-available-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page
        .locator('[data-pick-drawer-header="true"]')
        .getByRole('button', { name: PICK.drawer.confirm, exact: true })
        .click();
      await expect(page.getByText(PICK.drawer.success)).toBeVisible();
      expect(requestBodies[1]).toEqual({
        destinationLocationId: 'loc-tote-001',
        items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }],
      });
      expect(unexpectedErrors).toEqual([]);
    });
  }

  for (const viewport of [
    { name: 'desktop', width: 1280, height: 800 },
    { name: '375', width: 375, height: 812 },
  ]) {
    test(`stops more than the open quantity in the row before sending (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const { mockedOrder } = await mockPickQueueBaseRoutes(page);
      const unexpectedErrors = trackUnexpectedErrors(page);
      let pickRequests = 0;
      await page.route(
        new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
        async (route) => {
          pickRequests += 1;
          await route.abort();
        },
      );

      await page.goto('/workshop/pick-list');
      await page.waitForLoadState('networkidle');
      await page.getByText(mockedOrder.order_number).first().click();
      await page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]').click();
      await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();

      const quantityInput = page.getByLabel(
        PICK.drawer.qtyAria.replace('{{description}}', 'Oil Filter').replace('{{itemNo}}', '06J-115-403-Q'),
      );
      const open = await quantityInput.inputValue();
      await expectScanFieldFocused(page);
      await quantityInput.fill('99');
      await page
        .locator('[data-pick-drawer-header="true"]')
        .getByRole('button', { name: PICK.drawer.confirm, exact: true })
        .click();

      const rowAlert = page
        .getByRole('alert')
        .filter({ hasText: `06J-115-403-Q: 99 eingegeben, max. ${open} offen.` });
      await expect(rowAlert).toBeVisible();
      await expect(quantityInput).toHaveAttribute('aria-invalid', 'true');
      expect(pickRequests).toBe(0);
      await expect(page.getByText(PICK.drawer.conflict)).toHaveCount(0);
      await testInfo.attach(`pick-quantity-over-open-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      const useOpen = rowAlert.getByRole('button', { name: PICK.drawer.useAvailable.replace('{{available}}', open) });
      const box = await useOpen.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(viewport.width < 768 ? 44 : 32);
      await useOpen.click();
      await expect(quantityInput).toHaveValue(open);
      expect(unexpectedErrors).toEqual([]);
    });
  }

  test('shows the localized text without a row action for an unrelated coded 422', async ({
    page,
  }, testInfo) => {
    const unexpectedErrors = trackUnexpectedErrors(page);
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
      async (route) => {
        await route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 422,
            message: 'Destination location is not a staging tote.',
            code: 'WORKSHOP_PICK_DESTINATION_NOT_TOTE',
          }),
        });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByText(mockedOrder.order_number).first().click();
    await page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]').click();
    await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();
    await page
      .locator('[data-pick-drawer-header="true"]')
      .getByRole('button', { name: PICK.drawer.confirm, exact: true })
      .click();

    await expect(page.getByText(deErrorCode('WORKSHOP_PICK_DESTINATION_NOT_TOTE')).first()).toBeVisible();
    await expect(page.locator('[data-sonner-toast]').first()).toBeVisible();
    await page.waitForTimeout(400);
    await expect(page.getByRole('alert').filter({ hasText: PICK.drawer.useAvailable.slice(0, 3) })).toHaveCount(0);
    expect(unexpectedErrors).toEqual([]);
    await testInfo.attach('pick-coded-error-toast-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('locks the tote of an order that is already linked to one', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    const unexpectedErrors = trackUnexpectedErrors(page);
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}(\\?.*)?$`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...mockedOrder, stagingLocationId: 'loc-tote-001' }),
        });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByText(mockedOrder.order_number).first().click();

    const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
    await expect(dialog.getByTestId('pick-tote-assigned')).toHaveText(
      PICK.drawer.assignedTote.replace('{{tote}}', 'TOTE-001 - Staging Tote 001'),
    );
    await expect(dialog.locator('[role="combobox"]')).toHaveCount(0);
    expect(unexpectedErrors).toEqual([]);
    await testInfo.attach('pick-tote-locked-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('shows the tote mismatch text instead of the generic conflict text', async ({ page }, testInfo) => {
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    const unexpectedErrors = trackUnexpectedErrors(page);
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
      async (route) => {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 409,
            message: 'Workshop order is already linked to a different staging location',
            code: 'WORKSHOP_PICK_TOTE_MISMATCH',
          }),
        });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByText(mockedOrder.order_number).first().click();
    await page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]').click();
    await page.getByRole('option', { name: /TOTE-001 - Staging Tote 001/i }).click();
    await page
      .locator('[data-pick-drawer-header="true"]')
      .getByRole('button', { name: PICK.drawer.confirm, exact: true })
      .click();

    await expect(page.getByText(deErrorCode('WORKSHOP_PICK_TOTE_MISMATCH')).first()).toBeVisible();
    await expect(page.getByText(PICK.drawer.conflict)).toHaveCount(0);
    expect(unexpectedErrors).toEqual([]);
    await testInfo.attach('pick-tote-mismatch-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

test.describe('Parts pick without network (AUT-4083, mocked)', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('WHEN the network drops before confirming THEN the drawer says so and books once it is back', async ({
    page,
    context,
  }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    await mockPickQueueBaseRoutes(page);
    let bookings = 0;
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/ws-123/pick-parts'), (route) => {
      bookings += 1;
      return route.fulfill({ json: { success: true } });
    });
    await page.goto('/workshop/pick-list');
    await page.locator('[data-table-row="true"]').first().click();
    const drawer = page.getByRole('dialog');
    await drawer.getByRole('combobox').click();
    await page.getByRole('option', { name: /TOTE-001/ }).click();
    await expectScanFieldFocused(page);

    await context.setOffline(true);
    await drawer.getByRole('button', { name: PICK.drawer.confirm, exact: true }).click();

    await expect(drawer.getByText(PICK.drawer.waitingForNetwork)).toBeVisible();
    await expect(drawer.getByRole('button', { name: PICK.drawer.cancel, exact: true })).toBeInViewport();
    expect(bookings).toBe(0);
    await testInfo.attach('pick-waiting-for-network-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.keyboard.press('Escape');
    const question = page.getByRole('alertdialog', { name: PICK.drawer.leaveTitle });
    await expect(question).toBeVisible();
    await testInfo.attach('pick-waiting-leave-question-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
    await question.getByRole('button', { name: PICK.drawer.keepWaiting, exact: true }).click();
    await expect(question).toBeHidden();
    expect(bookings).toBe(0);

    await context.setOffline(false);
    await expect(page.getByText('WO-2026-0099 in Kiste TOTE-001 nachgebucht.')).toBeVisible();
    await expect(drawer).toBeHidden();
    expect(bookings).toBe(1);
    expect(flowErrors).toEqual({ consoleErrors: [], failedResponses: [] });
  });
});

test.describe('Parts pick queue on a tablet (AUT-4102, mocked)', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true });

  /** Boxes of header and toolbar controls that cover each other. */
  async function overlappingControls(page: Page): Promise<string[]> {
    return page.getByRole('main').evaluate((main) => {
      const controls = [...main.querySelectorAll('h1, [data-testid="data-table-toolbar"] :is(input, button), a[href]')]
        .map((element) => ({ name: element.textContent || element.getAttribute('placeholder') || element.getAttribute('aria-label'), box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 1 && box.height > 1);
      return controls.flatMap((a, index) =>
        controls
          .slice(index + 1)
          .filter((b) => a.box.left < b.box.right - 1 && b.box.left < a.box.right - 1 && a.box.top < b.box.bottom - 1 && b.box.top < a.box.bottom - 1)
          .map((b) => `${a.name} / ${b.name}`),
      );
    });
  }

  test('WHEN the list opens on a tablet THEN nothing overlaps, the search is wide and the main values are in view', async ({ page }, testInfo) => {
    const flowErrors = collectWorkshopFlowErrors(page);
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    const order = {
      ...mockedOrder,
      mechanic_name: 'Maximilian Mechaniker',
      scheduled_start_at: mockedOrder.createdAt,
      vehicle: { ...mockedOrder.vehicle, plate: 'W-12345AB' },
    };
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/pick-list'), (route) => route.fulfill({ json: createMockPickListResponse([order]) }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/part-requests'), (route) =>
      route.fulfill({
        json: {
          data: [{ lineItemId: 'li-req-1', orderId: 'ws-123', orderNumber: 'WO-2026-0099', itemNo: 'X-1', description: 'Bremsbelag', qty: 1, mechanicName: 'Max', requestedAt: mockedOrder.createdAt }],
        },
      }),
    );
    await page.goto('/workshop/pick-list');

    await expect(page.getByRole('link', { name: 'Anforderungen (1)' })).toBeVisible();
    const card = page.locator('[data-table-row="true"]');
    for (const width of [700, 1024, 768]) {
      await page.setViewportSize({ width, height: 1024 });
      // Order, plate, mechanic, time and progress are in view without sideways scrolling.
      for (const value of ['WO-2026-0099', 'W-12345AB', 'Maximilian Mechaniker', '1 / 1']) {
        await expect(card.getByText(value, { exact: true })).toBeInViewport({ ratio: 1 });
      }
      await expect(card.locator(`[data-label="${PICK.queue.columns.neededFrom}"]`)).toBeInViewport({ ratio: 1 });
      await expect.poll(() => overlappingControls(page), `overlap at ${width}px`).toEqual([]);
      const title = page.getByRole('heading', { name: PICK.queue.title, exact: true });
      await expect.poll(() => title.evaluate((node) => node.scrollWidth - node.clientWidth), `title clipped at ${width}px`).toBeLessThanOrEqual(0);
      const search = page.getByPlaceholder(PICK.queue.searchPlaceholder);
      await expect.poll(async () => Math.round((await search.boundingBox())?.width ?? 0), `search at ${width}px`).toBeGreaterThanOrEqual(240);
    }
    await testInfo.attach('pick-queue-tablet-de-768', { body: await page.screenshot(), contentType: 'image/png' });
    expect(flowErrors).toEqual([]);
  });
});
