import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { collectFlowErrors } from './helpers/flow-errors';
import { createMockListResponse } from './utils/mock-factories';
import deCommon from '../../../locales/de/common.json' with { type: 'json' };

/**
 * AUT-1369: the first Tab stop on every app page is the skip link; Enter moves focus into `main`
 * so keyboard users do not tab through the whole sidebar.
 */
const SKIP = deCommon.shell.skipToMainContent;
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function mockLists(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill(json({ mechanics: [], bays: [] })),
  );
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])));
  }
  for (const path of ['/api/workshop/orders', '/api/customers']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(createMockListResponse([]))));
    await page.route(AutoCorePage.apiRouteMatcher(`${path}/capped-count`), (route) =>
      route.fulfill(json({ count: 0, isCapped: false })),
    );
  }
}

const activeInMain = (page: Page) => page.evaluate(() => Boolean(document.activeElement?.closest('main')));

for (const [route, shot] of [
  ['/workshop/orders', 'skip-link-workshop-orders-de-1280'],
  ['/customers', 'skip-link-customers-de-1280'],
] as const) {
  test(`first Tab shows the skip link, Enter focuses main on ${route}`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page);
    await mockLists(page);
    await new AutoCorePage(page, '').navigate(route);
    await expect(page.locator('#main-content')).toBeVisible();

    await page.keyboard.press('Tab');
    const link = page.getByRole('link', { name: SKIP });
    await expect(link).toBeFocused();
    await expect(link).toBeVisible();
    expect(await activeInMain(page)).toBe(false);
    await testInfo.attach(`${shot}-focused`, { body: await page.screenshot(), contentType: 'image/png' });

    await page.keyboard.press('Enter');
    await expect.poll(() => activeInMain(page)).toBe(true);
    await testInfo.attach(`${shot}-main-focused`, { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });
}
