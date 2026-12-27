import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' };

/**
 * AUT-739: the mechanic queue, task detail and punch bar on a phone: one column, no horizontal scroll,
 * 44px targets, and a one-tap rear camera "Photo finding".
 */
const PHONE = { width: 375, height: 812 };
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b';
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const queueItem = {
  taskId: TASK_ID,
  taskTitle: 'Demo task',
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

const taskDetail = {
  ...queueItem,
  hasOpenLaborEntry: true,
  mechanicNotes: '',
  odometer: 80000,
  vehicle: { ...queueItem.vehicle, vin: 'VIN123' },
  lineItems: [{ id: 'line-1', type: 'PART', description: 'Oil Filter', qty: 2, partExecutionStatus: 'PENDING_PICK' }],
  createdAt: '2026-08-27T10:00:00.000Z',
};

async function mockMechanicApis(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) => route.fulfill(json({ employee: { name: 'Lukas Hofer' } })));
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [queueItem] })));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(taskDetail)));
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  );
}

/** Collects page, console, failed-request and API >= 400 errors of a flow; assert `toEqual([])` at the end. */
function collectFlowErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    // Resource-load failures are covered by the response/requestfailed listeners below.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`);
  });
  page.on('requestfailed', (request) => {
    if (request.url().includes('/api/')) errors.push(`requestfailed: ${request.url()}`);
  });
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) errors.push(`${response.status()}: ${response.url()}`);
  });
  return errors;
}

/** At phone width the full title must be visible (not ellipsised) and the status chip must not sit under an action button. */
async function expectPhoneHeadReadable(page: Page) {
  const heading = page.getByRole('heading', { name: deWorkshop.mechanic.queue.title });
  expect(await heading.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const chip = await page.getByTestId('mechanic-queue-punch-chip').boundingBox();
  const buttons = await page.locator('main').getByRole('button').or(page.getByTestId('mechanic-leave-link')).evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.y < 150).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })),
  );
  expect(chip).not.toBeNull();
  for (const b of buttons) {
    const overlap = chip!.x < b.x + b.w && chip!.x + chip!.width > b.x && chip!.y < b.y + b.h && chip!.y + chip!.height > b.y;
    expect(overlap).toBe(false);
  }
}

async function expectPhoneLayout(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  // Every visible control in the page content (the fixed bottom bar has its own spec) is at least 44px high.
  const small = await page.locator('main').evaluate((main) =>
    Array.from(main.querySelectorAll<HTMLElement>('button, a[href], input:not([type=hidden]):not([type=file]), textarea, select'))
      .filter((element) => element.getClientRects().length > 0)
      .filter((element) => element.getBoundingClientRect().height < 43.5)
      .map((element) => element.getAttribute('aria-label') ?? element.textContent?.trim() ?? element.tagName),
  );
  expect(small).toEqual([]);
}

test.describe('Mechanic phone view (AUT-739)', () => {
  test.use({ viewport: PHONE });

  test('queue: punch bar, search and task card fit a phone', async ({ page }, testInfo) => {
    await mockMechanicApis(page);
    await new AutoCorePage(page, '').navigate('/mechanic/queue');

    await expect(page.getByText('Demo task')).toBeVisible();
    await expectPhoneLayout(page);
    await testInfo.attach('mechanic-queue-375x812', { body: await page.screenshot(), contentType: 'image/png' });
  });

  for (const viewport of [
    { width: 768, height: 1024 },
    { width: 1024, height: 768 },
  ]) {
    test.describe(`touch ${viewport.width}x${viewport.height}`, () => {
    test.use({ hasTouch: true });
    test(`tablet ${viewport.width}x${viewport.height}: nav is visible, 44px, search opens by tap (AUT-1493)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const errors = collectFlowErrors(page);
      await mockMechanicApis(page);
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })));
      await new AutoCorePage(page, '').navigate('/mechanic/queue');

      const nav = page.getByRole('navigation', { name: 'Schnellzugriff' });
      await expect(nav).toBeVisible();
      for (const name of ['Aufgaben', 'Stempeln', 'Befund', 'Suche']) {
        const target = nav.getByRole(name === 'Aufgaben' ? 'link' : 'button', { name });
        await expect(target).toBeVisible();
        expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
      }
      await nav.getByRole('button', { name: 'Suche' }).tap();
      await expect(page.getByRole('dialog')).toBeVisible();
      await testInfo.attach(`mechanic-tablet-nav-search-${viewport.width}x${viewport.height}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(errors).toEqual([]);
    });
    });
  }

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1024, height: 768 },
  ]) {
    test(`WHEN the punch sheet opens at ${viewport.width}px THEN it names the person and offers sign-out (AUT-3023)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await mockMechanicApis(page);
      await new AutoCorePage(page, '').navigate('/mechanic/queue');

      await page.getByRole('button', { name: 'Stempeln' }).click();
      const sheet = page.getByRole('dialog');
      await expect(sheet.getByRole('heading', { name: 'Zeiterfassung – Lukas Hofer' })).toBeVisible();
      const signOut = sheet.getByRole('button', { name: 'Abmelden' });
      await expect(signOut).toBeInViewport();
      await expect.poll(async () => Math.round((await signOut.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
      await testInfo.attach(`mechanic-punch-sheet-person-de-${viewport.width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      });
    });
  }

  test('queue: first card in the upper third, punching only in the bottom bar at 390x844 (AUT-1494)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const errors = collectFlowErrors(page);
    await mockMechanicApis(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })));
    await new AutoCorePage(page, '').navigate('/mechanic/queue');

    const card = page.getByRole('link', { name: /Demo task/ });
    await expect(card).toBeVisible();
    expect((await card.boundingBox())?.y).toBeLessThan(250);
    await expectPhoneHeadReadable(page);
    // The head has no punch buttons; only the status chip and the bottom bar "Stempeln".
    await expect(page.locator('main').getByRole('button', { name: 'Pause' })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Stempeln' })).toHaveCount(1);
    await testInfo.attach('mechanic-queue-compact-head-de-390x844', { body: await page.screenshot(), contentType: 'image/png' });

    await expect(page.getByTestId('mechanic-queue-punch-chip')).toContainText('Eingestempelt');
    await page.getByRole('button', { name: 'Stempeln' }).click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Pause' })).toBeVisible();
    await testInfo.attach('mechanic-queue-punch-sheet-de-390x844', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });

  test('queue: with the tyre scan button the title stays on one line and the card above 250 px at 390x844 (AUT-1494)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => window.localStorage.setItem('e2e-tyre-qr-scan-enabled', 'true'));
    const errors = collectFlowErrors(page);
    await mockMechanicApis(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })));
    await new AutoCorePage(page, '').navigate('/mechanic/queue');

    await expect(page.getByRole('button', { name: deWorkshop.mechanic.queue.scanLabel })).toBeVisible();
    const heading = page.getByRole('heading', { name: deWorkshop.mechanic.queue.title });
    expect((await heading.boundingBox())?.height).toBeLessThan(40);
    const card = page.getByRole('link', { name: /Demo task/ });
    await expect(card).toBeVisible();
    expect((await card.boundingBox())?.y).toBeLessThan(250);
    await expectPhoneHeadReadable(page);
    await expectPhoneLayout(page);
    await testInfo.attach('mechanic-queue-scan-head-de-390x844', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });

  for (const viewport of [
    { width: 1024, height: 700 },
    { width: 1100, height: 800 },
    { width: 1280, height: 800 },
  ]) {
    test(`queue: head wraps, title visible, punch bar kept, no overlap at ${viewport.width}x${viewport.height} (AUT-2608)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const errors = collectFlowErrors(page);
      await mockMechanicApis(page);
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })));
      await new AutoCorePage(page, '').navigate('/mechanic/queue');

      const heading = page.getByRole('heading', { name: deWorkshop.mechanic.queue.title });
      await expect(heading).toBeVisible();
      const headingBox = await heading.boundingBox();
      expect(headingBox!.width).toBeGreaterThan(100);
      expect(headingBox!.height).toBeLessThan(80);

      // The full punch bar stays in the head from lg up and its state badge is not covered.
      const main = page.locator('main');
      const badge = main.getByText('Eingestempelt', { exact: true }).first();
      await expect(badge).toBeVisible();
      await expect(main.getByRole('button', { name: 'Pause' })).toBeVisible();
      const badgeBox = await badge.boundingBox();
      const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
        a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
      expect(overlaps(headingBox!, badgeBox!)).toBe(false);
      await expect(main.getByText('Ihre aktiven Aufträge. Tippen Sie auf eine Aufgabe, um sie zu öffnen.')).toHaveCount(0);
      await expectPhoneLayout(page);
      await testInfo.attach(`mechanic-queue-head-wrap-de-${viewport.width}x${viewport.height}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(errors).toEqual([]);
    });
  }

  test('queue: scan button and punch bar fit together at 1024x700 (AUT-2608)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1024, height: 700 });
    await page.addInitScript(() => window.localStorage.setItem('e2e-tyre-qr-scan-enabled', 'true'));
    await mockMechanicApis(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })));
    await new AutoCorePage(page, '').navigate('/mechanic/queue');

    await expect(page.getByRole('button', { name: deWorkshop.mechanic.queue.scanLabel })).toBeVisible();
    await expect(page.locator('main').getByRole('button', { name: 'Pause' })).toBeVisible();
    expect((await page.getByRole('heading', { name: deWorkshop.mechanic.queue.title }).boundingBox())!.width).toBeGreaterThan(100);
    await expectPhoneLayout(page);
    await testInfo.attach('mechanic-queue-head-scan-de-1024x700', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('queue 375x812: full title, one-line shell head, same card layout (AUT-2608)', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE);
    const errors = collectFlowErrors(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill(
        json({
          data: [
            queueItem,
            { ...queueItem, taskId: 'task-2', sequence: 2, taskTitle: 'Replace front brake pads and discs incl. road test' },
            { ...queueItem, taskId: 'task-3', sequence: 0, taskTitle: 'Short' },
          ],
        }),
      ),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
      route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })));
    await new AutoCorePage(page, '').navigate('/mechanic/queue');

    const heading = page.getByRole('heading', { name: deWorkshop.mechanic.queue.title });
    await expect(heading).toBeVisible();
    expect(await heading.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    // Shell head: brand and "Abmelden" share one row.
    const brand = await page.getByText('ACP', { exact: true }).boundingBox();
    const signOut = await page.getByRole('button', { name: 'Abmelden' }).boundingBox();
    expect(Math.abs(brand!.y + brand!.height / 2 - (signOut!.y + signOut!.height / 2))).toBeLessThan(12);

    // Every card: number (if any) and title on the same row, title right of the number.
    const rows = page.getByTestId('mechanic-queue-card-title-row');
    await expect(rows).toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      const row = rows.nth(i);
      const title = await row.getByRole('heading').boundingBox();
      const number = row.locator('span').first();
      if (await number.count()) {
        const n = await number.boundingBox();
        expect(n!.x + n!.width).toBeLessThanOrEqual(title!.x + 1);
        expect(Math.abs(n!.y + n!.height / 2 - (title!.y + title!.height / 2))).toBeLessThan(12);
      }
    }
    await expectPhoneLayout(page);
    await testInfo.attach('mechanic-queue-head-cards-de-375x812', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });

  test('queue: tablet head keeps the title on one line (AUT-1494)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    const errors = collectFlowErrors(page);
    await mockMechanicApis(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })));
    await new AutoCorePage(page, '').navigate('/mechanic/queue');

    await test.step('tablet head keeps the title on one line', async () => {
      const heading = page.getByRole('heading', { name: deWorkshop.mechanic.queue.title });
      await expect(heading).toBeVisible();
      expect((await heading.boundingBox())?.height).toBeLessThan(40);
      await testInfo.attach('mechanic-queue-head-de-768x1024', { body: await page.screenshot(), contentType: 'image/png' });
    });

    await test.step('tablet queue fits without overflow and with 44px controls', async () => {
      await expect(page.getByText('Demo task')).toBeVisible();
      await expectPhoneLayout(page);
      expect(errors).toEqual([]);
    });
  });

  test('task detail: requested parts show Angefordert, staged show Bereitgelegt, no prices (AUT-1483)', async ({ page }, testInfo) => {
    await mockMechanicApis(page);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) =>
      route.fulfill(
        json({
          ...taskDetail,
          lineItems: [
            { id: 'line-1', type: 'PART', description: 'Ölfilter Continental', qty: 1, partExecutionStatus: 'PENDING_PICK' },
            { id: 'line-2', type: 'PART', description: 'Spezialdichtung', qty: 2, partExecutionStatus: 'REQUESTED' },
            { id: 'line-3', type: 'PART', description: 'Luftfilter', qty: 1, partExecutionStatus: 'STAGED' },
          ],
        }),
      ),
    );
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

    await expect(page.getByText('Spezialdichtung')).toBeVisible();
    await expect(page.getByText('Angefordert', { exact: true })).toHaveCount(2);
    await expect(page.getByText('Bereitgelegt', { exact: true })).toHaveCount(1);
    await expect(page.getByText('€')).toHaveCount(0);
    await expectPhoneLayout(page);
    await testInfo.attach('mechanic-parts-requested-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });

  test('request a part: server PART_REQUEST_DESCRIPTION_TOO_LONG shows at the description field (AUT-2318)', async ({ page }, testInfo) => {
    await mockMechanicApis(page);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/part-suggestions`), (route) => route.fulfill(json({ data: [] })));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/parts`), (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'PART_REQUEST_VALIDATION_FAILED',
          message: ['description must be at most 500 characters'],
          field_issues: [{ field: 'description', code: 'PART_REQUEST_DESCRIPTION_TOO_LONG' }],
        }),
      }),
    );
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

    const copy = deWorkshop.mechanic.taskDetail.requestPart;
    await page.getByRole('button', { name: deWorkshop.mechanic.taskDetail.parts.request }).click();
    await page.getByRole('combobox', { name: new RegExp(copy.search) }).fill('x'.repeat(501));
    await page.getByRole('button', { name: copy.submit }).click();

    await expect(page.getByText(deWorkshop.mechanic.taskDetail.partRequest.validation.descriptionTooLong)).toBeVisible();
    await testInfo.attach('mechanic-part-request-description-too-long-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('request a part by free text only, no part number (AUT-1483, AUT-1484)', async ({ page }, testInfo) => {
    const problems: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text()}`);
    });
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    page.on('requestfailed', (request) => {
      if (request.url().includes('/api/mechanic/')) problems.push(`requestfailed: ${request.url()}`);
    });
    page.on('response', (response) => {
      if (response.url().includes('/api/mechanic/') && response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
    });

    await mockMechanicApis(page);
    let requested = false;
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) =>
      route.fulfill(
        json({
          ...taskDetail,
          lineItems: requested
            ? [{ id: 'line-9', type: 'PART', description: 'Ölfilter Continental', qty: 1, partExecutionStatus: 'PENDING_PICK' }]
            : [],
        }),
      ),
    );
    let payload: unknown = null;
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/parts`), (route) => {
      requested = true;
      payload = route.request().postDataJSON();
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'line-9', itemNo: '', description: 'Ölfilter Continental', qty: 1, partExecutionStatus: 'REQUESTED' }),
      });
    });
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

    await page.getByRole('button', { name: deWorkshop.mechanic.taskDetail.parts.request }).click();
    await page.getByRole('combobox', { name: new RegExp(deWorkshop.mechanic.taskDetail.requestPart.search) }).fill('Ölfilter Continental');
    await page.getByRole('button', { name: deWorkshop.mechanic.taskDetail.requestPart.submit }).click();

    await expect(page.getByText(deWorkshop.mechanic.taskDetail.partRequest.toast.submitted)).toBeVisible();
    await expect(page.getByText('Angefordert', { exact: true })).toBeVisible();
    expect(payload).toEqual({ description: 'Ölfilter Continental', qty: 1 });
    expect(problems).toEqual([]);
    await testInfo.attach('mechanic-part-request-free-text-submitted-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });

  test('request a part by search: suggestions without prices, pick, submit with part number (AUT-1484)', { tag: ['@golden-stock', '@golden-workshop'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    const problems: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text()}`);
    });
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    page.on('response', (response) => {
      if (response.url().includes('/api/mechanic/') && response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
    });
    await mockMechanicApis(page);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/part-suggestions`), (route) =>
      route.fulfill(
        json({
          data: [
            { sku: 'OF-1013-CON', name: 'Ölfilter Continental', ean: '4011234567890', inStock: true },
            { sku: 'OF-1013-BOS', name: 'Ölfilter Bosch', ean: null, inStock: false },
          ],
        }),
      ),
    );
    let payload: unknown = null;
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/parts`), (route) => {
      payload = route.request().postDataJSON();
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'line-9', itemNo: 'OF-1013-CON', description: 'Ölfilter Continental', qty: 2, partExecutionStatus: 'PENDING_PICK' }),
      });
    });
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

    const copy = deWorkshop.mechanic.taskDetail.requestPart;
    await page.getByRole('button', { name: deWorkshop.mechanic.taskDetail.parts.request }).click();
    await page.getByRole('combobox', { name: new RegExp(copy.search) }).fill('ölfilter');
    await expect(page.getByText(copy.inStock, { exact: true })).toBeVisible();
    await expect(page.getByText(copy.outOfStock, { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog').getByText('€')).toHaveCount(0);
    await testInfo.attach('mechanic-part-request-suggestions-de-768', { body: await page.screenshot(), contentType: 'image/png' });

    await page.getByRole('button', { name: /Ölfilter Continental/ }).click();
    await page.getByRole('button', { name: copy.quantityIncrease }).click();
    await expect(page.getByText(copy.partNo.replace('{{itemNo}}', 'OF-1013-CON'))).toBeVisible();
    await testInfo.attach('mechanic-part-request-picked-de-768', { body: await page.screenshot(), contentType: 'image/png' });
    await page.getByRole('button', { name: copy.submit }).click();

    await expect(page.getByText(deWorkshop.mechanic.taskDetail.partRequest.toast.submitted)).toBeVisible();
    expect(payload).toEqual({ itemNo: 'OF-1013-CON', description: 'Ölfilter Continental', qty: 2 });
    expect(problems).toEqual([]);
  });

  test('request a part: empty submit shows all field errors at once and sends nothing (AUT-1484)', async ({ page }, testInfo) => {
    await mockMechanicApis(page);
    let partCalls = 0;
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/parts`), (route) => {
      partCalls += 1;
      return route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/part-suggestions`), (route) => route.fulfill(json({ data: [] })));
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

    const copy = deWorkshop.mechanic.taskDetail.requestPart;
    const validation = deWorkshop.mechanic.taskDetail.partRequest.validation;
    await page.getByRole('button', { name: deWorkshop.mechanic.taskDetail.parts.request }).click();
    await expect(page.getByText(copy.requiredLegend)).toBeVisible();
    await page.getByRole('spinbutton').fill('0');
    await page.getByRole('button', { name: copy.submit }).click();

    await expect(page.getByText(validation.descriptionRequired)).toBeVisible();
    await expect(page.getByText(validation.quantityMin)).toBeVisible();
    expect(partCalls).toBe(0);
    await testInfo.attach('mechanic-part-request-field-errors-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    await page.getByRole('combobox', { name: new RegExp(copy.search) }).fill('Spezialdichtung');
    await expect(page.getByText(copy.noMatch)).toBeVisible();
    await testInfo.attach('mechanic-part-request-no-match-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  for (const viewport of [PHONE, { width: 768, height: 1024 }]) {
    test(`task detail ${viewport.width}px: Complete asks first, is 16px apart from Pause, sends nothing on cancel, no errors`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const problems: string[] = [];
      page.on('console', (message) => {
        // Resource-load failures are covered by the response/requestfailed listeners below (scoped to the mechanic API).
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text()}`);
      });
      page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
      page.on('requestfailed', (request) => {
        if (request.url().includes('/api/mechanic/')) problems.push(`requestfailed: ${request.url()}`);
      });
      page.on('response', (response) => {
        if (response.url().includes('/api/mechanic/') && response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
      });

      await mockMechanicApis(page);
      let completeCalls = 0;
      await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/complete`), (route) => {
        completeCalls += 1;
        return route.fulfill(json({}));
      });
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

      const pause = page.getByRole('button', { name: deWorkshop.mechanic.taskDetail.header.pause });
      const complete = page.getByRole('button', { name: deWorkshop.mechanic.taskDetail.header.complete });
      await expect(complete).toBeVisible();
      const [pauseBox, completeBox] = await Promise.all([pause.boundingBox(), complete.boundingBox()]);
      const sameRow = Math.abs(pauseBox!.y - completeBox!.y) < 4;
      const gap = sameRow
        ? Math.abs(completeBox!.x - (pauseBox!.x + pauseBox!.width))
        : Math.abs(completeBox!.y - (pauseBox!.y + pauseBox!.height));
      expect(gap).toBeGreaterThanOrEqual(15.5);
      await testInfo.attach(`mechanic-task-actions-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' });

      await complete.click();
      const copy = deWorkshop.mechanic.taskDetail.complete;
      await expect(page.getByRole('alertdialog').getByText(copy.title)).toBeVisible();
      await testInfo.attach(`mechanic-complete-confirm-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' });

      await page.getByRole('button', { name: deWorkshop.actions.cancel }).click();
      await expect(page.getByRole('alertdialog')).toBeHidden();
      expect(completeCalls).toBe(0);
      expect(problems).toEqual([]);
    });
  }

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
  ]) {
    test(`WHEN the task is scrolled to its end at ${viewport.width}px THEN plate, time and main action stay in a slim bar (AUT-3211)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const errors = collectFlowErrors(page);
      await mockMechanicApis(page);
      const parts = Array.from({ length: 10 }, (_, i) => ({ id: `line-${i}`, type: 'PART', description: `Part ${i}`, qty: 1, partExecutionStatus: 'CONSUMED' }));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) =>
        route.fulfill(json({ ...taskDetail, laborStartedAt: new Date().toISOString(), laborMinutesTotal: 36, lineItems: parts })),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${queueItem.vehicle.id}/notices`), (route) => route.fulfill(json([])));
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`);

      const header = deWorkshop.mechanic.taskDetail.header;
      const bar = page.getByRole('region', { name: deWorkshop.mechanic.taskDetail.stickyBar.aria });
      await expect(page.getByRole('button', { name: header.complete })).toBeVisible();
      await expect(bar).toHaveCount(0);

      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect(bar).toBeInViewport();
      await expect(bar.getByText(queueItem.vehicle.plate)).toBeInViewport();
      await expect(bar).toContainText('0,6');
      const complete = bar.getByRole('button', { name: `${header.complete}, ${queueItem.vehicle.plate}` });
      await expect(complete).toBeInViewport();
      const navigation = page.getByRole('navigation', { name: 'Schnellzugriff' });
      const refreshButton = page.getByRole('button', { name: deWorkshop.mechanic.taskDetail.refreshTask });
      await expect(async () => {
        for (const target of [complete, bar.getByRole('button', { name: `${header.pause}, ${queueItem.vehicle.plate}` })]) {
          const targetBox = (await target.boundingBox())!;
          expect(targetBox.height).toBeGreaterThanOrEqual(43.5);
          expect(targetBox.width).toBeGreaterThanOrEqual(43.5);
        }
        const barBox = (await bar.boundingBox())!;
        expect(barBox.height).toBeLessThanOrEqual(64);
        expect(barBox.y + barBox.height).toBeLessThanOrEqual((await navigation.boundingBox())!.y + 1);
        // The last control of the page is not under the bar.
        const refresh = (await refreshButton.boundingBox())!;
        expect(refresh.y + refresh.height).toBeLessThanOrEqual(barBox.y);
      }).toPass();
      await testInfo.attach(`mechanic-task-sticky-bar-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' });

      // Typing (on-screen keyboard open): the bar makes room.
      const notes = page.locator('main textarea').first();
      await notes.focus();
      await expect(bar).toHaveCount(0);
      await notes.blur();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await complete.click();
      await expect(page.getByRole('alertdialog').getByText(deWorkshop.mechanic.taskDetail.complete.title)).toBeVisible();
      expect(errors).toEqual([]);
    });
  }
});
