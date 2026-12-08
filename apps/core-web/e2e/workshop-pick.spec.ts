import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_COMMON } from './helpers/de-common';
import { DE_WORKSHOP } from './helpers/de-workshop';
import { deErrorCode } from './helpers/de-errors';
import { DE_SETTINGS } from './helpers/de-settings';
import { mockSettingsBootstrap } from './helpers/settings-bootstrap';
import { trackFlowErrors } from './helpers/flow-errors';

const PICK = DE_WORKSHOP.pick;
import {
  createMockListResponse,
  createMockStorageLocation,
  createMockWorkshopOrder,
} from './utils/mock-factories';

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

async function mockQueueOrders(page: Page, orders: unknown[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse(orders as never[])),
    });
  });
}

/** One fully staged order plus one order with a staged and an open line. */
async function mockMixedQueue(page: Page) {
  await mockQueueOrders(page, [
    createMockWorkshopOrder({
      id: 'ws-done',
      order_number: 'WO-2026-0003',
      status: 'IN_PROGRESS',
      tasks: pickTask([pickPart('l-done', 'BP-1014-ZF', 'STAGED')]),
    }),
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

async function mockPickQueueBaseRoutes(page: Page, orderId = 'ws-123', pickedQty?: number) {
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

  await page.route(new RegExp(`.*/api/workshop/orders/${orderId}/pick-availability(\\?.*)?$`), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        lines: [{ workshopTaskLineItemId: 'line-1', remaining: '2', shortage: '0' }],
      }),
    });
  });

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
  test('should reach the parts pick queue from the orders header with the keyboard', async ({
    page,
  }) => {
    await mockPickQueueBaseRoutes(page);

    await page.goto('/workshop/orders');
    await page.waitForLoadState('networkidle');
    const pickQueueButton = page.getByRole('button', { name: PICK.queue.title, exact: true });
    await pickQueueButton.focus();
    await expect(page.getByRole('tooltip')).toHaveText(DE_WORKSHOP.orders.list.partsPickHint);

    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/\/workshop\/pick-list$/);
    await expect(page.getByRole('heading', { name: PICK.queue.title, exact: true })).toBeVisible();
    await expect(page.getByPlaceholder(PICK.queue.searchPlaceholder)).toBeVisible();
  });
});

test.describe('Parts pick queue — Blueprint Validation (mocked)', () => {
  test('renders pick queue rows as cards at 375px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockPickQueueBaseRoutes(page)
    await page.goto('/workshop/pick-list')

    await expect(page.locator('[data-table-list="true"]')).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)

    const row = page.locator('[data-table-row="true"]').first()
    await expect(row.getByText('John Doe', { exact: true })).toBeVisible()
    await expect(row.getByText('2020 Skoda Octavia', { exact: true })).toBeVisible()
    await expect(row.getByText('Annahme', { exact: true })).toBeVisible()
    await expect(row.getByText('WO-2026-0099', { exact: true })).toBeVisible()
  })

  test('hides fully picked orders from the queue at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockMixedQueue(page);

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');

    const rows = page.locator('[data-table-row="true"]');
    await expect(rows).toHaveCount(1);
    await expect(rows.first().getByText('WO-2026-0004', { exact: true })).toBeVisible();
    await expect(page.getByText('WO-2026-0003', { exact: true })).toHaveCount(0);
    await testInfo.attach('pick-queue-only-open-orders-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('counts only open lines in the queue row at desktop width', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockMixedQueue(page);

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');

    // WO-2026-0004 has one STAGED line (qty 2) and one PENDING_PICK line (qty 2): only the open one counts.
    const row = page.getByRole('row').filter({ hasText: 'WO-2026-0004' });
    await expect(row).toHaveCount(1);
    const cells = row.getByRole('cell');
    await expect(cells.nth(3)).toHaveText('1');
    await expect(cells.nth(4)).toHaveText('2');
    await testInfo.attach('pick-queue-open-line-counts-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('shows an empty queue when every order is fully picked at 375px', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockQueueOrders(page, [
      createMockWorkshopOrder({
        id: 'ws-done',
        order_number: 'WO-2026-0003',
        status: 'IN_PROGRESS',
        tasks: pickTask([pickPart('l-done', 'BP-1014-ZF', 'CONSUMED')]),
      }),
    ]);

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('heading', { name: PICK.queue.title, exact: true })).toBeVisible();
    await expect(page.locator('[data-table-row="true"]')).toHaveCount(0);
    await expect(page.getByText('WO-2026-0003', { exact: true })).toHaveCount(0);
    await testInfo.attach('pick-queue-empty-all-picked-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('should prefill required quantities and restore defaults via Pick All', async ({ page }) => {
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
            transferGroupId: 'WO-PICK-MOCK-1',
            movedLines: [
              {
                workshopTaskLineItemId: 'line-1',
                movedQuantity: 2,
                allocations: [
                  {
                    sourceLocationId: 'loc-bin-001',
                    quantity: 2,
                    referenceId: 'WO-PICK-MOCK-1:line-1:1',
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

    await expect(page.getByRole('cell', { name: mockedOrder.order_number }).first()).toBeVisible();
    await page.getByRole('cell', { name: mockedOrder.order_number }).first().click();

    const quantityInput = page.getByLabel(
      PICK.drawer.qtyAria.replace('{{description}}', 'Oil Filter').replace('{{itemNo}}', '06J-115-403-Q'),
    );
    await expect(quantityInput).toHaveValue('2');

    await quantityInput.fill('1');
    await page.getByRole('button', { name: PICK.drawer.pickAll, exact: true }).click();
    await expect(quantityInput).toHaveValue('2');

    await expect(
      page
        .locator('[data-pick-drawer-header="true"]')
        .getByRole('button', { name: PICK.drawer.confirm, exact: true }),
    ).toBeVisible();
  });

  // AUT-2041: partial pick shows picked/open and prefills only the open quantity.
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ] as const) {
    test(`prefills the open quantity after a partial pick at ${viewport.width}px`, async ({ page }, testInfo) => {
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

  test('shows a fully picked line greyed with a check and no input', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page, 'ws-123', 2);

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByText(mockedOrder.order_number).first().click();

    const dialog = page.getByRole('dialog', { name: PICK.drawer.title });
    await expect(dialog.locator('[data-line-done="true"]')).toBeVisible();
    await expect(dialog.getByRole('img', { name: PICK.drawer.linePicked })).toBeVisible();
    await expect(dialog.getByText(PICK.drawer.linePicked, { exact: true })).toHaveCount(0);
    await expect(dialog.locator('input[type="number"]')).toHaveCount(0);
    await expect(
      dialog
        .locator('[data-pick-drawer-header="true"]')
        .getByRole('button', { name: PICK.drawer.confirm, exact: true }),
    ).toBeDisabled();
    await testInfo.attach('pick-drawer-line-complete-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('should handle 409 conflict with refetch and submit normalized payload on retry', async ({ page }) => {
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
    await expect(link).toHaveAttribute('href', '/settings/locations');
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
            lines: [{ workshopTaskLineItemId: 'line-1', remaining: '2', shortage: '1' }],
          }),
        });
      },
    );

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByText(mockedOrder.order_number).first().click();

    const marker = page.getByTestId('pick-line-shortage');
    await expect(marker).toBeVisible();
    await expect(marker).toHaveText(PICK.drawer.shortage.replace('{{qty}}', '1'));
    await testInfo.attach('pick-drawer-line-shortage-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('preselects the free tote and marks the occupied one with its order at 375px', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/staging-totes(\\?.*)?$`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            totes: [
              { id: 'loc-tote-000', code: 'TOTE-000', name: 'Staging Tote 000', occupiedByOrderNumber: 'WO-2026-0004' },
              { id: 'loc-tote-001', code: 'TOTE-001', name: 'Staging Tote 001', occupiedByOrderNumber: null },
            ],
            suggestedLocationId: 'loc-tote-001',
          }),
        });
      },
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          createMockStorageLocation({ id: 'loc-tote-000', code: 'TOTE-000', name: 'Staging Tote 000', type: 'staging_tote' }),
          createMockStorageLocation({ id: 'loc-tote-001', code: 'TOTE-001', name: 'Staging Tote 001', type: 'staging_tote' }),
        ]),
      });
    });

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');
    await page.getByText(mockedOrder.order_number).first().click();

    const combobox = page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]');
    await expect(combobox).toContainText('TOTE-001 - Staging Tote 001');
    await combobox.click();
    await expect(page.getByTestId('pick-tote-occupied')).toHaveText(
      PICK.drawer.toteOccupied.replace('{{order}}', 'WO-2026-0004'),
    );
    await testInfo.attach('pick-drawer-tote-occupied-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });

  test('shows the occupying order when the backend refuses the tote at 375px', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);
    await page.route(
      new RegExp(`.*/api/workshop/orders/${mockedOrder.id}/pick-parts(\\?.*)?$`),
      async (route) => {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 'STAGING_TOTE_OCCUPIED',
            message: 'Staging tote is occupied by order WO-2026-0004.',
            orderNumber: 'WO-2026-0004',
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

    await expect(
      page.getByText(PICK.drawer.toteOccupiedError.replace('{{order}}', 'WO-2026-0004')),
    ).toBeVisible();
    await testInfo.attach('pick-drawer-tote-refused-de-375', {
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

  test('should disable confirm action while mutation is pending to prevent duplicate submits', async ({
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

  test('renders localized status label in the pick drawer header without overflow at 375px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { mockedOrder } = await mockPickQueueBaseRoutes(page);

    await page.goto('/workshop/pick-list');
    await page.waitForLoadState('networkidle');

    await page.getByText(mockedOrder.order_number).first().click();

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

  // AUT-1023: pick-line table must fit within 375px and 390px drawers with Komm.-Menge visible and >=44px tap target, without regressing desktop.
  for (const viewportWidth of [375, 390] as const) {
    test(`keeps pick-line table and quantity input visible without horizontal overflow at ${viewportWidth}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewportWidth, height: 812 });
      const { mockedOrder } = await mockPickQueueBaseRoutes(page);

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
  }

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

  test('shows the tote mismatch text instead of the generic conflict text', async ({ page }) => {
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
  });
});
