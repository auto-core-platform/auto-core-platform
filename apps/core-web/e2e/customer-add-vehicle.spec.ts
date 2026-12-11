import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { DE_VEHICLES } from './helpers/de-vehicles';
import { mockScopeContextHandshake } from './utils/scope-context-handshake';
import { mockEmptyLastOdometer } from './utils/start-service-mocks';
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' };

const CUSTOMER_ID = 'cust-add-vehicle-001';

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function mockNewCustomer(page: Page) {
  const detail = createMockCustomerDetailResponse({
    id: CUSTOMER_ID,
    first_name: 'Petra',
    last_name: 'Pendler',
    sales_orders: [],
    workshop_orders: [],
    invoices: [],
    vehicles: [],
  });
  await mockJson(page, /\/api\/tyre-sets\/by-customer\/.*/, []);
  await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/activity`), {
    data: [],
    meta: { nextCursor: null, hasNextPage: false, limit: 25 },
  });
  await mockJson(page, `/api/customers/${CUSTOMER_ID}`, detail);
}

async function mockVehicleCreate(page: Page, bodies: unknown[]) {
  const created = createMockVehicle({ id: 'veh-new-1', make: 'Skoda', model: 'Fabia', year: 2021, plate: '' });
  await mockJson(page, '/api/vehicles/veh-new-1', { ...created, customer: { id: CUSTOMER_ID, first_name: 'Petra', last_name: 'Pendler' } });
  await mockJson(page, '/api/vehicles/veh-new-1/notices', { data: [], open_count: 0 });
  await mockJson(page, '/api/workshop/search', { data: { vehicles: [], customers: [] } });
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
  });
}

async function fillVehicle(page: Page) {
  const dialog = page.getByRole('dialog', { name: DE_VEHICLES.dialog.addTitle });
  await expect(dialog.getByTestId('vehicle-dialog-customer')).toHaveText('Petra Pendler');
  await dialog.getByLabel(DE_VEHICLES.dialog.make).fill('Skoda');
  await dialog.getByLabel(DE_VEHICLES.dialog.model).fill('Fabia');
  await dialog.getByLabel(DE_VEHICLES.dialog.year).fill('2020');
  return dialog;
}

test.describe('Customer without a vehicle (AUT-1237)', () => {
  test('Werkstattauftrag opens the vehicle dialog, then the service dialog', async ({ page }, testInfo) => {
    const bodies: unknown[] = [];
    await mockNewCustomer(page);
    await mockVehicleCreate(page, bodies);
    await page.goto(`/customers/${CUSTOMER_ID}`);

    await page.getByRole('button', { name: DE_CUSTOMERS.detail.startService }).click();
    const dialog = await fillVehicle(page);
    await testInfo.attach('aut1237-start-service-vehicle-dialog-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click();

    const intake = page.getByRole('dialog', { name: workshopDe.orderIntake.title });
    await expect(intake).toBeVisible();
    await expect(intake.getByText('2021 Skoda Fabia')).toBeVisible();
    await expect(intake.getByText('Petra Pendler')).toBeVisible();
    expect(bodies).toEqual([expect.objectContaining({ make: 'Skoda', model: 'Fabia', customer_id: CUSTOMER_ID })]);
    await expect(page).toHaveURL(new RegExp(`/customers/${CUSTOMER_ID}`));
    await testInfo.attach('aut1237-start-service-after-create-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-1937: Service starten sends Gemeldetes Problem and Interne Notiz as separate fields', async ({ page }, testInfo) => {
    const vehicleBodies: unknown[] = [];
    const orderBodies: unknown[] = [];
    await page.setViewportSize({ width: 375, height: 812 });
    await mockNewCustomer(page);
    await mockVehicleCreate(page, vehicleBodies);
    const problems: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`console: ${message.text()}`);
    });
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
    page.on('response', (response) => {
      if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
    });
    const order = createMockWorkshopOrder({ id: 'order-1937', order_number: 'WO-2026-1937' });
    await mockEmptyLastOdometer(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } }) });
      }
      if (route.request().method() !== 'POST') return route.fallback();
      orderBodies.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(order) });
    });
    await mockJson(page, '/api/workshop/orders/order-1937', order);
    await mockScopeContextHandshake(page);
    await mockJson(page, '/api/me/sites', []);
    await mockJson(page, '/api/saved-views', { data: [] });
    await mockJson(page, `/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`, {});
    await mockJson(page, '/api/finance/receivables/summary', {});
    await mockJson(page, `/api/customers/${CUSTOMER_ID}/notes`, { data: [] });
    await mockJson(page, '/api/vehicles/veh-new-1/notices?status=OPEN', { data: [] });
    await page.goto(`/customers/${CUSTOMER_ID}`);

    await page.getByRole('button', { name: DE_CUSTOMERS.detail.startService }).click();
    const vehicleDialog = await fillVehicle(page);
    await vehicleDialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click();

    const dialog = page.getByRole('dialog', { name: workshopDe.orderIntake.title });
    await dialog.getByLabel(workshopDe.orderIntake.odometerPlaceholder).fill('12000');
    await dialog.getByLabel(workshopDe.orderIntake.fuelPlaceholder).fill('50');
    await dialog.getByPlaceholder(workshopDe.orderIntake.notesPlaceholder).fill('Bremsen vorne quietschen, Kunde möchte KVA');
    await dialog.getByLabel(workshopDe.orderIntake.internalNote).fill('Kunde wartet im Haus');
    await expect(dialog.getByPlaceholder(workshopDe.orderIntake.notesPlaceholder)).toBeVisible();
    await expect(dialog.getByLabel(workshopDe.orderIntake.internalNote)).toBeVisible();
    await testInfo.attach('aut1937-start-service-reported-issue-and-note-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await dialog.getByRole('button', { name: workshopDe.orderIntake.createOrder }).click();
    await expect.poll(() => orderBodies.length).toBe(1);
    expect(orderBodies[0]).toMatchObject({
      reportedIssue: 'Bremsen vorne quietschen, Kunde möchte KVA',
      notes: 'Kunde wartet im Haus',
    });
    await expect(page).toHaveURL(/\/workshop\/orders\/order-1937/);
    await expect(page.getByText(workshopDe.orderIntake.toastOrderCreated, { exact: true })).toBeVisible();
    await expect(dialog).toBeHidden();
    expect(problems).toEqual([]);
  });

  test('vehicles tab offers + Fahrzeug with the customer preset and no service dialog', async ({ page }, testInfo) => {
    const bodies: unknown[] = [];
    await page.setViewportSize({ width: 375, height: 800 });
    await mockNewCustomer(page);
    await mockVehicleCreate(page, bodies);
    await page.goto(`/customers/${CUSTOMER_ID}?tab=vehicles`);

    await expect(page.getByText(DE_CUSTOMERS.detail.tables.noVehiclesRegistered)).toBeVisible();
    const add = page.getByRole('button', { name: DE_CUSTOMERS.detail.addVehicle });
    expect((await add.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await add.scrollIntoViewIfNeeded();
    await testInfo.attach('aut1237-vehicles-tab-empty-add-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await add.click();
    const dialog = await fillVehicle(page);
    await testInfo.attach('aut1237-vehicles-tab-dialog-customer-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click();

    await expect(page.getByRole('dialog', { name: DE_VEHICLES.dialog.addTitle })).toBeHidden();
    await expect(page.getByRole('dialog', { name: workshopDe.orderIntake.title })).toBeHidden();
    expect(bodies).toHaveLength(1);
    await testInfo.attach('aut1237-vehicles-tab-after-create-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('a rejected create keeps the vehicle dialog open and opens no service dialog', async ({ page }) => {
    await mockNewCustomer(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'bad' }) })
        : route.fallback(),
    );
    await page.goto(`/customers/${CUSTOMER_ID}`);
    await page.getByRole('button', { name: DE_CUSTOMERS.detail.startService }).click();
    const dialog = await fillVehicle(page);
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click();

    await expect(dialog).toBeVisible();
    await expect(page.getByRole('dialog', { name: workshopDe.orderIntake.title })).toBeHidden();
  });
});
