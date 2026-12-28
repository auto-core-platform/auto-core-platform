import { readFileSync } from 'node:fs';
import { expectNoCriticalA11yViolations } from "./utils/a11y";
import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockListResponse, createMockVehicleListItem } from './utils/mock-factories';
import { trackErrors } from './utils/track-errors';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { mockCursorList, requestedBlocks } from './utils/cursor-list-mock';
import { DE_COMMON } from './helpers/de-common';
import { DE_VEHICLES, deVehicleListRowAria } from './helpers/de-vehicles';
import vehiclesDe from '../../../locales/de/vehicles.json' with { type: 'json' };
import deErrors from '../../../locales/de/errors.json' with { type: 'json' };
import { pageOverflow } from './utils/phone-layout';
import { expectListPeekForRecord, openListPeekInFull } from './helpers/peek-list';

/**
 * Blueprint Validation Suite — Vehicles Module
 */
test.describe('Blueprint: Vehicles Module', () => {
  test('row link on the Gewährleistung list keeps a 24px minimum hit area', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_VEHICLES.list.addVehicle);

    await mockCursorList(page, {
      path: '/api/vehicle-stock/gewaehrleistung-due',
      rows: [
        {
          id: 'gewaehrleistung-hit-area-1',
          vehicle: { id: 'vehicle-gew-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'GW-2020-OCT' },
          customer: { first_name: 'Maria', last_name: 'Gruber', company_name: null },
          handed_over_at: '2026-01-10T00:00:00.000Z',
          gewaehrleistung_ends_on: '2027-01-10T00:00:00.000Z',
          presumption_ends_on: '2026-07-10T00:00:00.000Z',
        },
      ],
    });

    await corePage.navigate('/vehicles/gewaehrleistung-due');
    await expect(page.getByRole('heading', { name: DE_VEHICLES.gewaehrleistungDue.title })).toBeVisible();

    const rowLink = page.getByRole('link', { name: deVehicleListRowAria('GW-2020-OCT Skoda Octavia · 2020') });
    const box = await rowLink.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
  });

  test('list page renders and follows golden rules', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_VEHICLES.list.addVehicle);
    const listVehicle = createMockVehicleListItem({ make: 'Honda', model: 'Civic', plate: 'HD-1234' });

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([listVehicle])),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${listVehicle.id}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...listVehicle,
          sales_orders: [],
          workshop_orders: [],
          invoices: [],
          customer: null,
        }),
      });
    });

    await test.step('renders header, table and no critical a11y violations', async () => {
      await corePage.navigate('/vehicles');

      // Verify header and create button
      await corePage.verifyHeaderConsistency(DE_VEHICLES.list.title);

      // Verify data table exists
      await expect(corePage.dataTable).toBeVisible();

      await expectNoCriticalA11yViolations(page);
    });

    await test.step('vehicle row link keeps a 24px minimum hit area', async () => {
      const rowLink = page.getByRole('link', { name: deVehicleListRowAria('Honda Civic') });
      const box = await rowLink.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
    });

    await test.step('plate click opens the peek and then the full detail', async () => {
      const row = page.locator('[data-table-row="true"]').filter({ hasText: 'Honda Civic' }).first();
      await row.locator('[data-column-id="plate"]').click();
      await expectListPeekForRecord(page, listVehicle.id, 'Honda Civic');
      await openListPeekInFull(page);
      await expect(page).toHaveURL(new RegExp(`/vehicles/${listVehicle.id}$`));
    });
  });

  test('AUT-3650 WHEN the list opens at 768px THEN plate, model and holder fit without sideways scroll', async ({ page }, testInfo) => {
    const listVehicle = createMockVehicleListItem({
      make: 'Volkswagen',
      model: 'Golf 8 Variant',
      plate: 'W-3650QA',
      vin: 'WVWZZZCDZMW003650',
      customer: createMockCustomer({ first_name: 'Andrea', last_name: 'Steiner' }),
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([listVehicle])) }),
    );
    await page.setViewportSize({ width: 768, height: 1024 });
    await new AutoCorePage(page, DE_VEHICLES.list.addVehicle).navigate('/vehicles');

    const row = page.locator('[data-table-row="true"]').first();
    for (const column of ['plate', 'vehicle', 'customer']) {
      const cell = row.locator(`[data-column-id="${column}"]`);
      await expect(cell).toBeInViewport({ ratio: 1 });
      expect(await cell.evaluate((node) => node.scrollWidth - node.clientWidth), column).toBeLessThanOrEqual(1);
    }
    await expect(row.getByText('W-3650QA')).toBeInViewport({ ratio: 1 });
    await expect(row.getByText('Andrea Steiner')).toBeInViewport({ ratio: 1 });
    await expect(row.locator('[data-column-id="vin"]')).toHaveCount(0);
    await testInfo.attach('aut-3650-vehicle-list-de-768', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('detail page header and customer info renders correctly', async ({ page }) => {
    const mockVehicle = {
      ...createMockVehicleListItem({ make: 'Ford', model: 'Focus', year: 2018, plate: 'FD-5678' }),
      co2_wltp_g_km: 142,
      first_registration_date: '2020-05-01',
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
      customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith' }),
    };

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${mockVehicle.id}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockVehicle),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${mockVehicle.id}/parties`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], suggested_bill_to: null }),
      });
    });

    await page.goto(`/vehicles/${mockVehicle.id}`);
    await page.waitForLoadState('networkidle');

    // Verify Header
    await expect(page.getByRole('heading', { name: '2018 Ford Focus' })).toBeVisible();
    await expect(page.getByText('FD-5678').first()).toBeVisible();

    // Verify Vehicle Info Card
    await expect(page.getByText(DE_VEHICLES.detail.vehicleInfo)).toBeVisible();
    await expect(
      page.getByText('Zulassung & Emissionen'),
    ).toBeVisible();
    await expect(page.getByText('142').first()).toBeVisible();

    // Verify Customer Link renders inside the Info card (the parties card links the same customer as a fallback)
    const customerLink = page.getByTestId('vehicle-customer-link');
    await expect(customerLink).toBeVisible();
    await expect(customerLink).toHaveAttribute('href', `/customers/${mockVehicle.customer.id}`);
    await expectNoCriticalA11yViolations(page);
  });

  for (const width of [375]) {
    test(`${width}px: vehicle detail shows the customer phone and e-mail as tel:/mailto: links without an edit button (AUT-1766)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await ensureDefaultScopeContextHandshake(page);
      // Shell calls this flow does not care about answer empty, so the error check only sees real failures.
      await page.setViewportSize({ width, height: 844 });
      const mockVehicle = {
        ...createMockVehicleListItem({ make: 'Ford', model: 'Focus', year: 2018, plate: 'FD-5678' }),
        sales_orders: [],
        workshop_orders: [],
        invoices: [],
        customer: createMockCustomer({
          first_name: 'Andrea',
          last_name: 'Steiner',
          phone: '+43 660 1234567',
          email: 'steiner@example.com',
        }),
      };
      const quiet: Array<[string, unknown]> = [
        ['/api/me/sites', []],
        ['/api/saved-views', []],
        ['/api/inspection-source-connections', { data: [] }],
        [`/api/vehicles/${mockVehicle.id}/inspection-records`, []],
        [`/api/vehicles/${mockVehicle.id}/notices`, { data: [] }],
        [`/api/vehicles/${mockVehicle.id}/pickerl-open-order`, null],
        [`/api/tyre-sets/by-vehicle/${mockVehicle.id}`, []],
        [`/api/tyre-sets/by-customer/${mockVehicle.customer.id}`, []],
      ];
      for (const [path, body] of quiet) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
        );
      }
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${mockVehicle.id}`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockVehicle) }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${mockVehicle.id}/parties`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], suggested_bill_to: null }) }),
      );

      await page.goto(`/vehicles/${mockVehicle.id}`);

      const phone = page.locator('a[href="tel:+436601234567"]');
      const mail = page.locator('a[href="mailto:steiner@example.com"]');
      await expect(phone).toBeVisible();
      await expect(mail).toBeVisible();
      await expect(page.locator('a[href^="tel:"], a[href^="mailto:"]').locator('xpath=following-sibling::button')).toHaveCount(0);
      if (width === 375) expect((await phone.boundingBox())!.height).toBeGreaterThanOrEqual(44);

      await phone.scrollIntoViewIfNeeded();
      await testInfo.attach(`vehicle-main-contact-links-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(errors).toEqual([]);
    });
  }

  test('create vehicle dialog sends regulatory fields in POST body', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_VEHICLES.list.addVehicle);
    let postBody: Record<string, unknown> | undefined;

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
      if (route.request().method() === 'POST') {
        postBody = route.request().postDataJSON() as Record<string, unknown>;
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ id: 'new-veh-id' }),
        });
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([])),
      });
    });

    await corePage.navigate('/vehicles');
    await corePage.createButton.click();

    const dialog = page.getByRole('dialog', { name: DE_VEHICLES.dialog.addTitle });
    await expect(dialog).toBeVisible();

    await dialog.getByLabel(DE_VEHICLES.dialog.make).fill('Tesla');
    await dialog.getByLabel(DE_VEHICLES.dialog.model).fill('Model 3');
    await dialog.getByLabel(DE_VEHICLES.dialog.year).fill('2023');
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.moreDetails }).click();
    await expect(
      dialog.getByText('Zulassung & Emissionen'),
    ).toBeVisible();

    await dialog.getByLabel('Erstzulassung', { exact: true }).fill('01.06.2023');
    await dialog.getByLabel('CO₂ WLTP (g/km)').fill('142');

    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click();
    await expect(dialog).not.toBeVisible();

    // The dialog closes at once and the list shows a pending row; the POST follows, so wait for it.
    await expect.poll(() => postBody?.first_registration_date).toBe('2023-06-01');
    expect(postBody?.co2_wltp_g_km).toBe(142);
  });

  test('create vehicle dialog validates the VIN at the field and sends it canonical (AUT-1746)', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, DE_VEHICLES.list.addVehicle);
    let postBody: Record<string, unknown> | undefined;

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
      if (route.request().method() === 'POST') {
        postBody = route.request().postDataJSON() as Record<string, unknown>;
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ id: 'new-veh-id' }),
        });
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([])),
      });
    });

    await corePage.navigate('/vehicles');
    await corePage.createButton.click();

    const dialog = page.getByRole('dialog', { name: DE_VEHICLES.dialog.addTitle });
    await dialog.getByLabel(DE_VEHICLES.dialog.make).fill('VW');
    await dialog.getByLabel(DE_VEHICLES.dialog.model).fill('Golf');
    await dialog.getByLabel(DE_VEHICLES.dialog.year).fill('2020');

    const vin = dialog.getByLabel(DE_VEHICLES.dialog.vin, { exact: true });
    await expect(dialog.getByTestId('vehicle-dialog-vin-count')).toHaveCount(0);
    await vin.fill('123');
    await expect(dialog.getByTestId('vehicle-dialog-vin-count')).toHaveText('3/17 Zeichen');
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click();
    await expect(dialog.getByText(DE_VEHICLES.dialog.vinLength)).toBeVisible();
    await expect(dialog.getByText(DE_VEHICLES.dialog.vinCharset)).toHaveCount(0);
    await testInfo.attach('aut1746-vin-too-short-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(postBody).toBeUndefined();

    await vin.fill('WVWZZZ1KZ8W12345');
    await expect(dialog.getByTestId('vehicle-dialog-vin-count')).toHaveText('16/17 Zeichen');
    await testInfo.attach('aut2629-vin-count-near-limit-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await vin.fill('WVWZZZ1KZIOQ12345');
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click();
    await expect(dialog.getByText(DE_VEHICLES.dialog.vinCharset)).toBeVisible();
    await expect(dialog.getByText(DE_VEHICLES.dialog.vinLength)).toHaveCount(0);
    await testInfo.attach('aut1746-vin-ioq-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(postBody).toBeUndefined();

    await vin.fill('wvw zzz 1kz 8w 123456');
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click();
    await expect(dialog).not.toBeVisible();
    await expect.poll(() => postBody?.vin).toBe('WVWZZZ1KZ8W123456');
  });

  test('edit vehicle dialog prefills regulatory values', async ({ page }) => {
    const mockVehicle = {
      ...createMockVehicleListItem({ make: 'VW', model: 'Golf', year: 2021 }),
      first_registration_date: '2021-04-12T00:00:00.000Z',
      co2_wltp_g_km: 118,
      co2_nedc_g_km: 110,
      typenschein_no: 'TS-PW-1',
      nova_class: 'STANDARD',
      emission_class: 'Euro 6d',
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
      customer: null,
    };

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${mockVehicle.id}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockVehicle),
      });
    });

    await page.goto(`/vehicles/${mockVehicle.id}`);
    await page.waitForLoadState('networkidle');

    await page.getByRole('button', { name: DE_VEHICLES.detail.editVehicle }).click();
    const dialog = page.getByRole('dialog', { name: DE_VEHICLES.dialog.editTitle });
    await expect(dialog).toBeVisible();

    await expect(dialog.getByLabel('Erstzulassung', { exact: true })).toHaveValue(
      '12.04.2021',
    );
    await expect(dialog.getByLabel('CO₂ WLTP (g/km)')).toHaveValue('118');
    await expect(dialog.getByLabel('Typenschein-Nr.')).toHaveValue(
      'TS-PW-1',
    );
  });

  test('edit dialog saves other fields of a vehicle with a short legacy VIN (AUT-1746)', async ({ page }, testInfo) => {
    const mockVehicle = {
      ...createMockVehicleListItem({ make: 'VW', model: 'Käfer', year: 1975, vin: 'OLD-VIN-123' }),
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
      customer: null,
    };
    let patchBody: Record<string, unknown> | undefined;

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${mockVehicle.id}`), async (route) => {
      if (route.request().method() === 'PATCH') {
        patchBody = route.request().postDataJSON() as Record<string, unknown>;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockVehicle) });
    });

    await page.goto(`/vehicles/${mockVehicle.id}`);
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: DE_VEHICLES.detail.editVehicle }).click();
    const dialog = page.getByRole('dialog', { name: DE_VEHICLES.dialog.editTitle });
    await dialog.getByLabel('Kennzeichen').fill('W-LEGACY-1');
    await dialog.getByRole('button', { name: /Änderungen speichern/ }).click();

    await expect.poll(() => patchBody?.plate).toBe('W-LEGACY-1');
    await expect(dialog.getByText(DE_VEHICLES.dialog.vinLength)).toHaveCount(0);
    await testInfo.attach('aut1746-legacy-vin-edit-saved-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN a vehicle is decommissioned from the phone menu THEN the page names the reason and delete names what blocks it', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 844 });
    await ensureDefaultScopeContextHandshake(page);
    const mockVehicle = {
      ...createMockVehicleListItem({ make: 'Ford', model: 'Focus', plate: 'FD-5678' }),
      inventory_role: 'CUSTOMER',
      decommissioned_at: null as string | null,
      decommission_reason: null as string | null,
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
      customer: null,
    };
    const base = `/api/vehicles/${mockVehicle.id}`;
    const answers: Array<[string, () => unknown]> = [
      ['/api/me/sites', () => []],
      ['/api/saved-views', () => ({ data: [] })],
      ['/api/inspection-source-connections', () => ({ data: [] })],
      [`${base}/inspection-records`, () => []],
      [`${base}/notices`, () => ({ data: [] })],
      [`${base}/pickerl-open-order`, () => null],
      [`${base}/parties`, () => ({ data: [], suggested_bill_to: null })],
      [`${base}/deletion-check`, () => ({ blocker: 'VEHICLE_DELETE_HAS_ORDERS' })],
      [`/api/tyre-sets/by-vehicle/${mockVehicle.id}`, () => []],
      [base, () => mockVehicle],
    ];
    for (const [path, body] of answers) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body() }));
    }
    await page.route(AutoCorePage.apiRouteMatcher(`${base}/decommission`), (route) => {
      mockVehicle.decommissioned_at = '2025-03-14T10:00:00.000Z';
      mockVehicle.decommission_reason = 'SCRAPPED';
      return route.fulfill({ json: { id: mockVehicle.id } });
    });
    const copy = vehiclesDe.lifecycle;
    const openMenuItem = async (name: string) => {
      await page.getByRole('button', { name: vehiclesDe.detail.moreActions }).click();
      await page.getByRole('menuitem', { name }).click();
    };

    await page.goto(`/vehicles/${mockVehicle.id}`);
    await openMenuItem(copy.decommission.action);
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(copy.decommission.reasonMissing)).toBeVisible();
    await testInfo.attach('aut3642-decommission-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: copy.reasons.SCRAPPED }).click();
    await dialog.getByRole('button', { name: copy.decommission.action, exact: true }).click();

    const banner = page.getByTestId('vehicle-decommissioned');
    await expect(banner).toContainText(copy.reasons.SCRAPPED);
    await expect(dialog).toBeHidden();
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach('aut3642-decommissioned-banner-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    await openMenuItem(copy.delete.action);
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(deErrors.codes.VEHICLE_DELETE_HAS_ORDERS);
    await expect(dialog.getByRole('button', { name: copy.delete.action })).toBeDisabled();
    await testInfo.attach('aut3642-delete-blocked-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test.describe('at 375px', () => {
    test.use({ viewport: { width: 375, height: 812 } });

    // Scenario 6 (AUT-957): default sort scrolls in blocks of 50 without page buttons; regression = page buttons or
    // second block never loads on a phone.
    test('infinite next block', async ({ page }, testInfo) => {
      const vehicles = Array.from({ length: 60 }, (_, index) =>
        createMockVehicleListItem({
          id: `vehicle-infinite-${index}`,
          make: 'Skoda',
          model: `Octavia-${String(1000 + index)}`,
          plate: `W-${1000 + index}`,
        }),
      );
      const requests = await mockCursorList(page, { path: '/api/vehicles', rows: vehicles });

      await new AutoCorePage(page, DE_VEHICLES.list.addVehicle).navigate('/vehicles');
      await expect(page.locator('li[data-table-row="true"]').first()).toBeVisible();
      await expect(page.getByTestId('data-table-count')).toHaveText('60 Treffer');
      expect(Object.fromEntries(requests.list[0].searchParams)).toEqual({ pagination: 'cursor', limit: '50', vehicleKind: 'customer' });
      await expect(page.getByRole('combobox', { name: DE_COMMON.dataTable.rowsPerPageAria })).toHaveCount(0);

      const loadMore = page.getByRole('button', { name: DE_COMMON.dataTable.infinite.loadMore });
      await expect(loadMore).toBeVisible();
      expect((await loadMore.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(await pageOverflow(page)).toBe(0);

      await expect(async () => {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        expect(requestedBlocks(requests).has('offset:50')).toBe(true);
        // The list is windowed: the last row is only in the DOM once the scroll has reached the bottom of block two.
        await expect(page.getByText('Skoda Octavia-1059')).toBeAttached({ timeout: 1000 });
      }).toPass();
      await testInfo.attach('customer-vehicles-infinite-next-block-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });

  test('WHEN /vehicles?search=w12345ab is opened THEN the search is sent to the API and the Golf W-12345AB is listed', async ({ page }, testInfo) => {
    const golf = createMockVehicleListItem({ id: 'vehicle-golf', make: 'Volkswagen', model: 'Golf VII', plate: 'W-12345AB' });
    const requests = await mockCursorList(page, { path: '/api/vehicles', rows: [golf] });
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    );
    const errors = trackErrors(page);

    await new AutoCorePage(page, DE_VEHICLES.list.addVehicle).navigate('/vehicles?search=w12345ab');
    await expect(page.getByText('Volkswagen Golf VII')).toBeVisible();
    expect(requests.list.some((url) => url.searchParams.get('search') === 'w12345ab')).toBe(true);
    expect(errors).toEqual([]);
    await testInfo.attach('vehicles-plate-search-lowercase-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the vehicle list has loaded 322 matching rows and the user exports CSV THEN fahrzeuge.csv has 322 data rows (plus header)', async ({ page }, testInfo) => {
    const vehicles = Array.from({ length: 322 }, (_, index) =>
      createMockVehicleListItem({
        id: `vehicle-csv-${index + 1}`,
        make: 'Skoda',
        model: `Octavia-${String(index + 1).padStart(3, '0')}`,
        plate: `W-${String(index + 1).padStart(3, '0')}`,
      }),
    );
    await mockCursorList(page, { path: '/api/vehicles', rows: vehicles, maxLimit: 100 });

    await new AutoCorePage(page, DE_VEHICLES.list.addVehicle).navigate('/vehicles');
    await expect(page.getByTestId('data-table-count')).toHaveText('322 Treffer');

    // Load all 322 rows into the infinite table, then verify virtualizer only renders a window.
    const loadMore = page.getByRole('button', { name: DE_COMMON.dataTable.infinite.loadMore });
    const announcement = page.getByTestId('data-table-announcement');
    while ((await announcement.textContent()) !== 'Ende der Liste, 322 Zeilen geladen.') {
      await expect(loadMore).toBeEnabled();
      const nextPage = page.waitForResponse(
        (response) => response.url().includes('/api/vehicles') && response.url().includes('pagination=cursor'),
      );
      await loadMore.click();
      await nextPage;
      await expect(announcement).not.toHaveText(DE_COMMON.dataTable.infinite.loadingMore);
    }
    await expect(announcement).toHaveText('Ende der Liste, 322 Zeilen geladen.');
    expect(await page.locator('tbody tr[data-table-row]').count()).toBeLessThan(322);

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: DE_COMMON.dataTable.exportCsv }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('fahrzeuge.csv');
    const filePath = await download.path();
    expect(filePath).toBeTruthy();
    const lines = readFileSync(filePath!, 'utf8').replace(/^\uFEFF/, '').split('\r\n');
    expect(lines).toHaveLength(323);
    expect(lines[1]).toContain('Octavia-001');
    expect(lines[322]).toContain('Octavia-322');

    await testInfo.attach('vehicles-csv-export-322-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
