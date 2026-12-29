import { test, expect, type Page, type Request } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories';
import { DE_COMMON } from './helpers/de-common';
import { deVehicleStock } from '../src/test/de-vehicleStock';
import { openMoreDetails } from './utils/workshop-order-page'

const PREP = deVehicleStock.stockPrepDialog;

async function mockVehicle(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/veh-1'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'veh-1',
        make: 'Fiat',
        model: '500',
        year: 2019,
        vin: 'ZFA31200000000001',
        stock_status: 'IN_STOCK',
        cost_basis: '9000.00',
        mileage: 21800,
        color: 'Weiß',
        key_number: null,
        registration_certificate_no: null,
        reserved_for_customer: null,
        ledger_entries: [],
      }),
    }),
  );
}

/** Records every order and task POST; the order answer is configurable. */
async function mockWorkshop(page: Page, orderStatus = 201) {
  const orderPosts: Request[] = [];
  const taskTitles: string[] = [];
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    orderPosts.push(route.request());
    if (orderStatus !== 201) {
      return route.fulfill({ status: orderStatus, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) });
    }
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify(createMockWorkshopOrder({ id: 'wo-1' })),
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-1/tasks'), async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    taskTitles.push((route.request().postDataJSON() as { title: string }).title);
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: `t-${taskTitles.length}` }) });
  });
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets/), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
  );
  // The order page mirrors what was posted: the Fiat, its tasks and its window.
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-1'), (route) => {
    const posted = orderPosts[0]?.postDataJSON() as { scheduledStartAt?: string; scheduledEndAt?: string } | undefined;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...createMockWorkshopOrder({
          id: 'wo-1',
          purpose: 'STOCK_PREP',
          vehicle: createMockVehicle({ id: 'veh-1', make: 'Fiat', model: '500', year: 2019, plate: 'W-FIAT 5' }),
          tasks: taskTitles.map((title, index) => ({ id: `t-${index + 1}`, title, done: false, status: 'NOT_STARTED', lineItems: [], mechanicNotes: '' })),
        } as never),
        customer: null,
        scheduledStartAt: posted?.scheduledStartAt ?? null,
        scheduled_start_at: posted?.scheduledStartAt ?? null,
        scheduledEndAt: posted?.scheduledEndAt ?? null,
        scheduled_end_at: posted?.scheduledEndAt ?? null,
      }),
    });
  });
  return { orderPosts, taskTitles };
}

async function openDialog(page: Page) {
  await new AutoCorePage(page, deVehicleStock.stockDetail.sell).navigate('/vehicle-stock/veh-1');
  await page.getByRole('button', { name: deVehicleStock.stockDetail.stockPrep }).click();
  const dialog = page.getByRole('dialog', { name: PREP.title });
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const width of [1280, 375]) {
  test.describe(`AUT-1704 stock prep dialog at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('WHEN Bestandsaufbereitung is clicked and the dialog is cancelled THEN no order is created', async ({ page }, testInfo) => {
      await mockVehicle(page);
      const { orderPosts } = await mockWorkshop(page);
      const dialog = await openDialog(page);
      await expect(dialog.getByRole('button', { name: PREP.submit })).toBeDisabled();
      await testInfo.attach(`stock-prep-dialog-open-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });

      await dialog.getByRole('button', { name: DE_COMMON.actions.cancel }).click();
      await expect(dialog).toBeHidden();
      await expect(page).toHaveURL(/\/vehicle-stock\/veh-1$/);
      expect(orderPosts).toHaveLength(0);
      await testInfo.attach(`stock-prep-cancelled-no-order-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN scopes and a due date are confirmed THEN the order has tasks, a promised end and no fuel level', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
      await mockVehicle(page);
      const { orderPosts, taskTitles } = await mockWorkshop(page);
      const dialog = await openDialog(page);

      await dialog.getByLabel(PREP.scopes.prep).check();
      await dialog.getByLabel(PREP.scopes.pickerl).check();
      await dialog.getByLabel(PREP.budget).fill('450');
      const due = new Date();
      due.setDate(due.getDate() + 3);
      const dueIso = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`;
      await dialog.getByLabel(PREP.dueDate).fill(dueIso);
      await expect(dialog.getByRole('button', { name: PREP.submit })).toBeEnabled();
      await testInfo.attach(`stock-prep-dialog-filled-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });

      await dialog.getByRole('button', { name: PREP.submit }).click();
      await expect(page).toHaveURL(/\/workshop\/orders\/wo-1$/);
      // The promised end is one of the further details of the order.
      const aside = await openMoreDetails(page);
      await expect(aside.getByText('Zugesagter Termin', { exact: true })).toBeVisible();
      await expect(aside).toContainText(new RegExp(`\\b${due.getDate()}\\.`));
      await expect(page.getByText('Fiat').first()).toBeVisible();
      const prepTask = page.getByText(PREP.scopes.prep, { exact: true });
      const pickerlTask = page.getByText(PREP.scopes.pickerl, { exact: true });
      await expect(prepTask).toBeVisible();
      await expect(pickerlTask).toBeVisible();
      await expect(page.getByText('Reifensätze werden geladen')).toHaveCount(0);
      await page.evaluate(() => window.scrollTo(0, 0));
      await testInfo.attach(`stock-prep-order-promised-date-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      await prepTask.scrollIntoViewIfNeeded();
      expect(orderPosts).toHaveLength(1);
      const body = orderPosts[0].postDataJSON() as Record<string, unknown>;
      expect(body).toMatchObject({ vehicleId: 'veh-1', purpose: 'STOCK_PREP', odometer: 21800 });
      expect(body).not.toHaveProperty('fuelLevel');
      expect(new Date(body.scheduledEndAt as string).getFullYear()).toBe(due.getFullYear());
      expect(body.notes).toContain('450');
      expect(taskTitles).toEqual([PREP.scopes.prep, PREP.scopes.pickerl]);
      await testInfo.attach(`stock-prep-order-created-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN the order request fails THEN an error shows and the dialog stays open', async ({ page }, testInfo) => {
      await mockVehicle(page);
      await mockWorkshop(page, 409);
      const dialog = await openDialog(page);
      await dialog.getByLabel(PREP.scopes.service).check();
      await dialog.getByRole('button', { name: PREP.submit }).click();
      const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: 'steht im Konflikt' }).first();
      await expect(toast).toBeVisible();
      await expect(toast).toBeInViewport({ ratio: 1 });
      await expect(dialog).toBeVisible();
      await testInfo.attach(`stock-prep-error-de-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    });
  });
}

test('AUT-1704: WHEN Bestandsaufbereitung runs from Cmd+K THEN the dialog opens, no order is posted, and closing drops ?prep', async ({ page }, testInfo) => {
  await mockVehicle(page);
  const { orderPosts } = await mockWorkshop(page);
  await new AutoCorePage(page, deVehicleStock.stockDetail.sell).navigate('/vehicle-stock/veh-1');
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog');
  await palette.getByText(deVehicleStock.stockDetail.stockPrep).click();
  const dialog = page.getByRole('dialog', { name: PREP.title });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/vehicle-stock\/veh-1\?prep=1$/);
  expect(orderPosts).toHaveLength(0);
  await testInfo.attach('stock-prep-cmdk-dialog-open-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

  await dialog.getByRole('button', { name: DE_COMMON.actions.cancel }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/vehicle-stock\/veh-1$/);
  expect(orderPosts).toHaveLength(0);
});
