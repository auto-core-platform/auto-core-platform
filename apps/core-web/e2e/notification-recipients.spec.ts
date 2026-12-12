import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };
import enSettings from '../../../locales/en/settings.json' with { type: 'json' };

/** AUT-2213: the push settings name who gets each event and lock events the user's role never receives. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const EVENTS = ['CUSTOMER_ESTIMATE_DECIDED', 'WORKSHOP_TASK_WAITING_CUSTOMER', 'WORKSHOP_PART_REQUESTED', 'WORKSHOP_PARTS_READY'] as const;

async function mockPush(page: Page, receivableEvents: readonly string[], enabledEvents: string[] = []) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/devices'), (route) => route.fulfill(json([])));
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/preferences'), (route) => {
    if (route.request().method() === 'PUT') return route.fulfill(json(route.request().postDataJSON()));
    return route.fulfill(json({ enabledEvents, quietStartMin: null, quietEndMin: null, receivableEvents }));
  });
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('Notification recipients (AUT-2213)', () => {
  test('service advisor: every event names its recipients and can be switched on', async ({ page }, testInfo) => {
    await mockPush(page, EVENTS);
    await new AutoCorePage(page, '').navigate('/settings/notifications');

    const t = deSettings.notifications;
    await page.getByRole('button', { name: t.infoLabel }).first().click();
    await expect(page.getByText(t.events.info)).toBeVisible();
    await page.keyboard.press('Escape');
    for (const event of EVENTS) {
      await expect(page.getByRole('checkbox', { name: new RegExp(t.events[event].label) })).toBeEnabled();
    }
    await expect(page.getByText(t.events.notRecipient)).toHaveCount(0);
    await testInfo.attach('notification-recipients-advisor-de', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('accounting without an employee record: all events locked with the reason', async ({ page }, testInfo) => {
    await mockPush(page, []);
    await new AutoCorePage(page, '').navigate('/settings/notifications');

    const t = deSettings.notifications;
    for (const event of EVENTS) {
      await expect(page.getByRole('checkbox', { name: new RegExp(t.events[event].label) })).toBeDisabled();
    }
    await expect(page.getByText(t.events.notRecipient)).toHaveCount(EVENTS.length);
    await testInfo.attach('notification-recipients-accounting-de', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('parts clerk: only the part request is open, at phone width', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockPush(page, ['WORKSHOP_PART_REQUESTED']);
    await new AutoCorePage(page, '').navigate('/settings/notifications');

    const t = deSettings.notifications;
    await expect(page.getByRole('checkbox', { name: new RegExp(t.events.WORKSHOP_PART_REQUESTED.label) })).toBeEnabled();
    await expect(page.getByRole('checkbox', { name: new RegExp(t.events.CUSTOMER_ESTIMATE_DECIDED.label) })).toBeDisabled();
    await expectNoOverflow(page);
    await testInfo.attach('notification-recipients-parts-clerk-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('english copy names the recipients and the reason', async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem('acp:ui-language', 'en'));
    await mockPush(page, []);
    await new AutoCorePage(page, '').navigate('/settings/notifications');

    const t = enSettings.notifications;
    await expect(page.getByText(t.events.notRecipient).first()).toBeVisible();
    await expect(page.getByText('To: Service advisors and parts clerks at the order site')).toBeVisible();
    await testInfo.attach('notification-recipients-accounting-en', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('a saved choice stays removable and saves without losing the locks', async ({ page }) => {
    await mockPush(page, [], ['CUSTOMER_ESTIMATE_DECIDED']);
    await new AutoCorePage(page, '').navigate('/settings/notifications');

    const t = deSettings.notifications;
    const box = page.getByRole('checkbox', { name: new RegExp(t.events.CUSTOMER_ESTIMATE_DECIDED.label) });
    await expect(box).toBeEnabled();
    const saved = page.waitForRequest((request) => request.url().includes('/me/push/preferences') && request.method() === 'PUT');
    await box.click();
    expect((await saved).postDataJSON().enabledEvents).toEqual([]);
    await expect(box).toBeDisabled();
  });
});
