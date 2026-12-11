import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' };

/** AUT-2212: a mechanic opens the push settings from the queue header; own data only, phone layout. */
const PHONE = { width: 375, height: 812 };
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const t = deSettings.notifications;

async function mockMechanicShell(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })));
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })));
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/devices'), (route) => route.fulfill(json([])));
}

async function expectPhoneLayout(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const small = await page.getByRole('dialog').evaluate((main) =>
    Array.from(main.querySelectorAll<HTMLElement>('button:not([role=checkbox]), a[href], input:not([type=hidden])'))
      .filter((element) => element.getClientRects().length > 0)
      .filter((element) => element.getBoundingClientRect().height < 43.5)
      .map((element) => element.getAttribute('aria-label') ?? element.textContent?.trim() ?? element.tagName),
  );
  expect(small).toEqual([]);
}

test.describe('Mechanic notifications (AUT-2212)', () => {
  test.use({ viewport: PHONE });

  test('queue bell opens the sheet; the estimate approval is chosen by default and a toggle saves', async ({ page }, testInfo) => {
    await mockMechanicShell(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/preferences'), async (route) => {
      if (route.request().method() === 'PUT') return route.fulfill(json(route.request().postDataJSON()));
      return route.fulfill(json({ enabledEvents: ['CUSTOMER_ESTIMATE_DECIDED'], quietStartMin: null, quietEndMin: null }));
    });
    await new AutoCorePage(page, '').navigate('/mechanic/queue');

    const bell = page.getByRole('button', { name: deWorkshop.mechanic.queue.notifications });
    await expect(bell).toBeVisible();
    expect((await bell.boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
    await testInfo.attach('mechanic-notifications-entry-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    await bell.click();

    await expect(page.getByRole('dialog')).toBeVisible();
    const estimate = page.getByRole('checkbox', { name: new RegExp(t.events.CUSTOMER_ESTIMATE_DECIDED.label) });
    await expect(estimate).toBeChecked();
    await expectPhoneLayout(page);
    await testInfo.attach('mechanic-notifications-default-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    const saved = page.waitForRequest((request) => request.url().includes('/me/push/preferences') && request.method() === 'PUT');
    await estimate.click();
    expect((await saved).postDataJSON().enabledEvents).toEqual([]);
    await expect(estimate).not.toBeChecked();
    await testInfo.attach('mechanic-notifications-toggled-off-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('empty state: no events chosen yet, so every box is unchecked', async ({ page }, testInfo) => {
    await mockMechanicShell(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/preferences'), (route) =>
      route.fulfill(json({ enabledEvents: [], quietStartMin: null, quietEndMin: null })),
    );
    await new AutoCorePage(page, '').navigate('/mechanic/queue');
    await page.getByRole('button', { name: deWorkshop.mechanic.queue.notifications }).click();

    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText(t.device.title)).toBeVisible();
    await expect(page.getByRole('checkbox', { name: new RegExp(t.events.WORKSHOP_TASK_WAITING_CUSTOMER.label) })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: new RegExp(t.events.CUSTOMER_ESTIMATE_DECIDED.label) })).not.toBeChecked();
    await testInfo.attach('mechanic-notifications-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-2054: "Teile bereit" push is offered and on by default for the mechanic', async ({ page }, testInfo) => {
    await mockMechanicShell(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/preferences'), async (route) => {
      if (route.request().method() === 'PUT') return route.fulfill(json(route.request().postDataJSON()));
      return route.fulfill(
        json({ enabledEvents: ['CUSTOMER_ESTIMATE_DECIDED', 'WORKSHOP_PARTS_READY'], quietStartMin: null, quietEndMin: null }),
      );
    });
    await new AutoCorePage(page, '').navigate('/mechanic/queue');
    await page.getByRole('button', { name: deWorkshop.mechanic.queue.notifications }).click();

    await expect(page.getByRole('dialog')).toBeVisible();
    const partsReady = page.getByRole('checkbox', { name: new RegExp(t.events.WORKSHOP_PARTS_READY.label) });
    await expect(partsReady).toBeChecked();
    await expectPhoneLayout(page);
    await testInfo.attach('mechanic-parts-ready-push-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    const saved = page.waitForRequest((request) => request.url().includes('/me/push/preferences') && request.method() === 'PUT');
    await partsReady.click();
    expect((await saved).postDataJSON().enabledEvents).toEqual(['CUSTOMER_ESTIMATE_DECIDED']);
    await expect(partsReady).not.toBeChecked();
  });
});
