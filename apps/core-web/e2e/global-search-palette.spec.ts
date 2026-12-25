import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse, createMockInventoryCount, createMockStockTransfer, createMockWorkshopOrder } from './utils/mock-factories';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { trackRequests } from './utils/settled-requests';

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

/** What the dashboard cards load. Unmocked they get 502 and ask again a second later, just when the palette leaves the page. */
const DASHBOARD_ANSWERS: Record<string, unknown> = {
  '/api/dashboard-widgets': { data: [], defaultsOffered: true },
  '/api/vehicles/pickerl-due': { data: [], meta: { total: 0 } },
  '/api/vehicle-stock/gewaehrleistung-due': { data: [], meta: { total: 0 } },
  '/api/vehicle-stock/reports/stock-age': { data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } },
  '/api/reports/workshop-kpi-targets': null,
  '/api/reports/workshop-kpis': null,
  '/api/customers': { data: [], meta: { total: 0 } },
  '/api/vehicles': { data: [], meta: { total: 0 } },
  '/api/inventory': { data: [], meta: { total: 0 } },
  '/api/workshop/orders': { data: [], meta: { total: 0 } },
  '/api/workshop/resources': [],
};

async function mockDashboard(page: Page) {
  await ensureDefaultScopeContextHandshake(page);
  for (const [path, json] of Object.entries(DASHBOARD_ANSWERS)) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json }));
  }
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

  test.describe('AUT-2615: controlled pre-selection', () => {
    const cases = [
      { query: 'muster', slug: 'muster', title: /Erika Musterfrau/, groups: [0, 1], url: /\/customers\/c0000000-0000-4000-8000-000000000001$/ },
      { query: 'Max', slug: 'max', title: /Erika Musterfrau/, groups: [0], url: /\/customers\/c0000000-0000-4000-8000-000000000001$/ },
      { query: 'WO-2026', slug: 'wo-2026', title: /WO-2026-0042/, groups: [4], url: /\/workshop\/orders\/f0000000-0000-4000-8000-000000000003$/ },
    ];
    for (const { query, slug, title, groups, url } of cases) {
      for (const width of [375, 1280]) {
        test(`WHEN "${query}" is searched and Enter is pressed without navigation THEN the highlighted first hit opens at ${width}px`, async ({ page }, testInfo) => {
          await mockSearch(page, [], async () => groups.map((index) => SEARCH_RESPONSE.groups[index]));
          await page.setViewportSize({ width, height: 812 });
          await page.goto('/dashboard');

          const input = await openPalette(page);
          await input.fill(query);
          await expect(page.getByRole('option', { name: title })).toHaveAttribute('aria-selected', 'true');
          await expect(page.locator('[cmdk-item][aria-selected="true"]')).toHaveCount(1);
          await testInfo.attach(`palette-preselect-first-${slug}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
          await input.press('Enter');

          await expect(page).toHaveURL(url);
        });
      }
    }

    test('WHEN the user pressed ArrowDown THEN Enter opens the highlighted row, not another one', async ({ page }, testInfo) => {
      await mockSearch(page);
      await page.goto('/dashboard');

      const input = await openPalette(page);
      await input.fill('muster');
      await expect(page.getByRole('option', { name: /Erika Musterfrau/ })).toHaveAttribute('aria-selected', 'true');
      await input.press('ArrowDown');
      const second = page.getByRole('option', { name: /W-MUS1/ });
      await expect(second).toHaveAttribute('aria-selected', 'true');
      await testInfo.attach('palette-preselect-arrow-down-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
      await input.press('Enter');

      await expect(page).toHaveURL(/\/vehicles\/e0000000-0000-4000-8000-000000000002$/);
    });
  });

  test('WHEN +43 664 1234567 is typed THEN the request keeps the plus and the customer is shown without errors', { tag: ['@smoke'] }, async ({ page }, testInfo) => {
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

  for (const [query, slug, label, selected = label] of [
    ['Neuer Kundenauftrag', 'sales-order-neuer-kundenauftrag', /Kundenauftrag anlegen/],
    ['Auftrag anlegen', 'sales-order-auftrag-anlegen', /Kundenauftrag anlegen/, /Neuer Auftrag/],
    ['neu Kundenauftrag', 'sales-order-neu-kundenauftrag', /Kundenauftrag anlegen/],
    ['Kunde anlegen', 'kunde-anlegen', /Kunde anlegen/],
    ['Fahrzeug anlegen', 'fahrzeug-anlegen', /Fahrzeug anlegen/],
    ['Bestellung erstellen', 'bestellung-erstellen', /Bestellung anlegen/],
  ] as readonly (readonly [string, string, RegExp, RegExp?])[]) {
    test(`AUT-1637: WHEN "${query}" is typed THEN the create action is offered and preselected at 375px`, async ({ page }, testInfo) => {
      const errors = collectErrors(page);
      await mockSearch(page);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto('/dashboard');

      const input = await openPalette(page);
      await input.fill(query);

      await expect(page.getByRole('option', { name: label })).toBeVisible();
      await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(selected);
      expect(errors).toEqual([]);
      await testInfo.attach(`palette-create-${slug}-de-375`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }

  test.describe('AUT-2257: type-ahead on the first open after a page load', () => {
    const orderId = 'f0000000-0000-4000-8000-000000000003';
    const ROUTES = [
      { name: 'dashboard', path: '/dashboard' },
      { name: 'customers', path: '/customers' },
      { name: 'work order', path: `/workshop/orders/${orderId}` },
      { name: 'intake', path: '/workshop/intake' },
    ];
    const INTAKE_FIELD = 'FIN, Kennzeichen, Kunde';

    /** AUT-2652: the intake page focuses its own search field on load. */
    async function mockIntake(page: Page) {
      const empty = { timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], employeesAway: [], bookings: [], onlineRequests: [] };
      const json = (path: string, body: unknown) =>
        page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }));
      await json('/api/saved-views', { data: [] });
      await json('/api/auth/scope-context', {});
      await json('/api/workshop/settings', { timezone: 'Europe/Vienna' });
      await json('/api/workshop/planner', empty);
      await json('/api/workshop/resources', { data: [] });
      await json('/api/workshop/search', { data: { vehicles: [], customers: [] } });
    }

    async function slowSearchChunk(page: Page) {
      // Hold the lazy chunk back so keystrokes arrive before the palette input exists.
      await page.route(/GlobalSearch/, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await route.continue();
      });
    }

    for (const width of [1280, 375]) {
      test(`keeps text typed right after Ctrl+K on dashboard, customers and work order at ${width}px`, async ({ page }, testInfo) => {
        // Three cold page loads, each with the search chunk held back for 1.5 s.
        test.setTimeout(60_000);
        const requests: SearchRequest[] = [];
        await mockSearch(page, requests);
        await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockWorkshopOrder({ id: orderId })) }),
        );
        await mockIntake(page);
        await page.setViewportSize({ width, height: 812 });
        await slowSearchChunk(page);

        // Every goto is a full page load, so each route opens the palette for the first time again.
        for (const { name, path } of ROUTES) {
          await test.step(`type-ahead right after Ctrl+K on ${name}`, async () => {
            requests.length = 0;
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
            if (name === 'intake') await expect(page.getByPlaceholder(INTAKE_FIELD)).toHaveValue('');
            await testInfo.attach(`search-type-ahead-${name.replace(' ', '-')}-${width}`, {
              body: await page.screenshot(), contentType: 'image/png',
            });
          });
        }
      });
    }

    for (const width of [1280, 375]) {
      test(`AUT-2652: closing the palette on the intake returns focus to the page field at ${width}px`, async ({ page }, testInfo) => {
        const errors = collectErrors(page);
        await mockSearch(page);
        await mockIntake(page);
        await page.setViewportSize({ width, height: 812 });
        await page.goto('/workshop/intake');
        const field = page.getByPlaceholder(INTAKE_FIELD);
        await expect(field).toBeFocused();
        await page.keyboard.press('ControlOrMeta+k');
        await page.keyboard.type('ab');
        await expect(page.getByPlaceholder(PLACEHOLDER)).toHaveValue('ab');
        // Closing while the search still runs cancels it, which `errors` would report.
        await expect(page.getByRole('option', { name: /Erika Musterfrau/ })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByPlaceholder(PLACEHOLDER)).toHaveCount(0);
        await expect(field).toBeFocused();
        await page.keyboard.type('W-1');
        await expect(field).toHaveValue('W-1');
        expect(errors).toEqual([]);
        await testInfo.attach(`aut-2652-intake-focus-restored-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      });

      test(`AUT-2652: typing into the intake field without Ctrl+K keeps the text there at ${width}px`, async ({ page }, testInfo) => {
        const errors = collectErrors(page);
        await mockSearch(page);
        await mockIntake(page);
        await page.setViewportSize({ width, height: 812 });
        await page.goto('/workshop/intake');
        await expect(page.getByPlaceholder(INTAKE_FIELD)).toBeFocused();
        await page.keyboard.type('QA24-R18');
        await expect(page.getByPlaceholder(INTAKE_FIELD)).toHaveValue('QA24-R18');
        await expect(page.getByPlaceholder(PLACEHOLDER)).toHaveCount(0);
        expect(errors).toEqual([]);
        await testInfo.attach(`aut-2652-intake-field-typing-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      });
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

    async function mockCustomerDetail(page: Page) {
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
      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customerId}/privacy-declarations`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ controllers: [] }) }),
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
    }

    test('opens intake prefilled from a customer detail page', async ({ page }) => {
      await mockSearch(page);
      await mockCustomerDetail(page);
      await page.goto(`/customers/${customerId}`);

      const input = await openPalette(page);
      await input.fill('Werkstatt');
      await page.getByRole('option', { name: /Neuer Auftrag/ }).click();

      await expect(page).toHaveURL(
        new RegExp(`/workshop/intake\\?customerId=${customerId}`),
      );
    });

    for (const term of ['Fahrzeug anlegen', 'neues Fahrzeug']) {
      test(`finds the add vehicle action first for "${term}"`, async ({ page }, testInfo) => {
        await mockSearch(page);
        await mockCustomerDetail(page);
        await page.setViewportSize({ width: 375, height: 812 });
        await page.goto(`/customers/${customerId}`);

        const input = await openPalette(page);
        await input.fill(term);

        const items = page.locator('[cmdk-item]');
        await expect(items.first()).toHaveAttribute('data-action-id', 'customer.addVehicle');
        await expect(items.first()).toContainText('Fahrzeug anlegen');
        await testInfo.attach(`palette-add-vehicle-${term.replace(' ', '-')}-de-375`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      });
    }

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
      await page.getByRole('option', { name: /Neuer Auftrag/ }).click();

      await expect(page).toHaveURL(
        new RegExp(`/workshop/intake\\?vehicleId=${vehicleId}&customerId=${customerId}`),
      );
    });
  });

  test.describe('AUT-2451: estimate result opens its estimate card', () => {
    const orderId = 'f0000000-0000-4000-8000-000000000003';
    const estimateGroup = {
      type: 'estimate',
      results: [
        { type: 'estimate', id: 'a1000000-0000-4000-8000-000000000007', title: 'KV-2026-0018', subtitle: 'Musterfrau · WO-2026-0042', href: `/workshop/orders/${orderId}#estimate-version-2`, score: 1, siteId: 'a0000000-0000-4000-8000-000000000009' },
      ],
    };
    const version = (id: string, n: number) => ({
      id, version: n, status: 'SENT', sent_at: '2026-12-01T08:00:00.000Z', sent_channel: 'EMAIL', valid_from: null, valid_until: '2026-12-30T08:00:00.000Z',
      total_net: '180.00', total_tax: '36.00', total_gross: '216.00', snapshot_sha256: null, legal_text_version: null, retain_until: null, legal_hold: false,
      pdf_generated_at: '2026-12-01T08:00:00.000Z', pdf_generation_error: null, approval: null,
    });

    async function mockOrderWithEstimate(page: Page) {
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockWorkshopOrder({ id: orderId, order_number: 'WO-2026-0042', status: 'INTAKE' })) }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/estimates`), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [{
            id: 'a1000000-0000-4000-8000-000000000007', workshop_order_id: orderId, estimate_number: 'KV-2026-0018', year: 2026, created_at: '2026-12-01T07:00:00.000Z',
            versions: [version('v1', 1), version('v2', 2)], overrun_warning: null, send_enabled: false, overrun_threshold_pct: '15.00',
            current_total_gross: null, deviation_pct: null, deviates: false, customer_send_blockers: [],
          }] }),
        }),
      );
    }

    for (const width of [375, 1280]) {
      for (const via of ['click', 'keyboard'] as const) {
        test(`WHEN the estimate hit is chosen by ${via} THEN the work order opens scrolled to the highlighted estimate card at ${width}px`, async ({ page }, testInfo) => {
          await mockSearch(page, [], async () => [estimateGroup]);
          await mockOrderWithEstimate(page);
          await page.setViewportSize({ width, height: 812 });
          await page.goto('/dashboard');

          const input = await openPalette(page);
          await input.fill('KV-2026-0018');
          const option = page.getByRole('option', { name: /KV-2026-0018/ });
          // The row names the order the estimate belongs to.
          await expect(option).toContainText('WO-2026-0042');
          await expect(option).toHaveAttribute('aria-selected', 'true');
          if (via === 'click') await option.click();
          else await page.keyboard.press('Enter');

          await expect(page).toHaveURL(new RegExp(`/workshop/orders/${orderId}#estimate-version-2$`));
          await expect(page.getByRole('heading', { level: 1, name: /WO-2026-0042/ })).toBeVisible();
          const card = page.locator('#estimate-version-2');
          await expect(card).toBeVisible();
          await expect(card).toHaveClass(/ring-2/);
          await expect(page.locator('#estimate-version-1')).not.toHaveClass(/ring-2/);
          await expect(card).toBeInViewport();
          await testInfo.attach(`palette-estimate-hit-${via}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
        });
      }
    }

    test('NEGATIVE: the estimate result never lands on an unrelated entity without the KV reference', async ({ page }, testInfo) => {
      await mockSearch(page, [], async () => [estimateGroup]);
      await mockOrderWithEstimate(page);
      await page.goto('/dashboard');

      const input = await openPalette(page);
      await input.fill('KV-2026-0018');
      const option = page.getByRole('option', { name: /KV-2026-0018/ });
      await expect(option).toContainText('WO-2026-0042');
      await option.click();

      // The page shows the order the estimate belongs to AND the estimate card of the hit, never the bare order.
      await expect(page.getByRole('heading', { level: 1, name: /WO-2026-0042/ })).toBeVisible();
      await expect(page.locator('#estimate-version-2')).toHaveClass(/ring-2/);
      await expect(page.getByText('KV-2026-0018').first()).toBeVisible();
      await testInfo.attach('palette-estimate-hit-names-order-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN a work order hit is chosen THEN that work order opens with its number', async ({ page }, testInfo) => {
      await mockSearch(page, [], async () => [SEARCH_RESPONSE.groups[4]]);
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockWorkshopOrder({ id: orderId, order_number: 'WO-2026-0042', status: 'INTAKE' })) }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/estimates`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[]}' }),
      );
      for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 812 });
        await page.goto('/dashboard');
        const input = await openPalette(page);
        await input.fill('WO-2026');
        await page.getByRole('option', { name: /WO-2026-0042/ }).click();
        await expect(page).toHaveURL(new RegExp(`/workshop/orders/${orderId}$`));
        await expect(page.getByRole('heading', { level: 1, name: /WO-2026-0042/ })).toBeVisible();
        await testInfo.attach(`palette-workorder-opened-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      }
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
    const linkedRecords = page.getByTestId('tyre-set-linked-records');
    await expect(linkedRecords.getByRole('link', { name: 'Erika Musterfrau' })).toBeVisible();
    await expect(linkedRecords.getByRole('link', { name: 'W-1130QA' })).toBeVisible();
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

  test('AUT-2132: WHEN Cmd+K searches IV-2026-0002 THEN the stocktake hit opens its detail', async ({ page }, testInfo) => {
    const requests: SearchRequest[] = []
    const id = 'a0000000-0000-4000-8000-0000000000b2'
    const errors = collectErrors(page)
    const requestsSettled = trackRequests(page)
    await mockDashboard(page)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory-counts/${id}`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockInventoryCount({ id, countNumber: 'IV-2026-0002', status: 'OPEN', lines: [], lineCount: 0 })),
      }),
    )
    await mockSearch(page, requests, async () => [
      {
        type: 'inventory_count',
        results: [{ type: 'inventory_count', id, title: 'IV-2026-0002', subtitle: 'OPEN · Wien', href: `/inventory-counts/${id}`, score: 1 }],
      },
    ])
    await page.goto('/dashboard')

    const input = await openPalette(page)
    await input.fill('IV-2026-0002')
    const option = page.getByRole('option', { name: /IV-2026-0002/ })
    await expect(option).toBeVisible()
    expect(requests.at(-1)?.q).toBe('IV-2026-0002')
    for (const [width, height] of [[1280, 812], [375, 812]] as const) {
      await page.setViewportSize({ width, height })
      await expect(option).toBeInViewport()
      await testInfo.attach(`inventory-count-hit-palette-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    }
    await requestsSettled()
    await input.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/inventory-counts/${id}$`))
    await expect(page.getByText('IV-2026-0002').first()).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('inventory-count-detail-after-palette-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2132: WHEN Cmd+K searches "Inventur" THEN the page Inventuren is offered', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const requestsSettled = trackRequests(page)
    await mockDashboard(page)
    await mockSearch(page, [], async () => [])
    await page.goto('/dashboard')

    const input = await openPalette(page)
    // The option shows before the debounced search is sent; leaving earlier would cancel it.
    const searched = page.waitForResponse('**/api/search/stream')
    await input.fill('Inventur')
    const option = page.getByRole('option', { name: /Inventuren/ })
    await expect(option).toBeVisible()
    await testInfo.attach('inventory-counts-page-palette-de', { body: await page.screenshot(), contentType: 'image/png' })
    await searched
    await requestsSettled()
    await input.press('Enter')
    await expect(page).toHaveURL(/\/inventory-counts$/)
    expect(errors).toEqual([])
  })

  test('AUT-1685: WHEN Cmd+K searches TR-2026-0006 THEN the transfer hit opens its detail', async ({ page }, testInfo) => {
    const requests: SearchRequest[] = []
    const id = 'a0000000-0000-4000-8000-0000000000a6'
    const errors = collectErrors(page)
    const requestsSettled = trackRequests(page)
    await mockDashboard(page)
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
    await requestsSettled()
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
    const requestsSettled = trackRequests(page)
    await mockDashboard(page)
    // The stock transfer list answers with a plain array, not a paged response.
    await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await mockSearch(page, [], async () => [])
    await page.goto('/dashboard')

    const input = await openPalette(page)
    // The option shows before the debounced search is sent; leaving earlier would cancel it.
    const searched = page.waitForResponse('**/api/search/stream')
    await input.fill('Umlager')
    const action = page.getByRole('option', { name: /Neue Umlagerung/ })
    await expect(action).toBeVisible()
    await testInfo.attach('new-stock-transfer-action-palette-de-dashboard', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await searched
    await requestsSettled()
    await action.click()
    await expect(page).toHaveURL(/\/stock-transfers\?action=stockTransfer\.create/)
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(errors).toEqual([])
  })

  for (const [term, option, tab] of [
    ['Standzeit', /Standzeit-Bericht öffnen/, 'age'],
    ['Rohertrag', /Rohertrag-Bericht öffnen/, 'margin'],
  ] as const) {
    test(`AUT-1730: WHEN Cmd+K searches "${term}" THEN the report opens on its tab`, async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      const requestsSettled = trackRequests(page)
      await mockDashboard(page)
      await mockSearch(page, [], async () => [])
      await page.goto('/dashboard')

      const input = await openPalette(page)
      // The option shows before the debounced search is sent; leaving earlier would cancel it.
      const searched = page.waitForResponse('**/api/search/stream')
      await input.fill(term)
      const action = page.getByRole('option', { name: option })
      await expect(action).toBeVisible()
      await testInfo.attach(`stock-report-${tab}-palette-de-dashboard`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await searched
      await requestsSettled()
      await action.click()
      await expect(page).toHaveURL(tab === 'margin' ? /\/vehicle-stock\/reports\?tab=margin/ : /\/vehicle-stock\/reports/)
      expect(errors).toEqual([])
    })
  }

  test('keeps typed text in the input and filters the results', { tag: ['@smoke'] }, async ({ page }, testInfo) => {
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

  test('AUT-2456: WHEN Cmd+K finds nothing on /inventory THEN one short line shows and no hint paragraph', async ({ page }, testInfo) => {
    const requests: SearchRequest[] = [];
    await mockSearch(page, requests, async () => [{ type: 'customer', results: [] }]);
    await page.goto('/inventory');

    const input = await openPalette(page);
    await page.keyboard.type('Ölfilter');

    await expect(page.getByText('Keine Treffer für „Ölfilter“.')).toBeVisible();
    await expect(page.getByText(/^Teilenummer, Bezeichnung/)).toHaveCount(0);
    await expect(page.getByRole('dialog').locator('p')).toHaveCount(1);
    await expect(input).toBeInViewport();
    await testInfo.attach('aut-2456-search-empty-one-line-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByText('Keine Treffer für „Ölfilter“.')).toBeVisible();
    await testInfo.attach('aut-2456-search-empty-one-line-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  for (const { path, width } of [
    { path: '/customers', width: 1280 },
    { path: '/dashboard', width: 375 },
  ]) {
    test(`AUT-2456: WHEN Ctrl+K opens on ${path} (${width}px) THEN no subtitle or hint paragraph is shown and the search field stays`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 });
      await mockSearch(page);
      await page.goto(path);

      const input = await openPalette(page);
      await expect(page.getByText('Teil, Kunde, Fahrzeug, Auftrag oder Befehl aufrufen.')).toHaveCount(0);
      await expect(page.getByText('Mit Präfix gezielt suchen:')).toHaveCount(0);
      await expect(page.getByRole('dialog')).not.toHaveAttribute('aria-describedby', /.+/);
      await expect(page.getByRole('dialog').locator('p')).toHaveCount(0);
      await expect(input).toBeInViewport();
      await expect(page.getByTestId('palette-prefix-help').getByText('k:', { exact: true })).toBeVisible();
      await testInfo.attach(`aut-2456-palette-no-subtitle-${path.slice(1)}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }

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
});

test.describe('AUT-2491: partial plate match', () => {
  const PLATE_HIT = {
    type: 'vehicle',
    id: 'e0000000-0000-4000-8000-000000000491',
    title: 'W-QA24B',
    subtitle: '2021 VW Golf',
    href: '/vehicles/e0000000-0000-4000-8000-000000000491',
    score: 0.8,
  };
  for (const query of ['QA24', 'qa24b']) {
    for (const width of [375, 1280]) {
      test(`WHEN "${query}" is typed THEN W-QA24B is a direct hit under Fahrzeuge, not a suggestion, at ${width}px`, async ({ page }, testInfo) => {
        await mockSearch(page, [], async () => [{ type: 'vehicle', results: [PLATE_HIT] }]);
        await page.setViewportSize({ width, height: 812 });
        await page.goto('/dashboard');

        const input = await openPalette(page);
        await input.fill(query);
        await expect(page.getByRole('option', { name: /W-QA24B/ })).toBeVisible();
        await expect(page.getByText('Meinten Sie', { exact: false })).toHaveCount(0);
        await testInfo.attach(`palette-plate-part-${query}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      });
    }
  }
});

test.describe('AUT-2610: office palette prefixes and document-prefix hits', () => {
  for (const width of [375, 1280]) {
    test(`WHEN a sales user opens Strg+K at ${width}px THEN the prefix help lists no admin-only areas`, async ({ page }, testInfo) => {
      const errors = collectErrors(page);
      await mockSearch(page);
      await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'));
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/dashboard');

      await openPalette(page);
      const help = page.getByTestId('palette-prefix-help');
      for (const prefix of ['k:', 'oa:', 'rf:', 'iv:']) await expect(help.getByText(prefix, { exact: true })).toBeVisible();
      for (const prefix of ['m:', 'u:', 'f:', 's:', 'mt:']) await expect(help.getByText(prefix, { exact: true })).toHaveCount(0);
      await testInfo.attach(`office-palette-prefix-help-sales-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });

    test(`WHEN an office user types WO and RE at ${width}px THEN order and invoice hits are shown`, async ({ page }, testInfo) => {
      const errors = collectErrors(page);
      const orderGroup = SEARCH_RESPONSE.groups.find((group) => group.type === 'workshop_order')!;
      const invoiceGroup = SEARCH_RESPONSE.groups.find((group) => group.type === 'invoice')!;
      await mockSearch(page, [], async ({ q }) => (q === 'WO' ? [orderGroup] : q === 'RE' ? [invoiceGroup] : []));
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/dashboard');

      const input = await openPalette(page);
      await input.fill('WO');
      await expect(page.getByRole('option', { name: /WO-2026-0042/ })).toBeVisible();
      await testInfo.attach(`office-palette-wo-prefix-hit-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });

      await input.fill('RE');
      await expect(page.getByRole('option', { name: /RE-2026-0012/ })).toBeVisible();
      await expect(page.getByRole('option', { name: /WO-2026-0042/ })).toHaveCount(0);
      await testInfo.attach(`office-palette-re-prefix-hit-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });
  }
});

test.describe('AUT-3020: time clock from Cmd+K', () => {
  const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111';
  const day = { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false };
  const clock = { timezone: 'Europe/Vienna', state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [], summary: day };
  const employee = { id: EMPLOYEE_ID, name: 'Thomas Brunner', role: 'MECHANIC', isActive: true };

  async function mockClockPage(page: Page) {
    const answers: [string | RegExp, unknown][] = [
      ['/api/saved-views', []],
      ['/api/hr/me', { employee: { ...employee, hiredOn: '2020-01-01', annualLeaveMinutes: 12875 }, clockState: 'CLOCKED_OUT', remainingLeaveMinutes: 12875, timezone: clock.timezone }],
      ['/api/hr/me/clock', clock],
      ['/api/hr/leave', []],
      ['/api/hr/attendance', []],
      [/\/api\/hr\/attendance\/day-totals/, []],
      [/\/api\/hr\/attendance\/summary/, day],
      [/\/api\/hr\/attendance\/[^/]+\/clock/, clock],
      ['/api/employees', { data: [employee], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } }],
    ];
    for (const [path, body] of answers) {
      await page.route(typeof path === 'string' ? AutoCorePage.apiRouteMatcher(path) : path, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
      );
    }
  }

  test('WHEN each time clock term is typed in Cmd+K THEN Enter opens the time clock or its month evaluation at 375px', async ({ page }, testInfo) => {
    const clockTerms = ['Zeiterfassung', 'Stempeluhr', 'stempeln', 'Anwesenheit', 'Kommen', 'Gehen', 'Pause', 'time clock', 'attendance'];
    const monthTerms = ['Lohn', 'Monatsauswertung'];
    await mockSearch(page, [], async () => []);
    await mockClockPage(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/dashboard');
    const selected = page.locator('[cmdk-item][aria-selected="true"]');

    // Month and clock hits alternate, so every Enter has to change the URL.
    for (const [index, term] of clockTerms.entries()) {
      const monthTerm = monthTerms[index % monthTerms.length];
      let input = await openPalette(page);
      await input.fill(term);
      await expect(selected).toContainText('Zeiterfassung');
      if (index === 0) {
        await expect(page.getByRole('option', { name: /Monatsauswertung/ })).toBeVisible();
        await testInfo.attach('time-clock-palette-de-375', { body: await page.screenshot(), contentType: 'image/png' });
      }
      await input.press('Enter');
      await expect(page).toHaveURL(/\/hr\/clock$/);

      input = await openPalette(page);
      await input.fill(monthTerm);
      await expect(selected).toContainText('Monatsauswertung');
      await input.press('Enter');
      await expect(page).toHaveURL(/\/hr\/clock\?view=month$/);
    }
  });
});
