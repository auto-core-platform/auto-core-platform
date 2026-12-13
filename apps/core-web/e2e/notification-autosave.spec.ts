import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };

/** AUT-2215: events and quiet hours both save at once and confirm; equal start and end is rejected at the field. */
const TABLET = { width: 768, height: 1024 };
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const t = deSettings.notifications;
const EVENTS = ['CUSTOMER_ESTIMATE_DECIDED', 'WORKSHOP_TASK_WAITING_CUSTOMER', 'WORKSHOP_PART_REQUESTED', 'WORKSHOP_PARTS_READY'];

async function mockPush(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })));
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/devices'), (route) => route.fulfill(json([])));
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'));
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/preferences'), (route) => {
    if (route.request().method() === 'PUT') return route.fulfill(json(route.request().postDataJSON()));
    return route.fulfill(json({ enabledEvents: [], quietStartMin: null, quietEndMin: null, receivableEvents: EVENTS }));
  });
}

test.describe('Notification autosave (AUT-2215)', () => {
  test.use({ viewport: TABLET });

  test('an event toggle saves at once and confirms', async ({ page }, testInfo) => {
    await mockPush(page);
    await new AutoCorePage(page, '').navigate('/settings/notifications');
    const box = page.getByRole('checkbox', { name: new RegExp(t.events.WORKSHOP_PART_REQUESTED.label) });
    const saved = page.waitForRequest((request) => request.url().includes('/me/push/preferences') && request.method() === 'PUT');
    await box.click();
    expect((await saved).postDataJSON().enabledEvents).toEqual(['WORKSHOP_PART_REQUESTED']);
    await expect(page.getByText(t.events.saved).first()).toBeVisible();
    await testInfo.attach('notifications-event-saved-de-768', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('quiet hours save at once and confirm without a save button', async ({ page }, testInfo) => {
    await mockPush(page);
    await new AutoCorePage(page, '').navigate('/settings/notifications');
    const saved = page.waitForRequest((request) => request.url().includes('/me/push/preferences') && request.method() === 'PUT');
    await page.getByRole('checkbox', { name: t.quietHours.enabled }).click();
    const body = (await saved).postDataJSON();
    expect([body.quietStartMin, body.quietEndMin]).toEqual([1320, 360]);
    await expect(page.getByText(t.quietHours.saved).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toHaveCount(0);
    await testInfo.attach('notifications-quiet-saved-de-768', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('same start and end is rejected at the field and not sent', async ({ page }, testInfo) => {
    await mockPush(page);
    await new AutoCorePage(page, '').navigate('/settings/notifications');
    await page.getByRole('checkbox', { name: t.quietHours.enabled }).click();
    await expect(page.getByLabel(t.quietHours.to)).toBeVisible();
    let puts = 0;
    page.on('request', (request) => {
      if (request.url().includes('/me/push/preferences') && request.method() === 'PUT') puts += 1;
    });
    await page.getByLabel(t.quietHours.to).fill('22:00');
    await expect(page.getByRole('alert').filter({ hasText: t.quietHours.sameTimes })).toBeVisible();
    expect(puts).toBe(0);
    await testInfo.attach('notifications-quiet-equal-error-de-768', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
