import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' };

/** AUT-1488: photos taken in the finding block go to the advisor as media_ids. */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b';
const OLD_MEDIA_ID = '22222222-2222-4222-8222-222222222222';
const MEDIA_ID = '11111111-1111-4111-8111-111111111111';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const t = deWorkshop.mechanic.taskDetail;
/** Console errors, uncaught page errors and failed mechanic API responses of the flow (unmocked shell calls are not part of it). */
function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/mechanic')) errors.push(`${response.status()} ${response.url()}`);
  });
  return errors;
}
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

const taskDetail = {
  taskId: TASK_ID,
  taskTitle: 'Bremsen prüfen',
  taskStatus: 'IN_PROGRESS',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0004',
  reportedComplaint: null,
  vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, plate: 'W-12345AB', vin: 'VIN123' },
  bay: null,
  sequence: 1,
  scheduledDate: null,
  partLines: [],
  hasOpenLaborEntry: true,
  mechanicNotes: 'Bremsscheibe verschlissen',
  odometer: 80000,
  lineItems: [],
  createdAt: '2026-08-27T10:00:00.000Z',
  updatedAt: '2026-08-27T10:00:00.000Z',
};

async function mockApis(page: Page, findingBodies: unknown[], uploadStatus = 200, existingMediaIds: string[] = []) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })));
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json({ ...taskDetail, mediaIds: existingMediaIds })));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/diagnostics`), (route) =>
    route.fulfill(json({ taskId: TASK_ID, mechanicNotes: taskDetail.mechanicNotes })),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/media/uploads`), (route) =>
    route.fulfill(
      json({ uploadUrl: 'https://storage.test/upload', formFields: { key: 'k' }, storageKey: 'k', storageBucket: 'b' }),
    ),
  );
  await page.route('https://storage.test/upload', (route) => route.fulfill({ status: uploadStatus, body: '' }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/media`), (route) =>
    route.fulfill(json({ id: MEDIA_ID }, 201)),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/findings`), (route) => {
    findingBodies.push(route.request().postDataJSON());
    return route.fulfill(json({ proposalId: 'p1', traceId: 't1', actionType: 'workshop_order.mechanic_finding' }, 201));
  });
}

async function takePhoto(page: Page) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: t.media.photoFinding }).click(),
  ]);
  await chooser.setFiles({ name: 'bremsscheibe.png', mimeType: 'image/png', buffer: PNG });
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Finding photos ${viewport.width}`, () => {
    test.use({ viewport });

    test('photo is previewed and sent as media_ids with the finding', async ({ page }, testInfo) => {
      const bodies: unknown[] = [];
      const errors = trackErrors(page);
      await mockApis(page, bodies);
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

      await takePhoto(page);
      const preview = page.getByRole('img', { name: 'bremsscheibe.png' });
      await expect(preview).toBeVisible();
      await expect(page.getByText('1 Datei wird mit dem Befund gesendet')).toBeVisible();
      await testInfo.attach(`mechanic-finding-photo-attached-de-${viewport.width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      await page.getByRole('button', { name: t.diagnostics.sendFinding }).click();
      await expect(page.getByText(t.finding.toast.sentToAdvisor)).toBeVisible();
      expect(bodies).toEqual([{ command_id: expect.any(String), media_ids: [MEDIA_ID] }]);
      // Sent photos are not attached to the next finding.
      await expect(page.getByRole('list', { name: t.media.attachedList })).toHaveCount(0);
      await expect(page.getByText('1 Datei wird mit dem Befund gesendet')).toHaveCount(0);
      expect(errors).toEqual([]);
      await testInfo.attach(`mechanic-finding-photo-sent-de-${viewport.width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    });
  });
}

test.describe('Finding photos states', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('without a photo the finding is sent without media_ids', async ({ page }, testInfo) => {
    const bodies: unknown[] = [];
    const errors = trackErrors(page);
    await mockApis(page, bodies);
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

    await expect(page.getByRole('list', { name: t.media.attachedList })).toHaveCount(0);
    await page.getByRole('button', { name: t.diagnostics.sendFinding }).click();
    await expect(page.getByText(t.finding.toast.sentToAdvisor)).toBeVisible();
    expect(bodies).toEqual([{ command_id: expect.any(String) }]);
    expect(errors).toEqual([]);
    await testInfo.attach('mechanic-finding-no-photo-sent-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });

  test('earlier task photo stays attached next to a new photo', async ({ page }, testInfo) => {
    const bodies: unknown[] = [];
    await mockApis(page, bodies, 200, [OLD_MEDIA_ID]);
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

    await expect(page.getByText('1 Datei wird mit dem Befund gesendet')).toBeVisible();
    await takePhoto(page);
    await expect(page.getByText('2 Dateien werden mit dem Befund gesendet')).toBeVisible();
    await testInfo.attach('mechanic-finding-earlier-and-new-photo-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    await page.getByRole('button', { name: t.diagnostics.sendFinding }).click();
    await expect(page.getByText(t.finding.toast.sentToAdvisor)).toBeVisible();
    expect(bodies).toEqual([{ command_id: expect.any(String), media_ids: [OLD_MEDIA_ID, MEDIA_ID] }]);
  });

  test('second finding after a send carries no photos', async ({ page }) => {
    const bodies: unknown[] = [];
    await mockApis(page, bodies);
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

    await takePhoto(page);
    await page.getByRole('button', { name: t.diagnostics.sendFinding }).click();
    await expect(page.getByText(t.finding.toast.sentToAdvisor)).toBeVisible();
    await expect(page.getByRole('list', { name: t.media.attachedList })).toHaveCount(0);

    // AUT-1487: the same text is not sent twice; a changed text enables "Ergänzung senden".
    await expect(page.getByRole('button', { name: t.diagnostics.sendAddition })).toBeDisabled();
    await page.getByPlaceholder(t.diagnostics.placeholder).fill('Bremsscheibe verschlissen, Ergänzung');
    await page.getByRole('button', { name: t.diagnostics.sendAddition }).click();
    await expect.poll(() => bodies.length).toBe(2);
    expect(bodies[1]).toEqual({ command_id: expect.any(String), media_ids: [] });
  });

  test('failed upload shows the error and attaches nothing', async ({ page }, testInfo) => {
    const bodies: unknown[] = [];
    await mockApis(page, bodies, 500);
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

    await takePhoto(page);
    await expect(page.getByText(t.media.failed)).toBeVisible();
    await expect(page.getByRole('img', { name: 'bremsscheibe.png' })).toHaveCount(0);
    await testInfo.attach('mechanic-finding-photo-upload-failed-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });
});
