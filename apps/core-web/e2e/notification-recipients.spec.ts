import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };
import enSettings from '../../../locales/en/settings.json' with { type: 'json' };

/** AUT-2213: the push settings name who gets each event and lock events the user's role never receives. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const EVENTS = ['CUSTOMER_ESTIMATE_DECIDED', 'WORKSHOP_TASK_WAITING_CUSTOMER', 'WORKSHOP_PART_REQUESTED', 'WORKSHOP_PARTS_READY'] as const;

async function mockPush(page: Page, receivableEvents: readonly string[], enabledEvents: string[] = []) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })));
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/devices'), (route) => route.fulfill(json([])));
  // The admin-only cards of AUT-2214 load these on the same page.
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/push/role-defaults'), (route) =>
    route.fulfill(json(['SERVICE_ADVISOR', 'PARTS_CLERK', 'MECHANIC'].map((role) => ({ role, enabledEvents: [] })))),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/push/team'), (route) => route.fulfill(json([])));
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
    Array.from(document.querySelectorAll<HTMLElement>('main label[for^="push-event-"]'))
      .filter((element) => element.getBoundingClientRect().height < 43.5)
      .map((element) => element.textContent?.trim() ?? ''),
  );
  expect(small).toEqual([]);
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

  test('service advisor: every event names its recipients and can be switched on', async ({ page }, testInfo) => {
    await mockPush(page, EVENTS);
    await new AutoCorePage(page, '').navigate('/settings/notifications');

    const t = deSettings.notifications;
    await expect(page.getByText(t.events.notRecipient)).toHaveCount(0);
    const hints = page.getByRole('button', { name: t.infoLabel });
    await hints.first().click();
    await expect(page.getByText(t.events.info)).toBeVisible();
    await page.keyboard.press('Escape');
    for (const event of EVENTS) {
      await expect(page.getByRole('checkbox', { name: new RegExp(t.events[event].label) })).toBeEnabled();
    }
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

  test('parts clerk: the waiting-customer event is locked, at phone width', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockPush(page, ['WORKSHOP_PART_REQUESTED', 'CUSTOMER_ESTIMATE_DECIDED', 'WORKSHOP_PARTS_READY']);
    await new AutoCorePage(page, '').navigate('/settings/notifications');

    const t = deSettings.notifications;
    await expect(page.getByRole('checkbox', { name: new RegExp(t.events.WORKSHOP_PART_REQUESTED.label) })).toBeEnabled();
    await expect(page.getByRole('checkbox', { name: new RegExp(t.events.WORKSHOP_TASK_WAITING_CUSTOMER.label) })).toBeDisabled();
    await expect(page.getByText(t.events.notRecipient)).toHaveCount(1);
    await expectNoOverflow(page);
    await expectTapTargets(page);
    await testInfo.attach('notification-recipients-parts-clerk-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('english copy names the recipients and the reason', async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem('acp:ui-language', 'en'));
    await mockPush(page, []);
    await new AutoCorePage(page, '').navigate('/settings/notifications');

    const t = enSettings.notifications;
    await expect(page.getByText(t.events.notRecipient).first()).toBeVisible();
    await expect(page.getByText('To: Service advisors and parts clerks at the order site')).toBeVisible();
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
});
