import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import deCommon from '../../../locales/de/common.json' with { type: 'json' };
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };
import enSettings from '../../../locales/en/settings.json' with { type: 'json' };

/** AUT-2213: the push settings name who gets each event and lock events the user's role never receives. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const ADVISOR_EVENTS = ['CUSTOMER_ESTIMATE_DECIDED', 'WORKSHOP_TASK_WAITING_CUSTOMER', 'WORKSHOP_PART_REQUESTED', 'WORKSHOP_PARTS_READY'] as const;
// AUT-3196: the finding answer goes to the mechanic who sent the finding, never to a service advisor.
const EVENTS = [...ADVISOR_EVENTS, 'WORKSHOP_FINDING_DECIDED'] as const;

async function mockPush(page: Page, receivableEvents: readonly string[], enabledEvents: string[] = []) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })));
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/devices'), (route) => route.fulfill(json([])));
  // Not an admin: the admin-only role-default and team cards (AUT-2214) would repeat these checkbox names.
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'));
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/preferences'), (route) => {
    if (route.request().method() === 'PUT') return route.fulfill(json(route.request().postDataJSON()));
    return route.fulfill(json({ enabledEvents, quietStartMin: null, quietEndMin: null, receivableEvents }));
  });
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function expectTapTargets(page: Page) {
  const small = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        'main label[for^="push-event-"], main label:has(#push-quiet-hours), #push-quiet-start, #push-quiet-end',
      ),
    )
      .filter((element) => element.getBoundingClientRect().height < 43.5)
      .map((element) => element.id || element.textContent?.trim() || ''),
  );
  expect(small).toEqual([]);
}

/** The settled toast, so the screenshot does not catch it mid-animation. */
async function expectToastSettled(page: Page, text: string) {
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: text }).first();
  await expect(toast).toBeVisible();
  await expect(toast).toHaveCSS('opacity', '1');
}

test.describe('Notification recipients (AUT-2213)', () => {
  let problems: string[] = [];

  test.beforeEach(({ page }) => {
    problems = [];
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`console: ${message.text()}`);
    });
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
    page.on('response', (response) => {
      if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
    });
  });

  test.afterEach(() => {
    expect(problems).toEqual([]);
  });

  test('service advisor: own events can be switched on, the finding answer is locked', async ({ page }, testInfo) => {
    await mockPush(page, ADVISOR_EVENTS);
    await new AutoCorePage(page, '').navigate('/settings/notifications');

    const t = deSettings.notifications;
    await expect(page.getByText(t.events.notRecipient)).toHaveCount(1);
    const hints = page.getByRole('button', { name: t.infoLabel });
    await hints.first().click();
    await expect(page.getByText(t.events.info)).toBeVisible();
    await page.keyboard.press('Escape');
    for (const event of ADVISOR_EVENTS) {
      await expect(page.getByRole('checkbox', { name: new RegExp(t.events[event].label) })).toBeEnabled();
    }
    await expect(page.getByRole('checkbox', { name: new RegExp(t.events.WORKSHOP_FINDING_DECIDED.label) })).toBeDisabled();
    await testInfo.attach('notification-recipients-advisor-de', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('both info hints show their text (events, quiet hours)', async ({ page }, testInfo) => {
    await mockPush(page, EVENTS);
    await new AutoCorePage(page, '').navigate('/settings/notifications');

    const t = deSettings.notifications;
    const hints = page.getByRole('button', { name: t.infoLabel });
    await hints.nth(0).click();
    await expect(page.getByText(t.events.info)).toBeVisible();
    await testInfo.attach('notification-hint-events-de', { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await hints.nth(1).click();
    await expect(page.getByText(t.quietHours.info)).toBeVisible();
    await testInfo.attach('notification-hint-quiet-hours-de', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('accounting without an employee record: all events locked with the reason', async ({ page }, testInfo) => {
    await mockPush(page, []);
    await new AutoCorePage(page, '').navigate('/settings/notifications');

    const t = deSettings.notifications;
    for (const event of EVENTS) {
      await expect(page.getByRole('checkbox', { name: new RegExp(t.events[event].label) })).toBeDisabled();
    }
    await expect(page.getByText(t.events.notRecipient)).toHaveCount(1);
    await testInfo.attach('notification-recipients-accounting-de', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('mechanic: the order events are open and the cancelled transfer is locked, at phone width', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    // AUT-4906: anyone can be the service advisor of an order, so every function can switch these on.
    await mockPush(page, [...EVENTS, 'STOCK_TRANSFER_RECEIVED']);
    await new AutoCorePage(page, '').navigate('/settings/notifications');

    const t = deSettings.notifications;
    await expect(page.getByRole('checkbox', { name: new RegExp(t.events.WORKSHOP_TASK_WAITING_CUSTOMER.label) })).toBeEnabled();
    await expect(page.getByRole('checkbox', { name: new RegExp(t.events.STOCK_TRANSFER_CANCELLED.label) })).toBeDisabled();
    await expect(page.getByText(t.events.notRecipient)).toHaveCount(1);
    await expectNoOverflow(page);
    await expectTapTargets(page);
    await testInfo.attach('notification-recipients-mechanic-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('english copy names the recipients and the reason', async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem('acp:ui-language', 'en'));
    await mockPush(page, []);
    await new AutoCorePage(page, '').navigate('/settings/notifications');

    const t = enSettings.notifications;
    await expect(page.getByText(t.events.notRecipient).first()).toBeVisible();
    await expect(page.getByText('To: Service advisor of the order, otherwise all service advisors and parts clerks at the order site')).toBeVisible();
    await expect(page.getByText(t.events.notRecipient)).toHaveCount(1);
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

  test.describe('autosave at tablet width (AUT-2215)', () => {
    test.use({ viewport: { width: 768, height: 1024 } });

    test('an event toggle saves at once and confirms', async ({ page }, testInfo) => {
      await mockPush(page, EVENTS);
      await new AutoCorePage(page, '').navigate('/settings/notifications');
      const t = deSettings.notifications;
      const saved = page.waitForRequest((request) => request.url().includes('/me/push/preferences') && request.method() === 'PUT');
      await page.getByRole('checkbox', { name: new RegExp(t.events.WORKSHOP_PART_REQUESTED.label) }).click();
      expect((await saved).postDataJSON().enabledEvents).toEqual(['WORKSHOP_PART_REQUESTED']);
      await expectToastSettled(page, t.events.saved);
      await expectTapTargets(page);
      await testInfo.attach('notifications-event-saved-de-768', { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('quiet hours save at once and confirm without a save button', async ({ page }, testInfo) => {
      await mockPush(page, EVENTS);
      await new AutoCorePage(page, '').navigate('/settings/notifications');
      const t = deSettings.notifications;
      const saved = page.waitForRequest((request) => request.url().includes('/me/push/preferences') && request.method() === 'PUT');
      await page.getByRole('checkbox', { name: t.quietHours.enabled }).click();
      const body = (await saved).postDataJSON();
      expect([body.quietStartMin, body.quietEndMin]).toEqual([1320, 360]);
      await expectToastSettled(page, t.quietHours.saved);
      await expect(page.getByRole('button', { name: deCommon.actions.save, exact: true })).toHaveCount(0);
      await expectTapTargets(page);
      await testInfo.attach('notifications-quiet-saved-de-768', { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('same start and end is rejected at the field and not sent', async ({ page }, testInfo) => {
      await mockPush(page, EVENTS);
      await new AutoCorePage(page, '').navigate('/settings/notifications');
      const t = deSettings.notifications;
      await page.getByRole('checkbox', { name: t.quietHours.enabled }).click();
      const end = page.getByLabel(t.quietHours.to);
      await expect(end).toBeVisible();
      let puts = 0;
      page.on('request', (request) => {
        if (request.url().includes('/me/push/preferences') && request.method() === 'PUT') puts += 1;
      });
      await end.fill('22:00');
      await expect(end).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByRole('alert').filter({ hasText: t.quietHours.sameTimes })).toBeVisible();
      expect(puts).toBe(0);
      await testInfo.attach('notifications-quiet-equal-error-de-768', { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
});
