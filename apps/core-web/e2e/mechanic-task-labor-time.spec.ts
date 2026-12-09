import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { trackErrors } from './utils/track-errors';
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' };

/**
 * AUT-1498: the task header shows when work started and the booked time against the Vorgabezeit,
 * and warns once the Vorgabe is reached. No prices.
 */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b';
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const labor = deWorkshop.mechanic.taskDetail.header.labor;

const queueItem = {
  taskId: TASK_ID,
  taskTitle: 'Ölservice',
  taskStatus: 'IN_PROGRESS',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0004',
  reportedComplaint: null,
  vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, plate: 'W-12345AB' },
  bay: { id: 'bay-1', name: 'Bay 01' },
  sequence: 1,
  scheduledDate: '2026-08-27',
  partLines: [],
  updatedAt: '2026-08-27T10:00:00.000Z',
};

function taskDetail(laborMinutesTotal: number) {
  return {
    ...queueItem,
    hasOpenLaborEntry: true,
    laborStartedAt: new Date(Date.now() - 24 * 60_000).toISOString(),
    laborMinutesTotal,
    mechanicNotes: '',
    odometer: 80000,
    vehicle: { ...queueItem.vehicle, vin: 'VIN123' },
    lineItems: [
      { id: 'line-1', type: 'LABOR', itemNo: 'AW', description: 'Motoröl und Ölfilter wechseln', qty: 0.6 },
    ],
    createdAt: '2026-08-27T10:00:00.000Z',
  };
}

async function mockApis(page: Page, laborMinutesTotal: number) {
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/vehicles/v1/notices']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [queueItem] })));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) =>
    route.fulfill(json(taskDetail(laborMinutesTotal))),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  );
}

test.describe('Mechanic task labor time (AUT-1498)', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('running task shows start time and booked vs planned hours, no prices', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockApis(page, 24);
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

    const box = page.getByTestId('task-labor-time');
    await expect(box).toContainText(/läuft seit \d{2}:\d{2}/);
    await expect(box).toContainText('gesamt 0,4 von 0,6 Std.');
    await expect(box).not.toContainText(/€|EUR/);
    await expect(page.getByText(labor.overrun)).toHaveCount(0);
    expect(errors, 'console, page and network errors').toEqual([]);
    await testInfo.attach('mechanic-labor-time-running-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('reaching the Vorgabe warns and leads to the finding block', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockApis(page, 40);
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

    await expect(page.getByTestId('task-labor-time')).toContainText('gesamt 0,7 von 0,6 Std.');
    await expect(page.getByText(labor.overrun)).toBeVisible();
    await testInfo.attach('mechanic-labor-time-overrun-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    await page.getByRole('button', { name: labor.overrunAction }).click();
    await expect(page.locator('#mechanic-finding-notes')).toBeFocused();
    expect(errors, 'console, page and network errors').toEqual([]);
  });
});
