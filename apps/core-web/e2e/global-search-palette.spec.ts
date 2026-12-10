import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import {
  createMockCustomerDetailResponse,
  createMockListResponse,
  createMockStockTransfer,
  createMockWorkshopOrder,
} from './utils/mock-factories';

/**
 * The Cmd+K palette answers from one POST /api/search/stream. The API is mocked; the session is the
 * e2e ADMIN (user e2e-test-user, tenant e2e-tenant-id).
 */

const PLACEHOLDER = 'Teile, Kunden, Fahrzeuge, Aufträge…';

const SEARCH_RESPONSE = {
  groups: [
    {
      type: 'customer',
      results: [
        { type: 'customer', id: 'c0000000-0000-4000-8000-000000000001', title: 'Erika Musterfrau', subtitle: 'erika@example.at', href: '/customers/c0000000-0000-4000-8000-000000000001', score: 1 },
      ],
    },
    {
      type: 'vehicle',
      results: [
        { type: 'vehicle', id: 'e0000000-0000-4000-8000-000000000002', title: 'W-MUS1', subtitle: '2021 VW Golf', href: '/vehicles/e0000000-0000-4000-8000-000000000002', score: 0.8 },
      ],
    },
    { type: 'stock_vehicle', results: [], error: 'unavailable' },
    {
      type: 'tyre_set',
      results: [
        {
          type: 'tyre_set',
          id: 'd0000000-0000-4000-8000-000000000005',
          title: 'Winterräder T-1130QA',
          subtitle: 'IN_STORAGE · R1 · A3 · Musterfrau',
          href: '/workshop/tyre-storage/d0000000-0000-4000-8000-000000000005',
          score: 1,
          siteId: 'a0000000-0000-4000-8000-000000000009',
        },
      ],
    },
    {
      type: 'workshop_order',
      results: [
        { type: 'workshop_order', id: 'f0000000-0000-4000-8000-000000000003', title: 'WO-2026-0042', subtitle: 'Musterfrau', href: '/workshop/orders/f0000000-0000-4000-8000-000000000003', score: 0.5, siteId: 'a0000000-0000-4000-8000-000000000009' },
      ],
    },
    {
      type: 'invoice',
      results: [
        { type: 'invoice', id: 'b0000000-0000-4000-8000-000000000004', title: 'RE-2026-0012', subtitle: 'Musterfrau', href: '/sales/invoices/b0000000-0000-4000-8000-000000000004', score: 0.5, siteId: 'a0000000-0000-4000-8000-000000000009' },
      ],
    },
  ],
};

const CASES = [
  { name: 'customer', result: 'Erika Musterfrau', url: /\/customers\/c0000000-0000-4000-8000-000000000001$/ },
  { name: 'vehicle', result: 'W-MUS1', url: /\/vehicles\/e0000000-0000-4000-8000-000000000002$/ },
  { name: 'tyre set', result: 'Winterräder T-1130QA', url: /\/workshop\/tyre-storage\/d0000000-0000-4000-8000-000000000005$/ },
  { name: 'workshop order', result: 'WO-2026-0042', url: /\/workshop\/orders\/f0000000-0000-4000-8000-000000000003/ },
  { name: 'invoice', result: 'RE-2026-0012', url: /\/sales\/invoices\/b0000000-0000-4000-8000-000000000004/ },
];

type SearchRequest = { q: string; types?: string };

async function mockSearch(
  page: Page,
  requests: SearchRequest[] = [],
  groupsFor = async (_query: SearchRequest) => SEARCH_RESPONSE.groups,
) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), async (route) => {
    const query = route.request().postDataJSON() as SearchRequest;
    requests.push(query);
    const groups = await groupsFor(query);
    return route.fulfill({
      status: 200,
      contentType: 'application/x-ndjson',
      body: groups.map((group) => `${JSON.stringify(group)}\n`).join(''),
    });
  });
}

/** Console errors, page errors, failed API requests and search responses >= 400 of the flow. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && !message.text().startsWith('Failed to load resource') && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('requestfailed', (request) => request.url().includes('/api/') && errors.push(`${request.method()} ${request.url()}`));
  page.on('response', (response) => response.status() >= 400 && response.url().includes('/api/search') && errors.push(`${response.status()} ${response.url()}`));
  return errors;
}

async function openPalette(page: Page) {
  // The sidebar trigger is part of the shell on both desktop and mobile.
  await expect(page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.getByPlaceholder(PLACEHOLDER);
  await expect(input).toBeVisible();
  return input;
}

test.describe('AUT-663: global search palette', () => {
  for (const { name, result, url } of CASES) {
    test(`finds and opens a ${name}`, async ({ page }) => {
      const requests: SearchRequest[] = [];
      await mockSearch(page, requests);
      await page.goto('/dashboard');

      const input = await openPalette(page);
      await input.fill('muster');
      await page.getByRole('option', { name: new RegExp(result) }).click();

      await expect(page).toHaveURL(url);
      expect(requests).toHaveLength(1);
      expect(requests[0].q).toBe('muster');
    });
  }

  test('keeps the other groups when one group is unavailable and badges other-site hits', async ({ page }) => {
    await mockSearch(page);
    await page.goto('/dashboard');

    const input = await openPalette(page);
    await input.fill('muster');

    await expect(page.getByText('Diese Ergebnisse sind vorübergehend nicht verfügbar.')).toBeVisible();
    await expect(page.getByRole('option', { name: /Erika Musterfrau/ })).toBeVisible();
    await expect(page.getByRole('option', { name: /WO-2026-0042.*Anderer Standort/ })).toBeVisible();
  });

  test('WHEN +43 664 1234567 is typed THEN the request keeps the plus and the customer is shown without errors', async ({ page }, testInfo) => {
    const requests: SearchRequest[] = [];
    const errors: string[] = [];
    page.on('console', (message) => message.type() === 'error' && !message.text().startsWith('Failed to load resource') && errors.push(message.text()));
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('requestfailed', (request) => request.url().includes('/api/') && errors.push(`${request.method()} ${request.url()}`));
    page.on('response', (response) => response.status() >= 400 && response.url().includes('/api/search') && !response.url().includes('capped-count') && errors.push(`${response.status()} ${response.url()}`));
    await mockSearch(page, requests, async () => [SEARCH_RESPONSE.groups[0]]);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/dashboard');

    const input = await openPalette(page);
    await input.fill('+43 664 1234567');

    await expect(page.getByRole('option', { name: /Erika Musterfrau/ })).toBeVisible();
    await expect(input).toHaveValue('+43 664 1234567');
    expect(requests).toHaveLength(1);
    expect(requests[0].q).toBe('+43 664 1234567');
    expect(errors).toEqual([]);
    await testInfo.attach('global-search-plus-phone-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('sends a prefix as the types filter', async ({ page }) => {
    const requests: SearchRequest[] = [];
    await mockSearch(page, requests);
    await page.goto('/dashboard');

    const input = await openPalette(page);
    await input.fill('r:RE-2026');

    await expect(page.getByRole('option', { name: /RE-2026-0012/ })).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual({ q: 'RE-2026', types: 'invoice' });
  });

  for (const width of [1440, 375]) {
    test(`hides loading while typing at ${width}px`, async ({ page }, testInfo) => {
      const requests: SearchRequest[] = [];
      await mockSearch(page, requests);
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/dashboard');
      const input = await openPalette(page);
      await page.clock.install();
      await page.clock.pauseAt(new Date(Date.now() + 1000));

      await input.pressSequentially('W-1130QA');
      await page.clock.runFor(250);

      await expect(input).toHaveValue('W-1130QA');
      await expect(page.getByRole('status', { name: 'Laden…' })).toHaveCount(0);
      expect(requests).toEqual([]);
      await expect(input).toBeInViewport();
      await testInfo.attach(`search-debouncing-${width}`, {
        body: await page.screenshot(), contentType: 'image/png',
      });
    });

    test(`keeps the previous result while a new query loads at ${width}px`, async ({ page }, testInfo) => {
      const release = Promise.withResolvers<void>();
      await mockSearch(page, [], async ({ q }) => {
        if (q === 'muster') return SEARCH_RESPONSE.groups.slice(0, 1);
        await release.promise;
        return SEARCH_RESPONSE.groups.slice(1, 2);
      });
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/dashboard');
      const input = await openPalette(page);
      const previous = page.getByRole('option', { name: /Erika Musterfrau/ });
      await input.fill('muster');
      await expect(previous).toBeVisible();

      const started = page.waitForRequest((req) => new URL(req.url()).pathname === '/api/search/stream');
      try {
        await input.fill('W-MUS1');
        await started;
        await expect(page.getByRole('status', { name: 'Laden…' })).toBeVisible();
        await expect(previous).toBeInViewport();
        await testInfo.attach(`search-previous-results-${width}`, {
          body: await page.screenshot(), contentType: 'image/png',
        });
      } finally {
        release.resolve();
      }

      await expect(page.getByRole('option', { name: /W-MUS1/ })).toBeVisible();
      await expect(previous).toHaveCount(0);
    });
  }

  test.describe('AUT-2257: type-ahead on the first open after a page load', () => {
    const orderId = 'f0000000-0000-4000-8000-000000000003';
    const ROUTES = [
      { name: 'dashboard', path: '/dashboard' },
      { name: 'customers', path: '/customers' },
      { name: 'work order', path: `/workshop/orders/${orderId}` },
    ];

    async function slowSearchChunk(page: Page) {
      // Hold the lazy chunk back so keystrokes arrive before the palette input exists.
      await page.route(/GlobalSearch/, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await route.continue();
      });
    }

    for (const { name, path } of ROUTES) {
      for (const width of [1280, 375]) {
        test(`keeps text typed right after Ctrl+K on ${name} at ${width}px`, async ({ page }, testInfo) => {
          const requests: SearchRequest[] = [];
          await mockSearch(page, requests);
          if (name === 'work order') {
            await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), (route) =>
              route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockWorkshopOrder({ id: orderId })) }),
            );
          }
          await page.setViewportSize({ width, height: 812 });
          await slowSearchChunk(page);
          await page.goto(path);
          await expect(page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' })).toBeVisible();
          await page.keyboard.press('ControlOrMeta+k');
          await page.keyboard.type('qa');

          const input = page.getByPlaceholder(PLACEHOLDER);
          await expect(input).toBeVisible({ timeout: 15_000 });
          await expect(input).toHaveValue('qa');
          await expect(input).toBeFocused();
          await expect(page.getByRole('option', { name: /Erika Musterfrau/ })).toBeVisible();
          expect(requests.map((request) => request.q)).toContain('qa');
          await testInfo.attach(`search-type-ahead-${name.replace(' ', '-')}-${width}`, {
            body: await page.screenshot(), contentType: 'image/png',
          });
        });
      }
    }

    for (const width of [1280, 375]) {
    test(`still types into a warm palette and reopens it at ${width}px`, async ({ page }, testInfo) => {
      await mockSearch(page);
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/dashboard');
      const input = await openPalette(page);
      await input.fill('first');
      await page.keyboard.press('Escape');
      await expect(input).toHaveCount(0);

      await page.waitForTimeout(1000);
      await page.keyboard.press('ControlOrMeta+k');
      await page.keyboard.type('qa');
      const reopened = page.getByPlaceholder(PLACEHOLDER);
      await expect(reopened).toHaveValue('qa');
      await testInfo.attach(`search-type-ahead-warm-reopen-${width}`, {
        body: await page.screenshot(), contentType: 'image/png',
      });
    });
    }
  });

  test.describe('AUT-692: context actions from the action registry', () => {
    const orderId = 'f0000000-0000-4000-8000-000000000003';
    const customerId = 'c0000000-0000-4000-8000-000000000001';
    const vehicleId = 'e0000000-0000-4000-8000-000000000002';

    async function mockWorkOrderDetail(page: Page) {
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            createMockWorkshopOrder({
              id: orderId,
              order_number: 'WO-2026-0042',
              status: 'INTAKE',
            }),
          ),
        }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/estimates`), (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"n/a"}' }),
      );
    }

    test('runs a workshop order registry action from the palette', async ({ page }) => {
      await mockSearch(page);
      await mockWorkOrderDetail(page);
      await page.goto(`/workshop/orders/${orderId}`);

      await openPalette(page);
      await expect(page.getByText('Aktueller Datensatz')).toBeVisible();
      await page.getByRole('option', { name: /Fahrzeugannahme/ }).click();

      await expect(page).toHaveURL(new RegExp(`/workshop/orders/${orderId}/check-in$`));
    });

    test('opens intake prefilled from a customer detail page', async ({ page }) => {
      await mockSearch(page);
      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customerId}/communication-preferences`), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            customer_id: customerId,
            controller_legal_entity_id: 'ctrl-1',
            controller_legal_entity_name: 'Demo Workshop GmbH',
            revision: 0,
            processing_status: 'ACTIVE',
            preferences: [],
          }),
        }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customerId}/communication-history`), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [], meta: { total: 0, page: 1, pageSize: 25, pageCount: 1 } }),
        }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customerId}`), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            createMockCustomerDetailResponse({
              id: customerId,
              first_name: 'Erika',
              last_name: 'Musterfrau',
            }),
          ),
        }),
      );
      await page.goto(`/customers/${customerId}`);

      const input = await openPalette(page);
      await input.fill('Werkstatt');
      await page.getByRole('option', { name: /Werkstattauftrag anlegen/ }).click();

      await expect(page).toHaveURL(
        new RegExp(`/workshop/intake\\?customerId=${customerId}`),
      );
    });

    test('opens the existing vehicle edit dialog from Cmd+K', async ({ page }, testInfo) => {
      await mockSearch(page);
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicleId}/parties`), (route) =>
        route.fulfill({ json: { data: [] } }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicleId}`), (route) =>
        route.fulfill({ json: { id: vehicleId, year: 2021, make: 'VW', model: 'Golf', plate: 'W-MUS1' } }),
      );
      await page.goto(`/vehicles/${vehicleId}`);
      await expect(page.getByRole('heading', { name: '2021 VW Golf' })).toBeVisible();

      await openPalette(page);
      await page.getByRole('option', { name: /Fahrzeug bearbeiten/ }).click();

      const title = page.getByRole('heading', { name: 'Fahrzeug bearbeiten' });
      await expect(title).toBeVisible();
      await testInfo.attach('vehicle-edit-from-palette-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(title).toBeVisible();
      await testInfo.attach('vehicle-edit-from-palette-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('opens intake prefilled from a vehicle detail page', async ({ page }) => {
      await mockSearch(page);
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicleId}/parties`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicleId}`), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: vehicleId,
            year: 2021,
            make: 'VW',
            model: 'Golf',
            plate: 'W-MUS1',
            customer: {
              id: customerId,
              first_name: 'Erika',
              last_name: 'Musterfrau',
              type: 'PERSON',
            },
          }),
        }),
      );
      await page.goto(`/vehicles/${vehicleId}`);

      const input = await openPalette(page);
      await input.fill('Werkstatt');
      await page.getByRole('option', { name: /Werkstattauftrag anlegen/ }).click();

      await expect(page).toHaveURL(
        new RegExp(`/workshop/intake\\?vehicleId=${vehicleId}&customerId=${customerId}`),
      );
    });
  });

  test('AUT-1120: selects a tyre-set hit in Cmd+K and opens the detail route at 1280px and 375px', async ({ page }, testInfo) => {
    const tyreSetId = 'd0000000-0000-4000-8000-000000000005';
    await mockSearch(page, [], async () => [SEARCH_RESPONSE.groups[3]]);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/${tyreSetId}`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: tyreSetId,
          customerId: 'c0000000-0000-4000-8000-000000000001',
          vehicleId: 'e0000000-0000-4000-8000-000000000002',
          siteId: 'a0000000-0000-4000-8000-000000000009',
          locationId: 'loc-1',
          locationCode: 'R1',
          label: 'Winterräder T-1130QA',
          season: 'WINTER',
          tyreCount: 4,
          rimType: 'ALLOY',
          brand: 'Continental',
          model: 'WinterContact TS 870',
          dimension: '205/55 R16',
          dotCodes: ['4224'],
          treadDepthMm: null,
          conditionNotes: null,
          status: 'IN_STORAGE',
          storedSince: '2026-10-15T09:00:00.000Z',
          plannedSwapOn: '2026-04-15',
          binLabel: 'A3',
          events: [],
          latestMeasurement: null,
          customerName: 'Erika Musterfrau',
          vehiclePlate: 'W-1130QA',
          customerPhone: null,
          customerEmail: null,
        }),
      }),
    );
    await page.setViewportSize({ width: 1280, height: 812 });
    await page.goto('/dashboard');

    const input = await openPalette(page);
    await input.fill('W-1130QA');

    const option = page.getByRole('option', { name: /Winterräder T-1130QA/ });
    await expect(page.getByText('Reifensätze')).toBeVisible();
    await expect(option).toBeVisible();
    await expect(option.getByText('Eingelagert · R1 · A3 · Musterfrau')).toBeVisible();
    await expect(option).toBeInViewport();
    await testInfo.attach('tyre-set-palette-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(option).toBeVisible();
    await expect(option).toBeInViewport();
    await testInfo.attach('tyre-set-palette-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 1280, height: 812 });
    await option.click();
    await expect(page).toHaveURL(new RegExp(`/workshop/tyre-storage/${tyreSetId}$`));

    const detailHeading = page.getByRole('heading', { name: 'Winterräder T-1130QA' });
    await expect(detailHeading).toBeVisible();
    await expect(page.getByText('Erika Musterfrau · W-1130QA')).toBeVisible();
    await expect(page.getByText('Eingelagert', { exact: true })).toBeVisible();
    await expect(detailHeading).toBeInViewport();
    await testInfo.attach('tyre-set-detail-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(detailHeading).toBeVisible();
    await expect(detailHeading).toBeInViewport();
    await testInfo.attach('tyre-set-detail-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  // AUT-1163: the palette opened with focus on the close X, so the first keystrokes never reached the input.
  test('AUT-1199: WHEN Cmd+K searches TS-000042 THEN the tyre set is the hit with its number', async ({ page }, testInfo) => {
    const requests: SearchRequest[] = []
    const tyreGroup = {
      ...SEARCH_RESPONSE.groups[3],
      results: [{ ...SEARCH_RESPONSE.groups[3].results[0], subtitle: 'TS-000042 · IN_STORAGE · R1 · A3 · Musterfrau' }],
    }
    await mockSearch(page, requests, async () => [tyreGroup])
    await page.goto('/dashboard')

    const input = await openPalette(page)
    await input.fill('TS-000042')
    const option = page.getByRole('option', { name: /Winterräder T-1130QA/ })
    await expect(option).toBeVisible()
    await expect(option.getByText('TS-000042 · Eingelagert · R1 · A3 · Musterfrau')).toBeVisible()
    expect(requests.at(-1)?.q).toBe('TS-000042')

    for (const [width, height] of [[1280, 812], [375, 812]] as const) {
      await page.setViewportSize({ width, height })
      await expect(option).toBeInViewport()
      await testInfo.attach(`tyre-set-number-palette-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    }
  })

  test('AUT-1685: WHEN Cmd+K searches TR-2026-0006 THEN the transfer hit opens its detail', async ({ page }, testInfo) => {
    const requests: SearchRequest[] = []
    const id = 'a0000000-0000-4000-8000-0000000000a6'
    const errors = collectErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${id}`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockStockTransfer({ id, transferNumber: 'TR-2026-0006', fromSiteName: 'Wien', toSiteName: 'Graz' })),
      }),
    )
    await mockSearch(page, requests, async () => [
      {
        type: 'stock_transfer',
        results: [
          { type: 'stock_transfer', id, title: 'TR-2026-0006', subtitle: 'REQUESTED · Wien → Graz', href: `/stock-transfers/${id}`, score: 1 },
        ],
      },
    ])
    await page.goto('/dashboard')

    const input = await openPalette(page)
    await input.fill('TR-2026-0006')
    const option = page.getByRole('option', { name: /TR-2026-0006/ })
    await expect(option.getByText('Angefragt · Wien → Graz')).toBeVisible()
    expect(requests.at(-1)?.q).toBe('TR-2026-0006')
    for (const [width, height] of [[1280, 812], [375, 812]] as const) {
      await page.setViewportSize({ width, height })
      await expect(option).toBeInViewport()
      await testInfo.attach(`stock-transfer-hit-palette-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    }
    await input.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/stock-transfers/${id}$`))
    await expect(page.getByText('TR-2026-0006').first()).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('stock-transfer-detail-after-palette-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-1685: WHEN Cmd+K searches "Umlager" on the dashboard THEN "Neue Umlagerung" opens the create dialog', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await mockSearch(page, [], async () => [])
    await page.goto('/dashboard')

    const input = await openPalette(page)
    await input.fill('Umlager')
    const action = page.getByRole('option', { name: /Neue Umlagerung/ })
    await expect(action).toBeVisible()
    await testInfo.attach('new-stock-transfer-action-palette-de-dashboard', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await action.click()
    await expect(page).toHaveURL(/\/stock-transfers\?action=stockTransfer\.create/)
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('keeps typed text in the input and filters the results', async ({ page }, testInfo) => {
    const requests: SearchRequest[] = [];
    await mockSearch(page, requests, async ({ q }) => {
      const results = [
        { id: 'c0000000-0000-4000-8000-00000000000a', title: 'Anna Huber' },
        { id: 'c0000000-0000-4000-8000-00000000000b', title: 'Josef Bauer' },
      ]
        .filter((row) => row.title.toLowerCase().includes(q.toLowerCase()))
        .map((row) => ({ ...row, type: 'customer', subtitle: '', href: `/customers/${row.id}`, score: 1 }));
      return [{ type: 'customer', results }];
    });
    await page.goto('/dashboard');

    const input = await openPalette(page);
    await expect(input, 'the palette must open with its input focused').toBeFocused();
    await page.keyboard.type('Huber');

    await expect(input).toHaveValue('Huber');
    await expect(page.getByRole('option', { name: /Anna Huber/ })).toBeVisible();
    expect(requests.at(-1)?.q).toBe('Huber');
    await expect(page.getByRole('option', { name: /Josef Bauer/ })).toHaveCount(0);
    await expect(input).toBeInViewport();
    await testInfo.attach('aut-1163-global-search-focus-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('Huber');
    await expect(input).toBeInViewport();
    await testInfo.attach('aut-1163-global-search-focus-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  // AUT-1163: Escape then Ctrl+K reopened only on the third press; one press must always be enough.
  for (const route of ['/dashboard', '/customers', '/workshop/board', '/inventory', '/settings']) {
    test(`reopens on the first Ctrl+K after Escape from ${route}`, async ({ page }, testInfo) => {
      await mockSearch(page);
      await page.goto(route);

      await openPalette(page);
      await page.keyboard.press('Escape');
      await expect(page.getByPlaceholder(PLACEHOLDER)).toBeHidden();

      await page.keyboard.press('ControlOrMeta+k');
      const input = page.getByPlaceholder(PLACEHOLDER);
      await expect(input, `${route}: one Ctrl+K must open the palette`).toBeVisible();
      await expect(input, `${route}: focus must land in the input`).toBeFocused();

      await page.setViewportSize({ width: 1280, height: 812 });
      await input.pressSequentially('Huber');
      await expect(input).toHaveValue('Huber');
      await expect(input).toBeFocused();
      await expect(input).toBeInViewport();
      const slug = route.slice(1).replaceAll('/', '-');
      await testInfo.attach(`aut-1163-global-search-reopen-${slug}-de-1280`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.setViewportSize({ width: 375, height: 812 });
      await expect(input, `${route}: one Ctrl+K stays open at 375`).toBeVisible();
      await expect(input).toBeFocused();
      await expect(input).toHaveValue('Huber');
      await expect(input).toBeInViewport();
      await testInfo.attach(`aut-1163-global-search-reopen-${slug}-de-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('lists a recently opened item after a reload', async ({ page }) => {
    await mockSearch(page);
    await page.goto('/dashboard');

    const input = await openPalette(page);
    await input.fill('muster');
    await page.getByRole('option', { name: /Erika Musterfrau/ }).click();
    await expect(page).toHaveURL(new RegExp('/customers/'));

    await page.reload();
    await openPalette(page);

    await expect(page.getByText('Zuletzt geöffnet')).toBeVisible();
    await expect(page.getByRole('option', { name: /Erika Musterfrau/ })).toBeVisible();
  });

  const MUSTERMANN = {
    type: 'customer',
    id: 'c0000000-0000-4000-8000-000000000010',
    title: 'Max Mustermann',
    subtitle: 'max@example.at',
    href: '/customers/c0000000-0000-4000-8000-000000000010',
    score: 0.3,
    fuzzy: true,
  };

  for (const width of [1440, 375]) {
    test(`AUT-1248: typo lists the customer under "Meinten Sie …" at ${width}px`, async ({ page }, testInfo) => {
      await mockSearch(page, [], async () => [{ type: 'customer', results: [MUSTERMANN] }]);
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/dashboard');

      const input = await openPalette(page);
      await input.fill('Musterman');

      const group = page.getByTestId('global-search-did-you-mean');
      await expect(group.getByText('Meinten Sie …')).toBeVisible();
      await expect(group.getByRole('option', { name: /Max Mustermann/ })).toBeVisible();
      await expect(page.getByText(/Keine Teile, Kunden/)).toHaveCount(0);
      await testInfo.attach(`aut-1248-did-you-mean-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await group.getByRole('option', { name: /Max Mustermann/ }).click();
      await expect(page).toHaveURL(/\/customers\/c0000000-0000-4000-8000-000000000010$/);
    });
  }

  test('AUT-1248: exact hits stay in their group and no "Meinten Sie …" group appears', async ({ page }, testInfo) => {
    await mockSearch(page);
    await page.goto('/dashboard');

    const input = await openPalette(page);
    await input.fill('muster');

    await expect(page.getByRole('option', { name: /Erika Musterfrau/ })).toBeVisible();
    await expect(page.getByTestId('global-search-did-you-mean')).toHaveCount(0);
    await testInfo.attach('aut-1248-exact-hits-no-did-you-mean-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-1248: no hit at all keeps the empty hint', async ({ page }, testInfo) => {
    await mockSearch(page, [], async () => []);
    await page.goto('/dashboard');

    const input = await openPalette(page);
    await input.fill('zzzzqq');

    await expect(page.getByText(/Keine Teile, Kunden, Fahrzeuge/)).toBeVisible();
    await expect(page.getByTestId('global-search-did-you-mean')).toHaveCount(0);
    await testInfo.attach('aut-1248-empty-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

test.describe('AUT-1798: campaign codes and synonyms in the palette', () => {
  const CODE_GROUP = {
    type: 'vehicle_notice',
    results: [
      {
        type: 'vehicle_notice',
        id: 'UIA-RC-77',
        title: 'UIA-RC-77',
        subtitle: 'RECALL · Airbag',
        href: '/vehicles/open-campaigns?code=UIA-RC-77',
        score: 1,
      },
    ],
  };

  async function mockOpenCampaigns(page: Page) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], total: 0, page: 1, limit: 25 }),
      }),
    );
  }

  test('WHEN "uia-rc-77" is typed THEN the code is a hit and opens the list filtered on it', async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await mockSearch(page, [], async () => [CODE_GROUP]);
    await mockOpenCampaigns(page);
    await page.goto('/dashboard');

    const input = await openPalette(page);
    await input.fill('uia-rc-77');
    const hit = page.getByRole('option', { name: /UIA-RC-77.*Rückruf · Airbag/ });
    await expect(hit).toBeVisible();
    await testInfo.attach('palette-campaign-code-hit-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await hit.click();
    await expect(page).toHaveURL(/\/vehicles\/open-campaigns\?code=UIA-RC-77$/);
    await expect(page.getByLabel('Aktionscode')).toHaveValue('UIA-RC-77');
    await testInfo.attach('open-campaigns-code-filtered-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });

  for (const term of ['Rückruf', 'Kampagne']) {
    test(`WHEN "${term}" is typed THEN the menu entry "Offene Aktionen" is offered and opens`, async ({ page }, testInfo) => {
      const errors = collectErrors(page);
      await mockSearch(page, [], async () => []);
      await mockOpenCampaigns(page);
      await page.goto('/dashboard');

      const input = await openPalette(page);
      await input.fill(term);
      const entry = page.getByRole('option', { name: /Offene Aktionen/ });
      await expect(entry).toBeVisible();
      await testInfo.attach(`palette-synonym-${term.toLowerCase().replace('ü', 'ue')}-de-1280`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await entry.click();
      await expect(page).toHaveURL(/\/vehicles\/open-campaigns$/);
      expect(errors).toEqual([]);
    });
  }
});
