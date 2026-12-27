import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { A11Y_SMOKE_ROUTES } from './utils/a11y-smoke-routes';
import { mockSetupStatus, routeSetupStatus, SETUP_STEP_IDS } from './utils/tenant-setup-mock';

/**
 * AUT-2281: the theme provider renders no inline script, so React 19 logs no
 * "Encountered a script tag while rendering React component" error on any page.
 * Resource-load noise of unmocked endpoints is ignored; React and runtime errors fail the test.
 */

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) {
      errors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

test.describe('No console errors from the theme provider (AUT-2281)', () => {
  test('WHEN the dashboard loads THEN there is no console error', async ({ page }, testInfo) => {
    await routeSetupStatus(page, mockSetupStatus(SETUP_STEP_IDS));
    const errors = trackConsoleErrors(page);
    await new AutoCorePage(page, 'Dashboard').navigate('/dashboard');
    await expect(page.locator('main')).toBeVisible();
    expect(errors).toEqual([]);
    await testInfo.attach('console-errors-dashboard-none-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN /settings/finance loads THEN there is no console error', async ({ page }, testInfo) => {
    const route = A11Y_SMOKE_ROUTES.find((r) => r.name === 'settings: finance');
    if (!route) throw new Error('settings: finance route missing');
    const errors = trackConsoleErrors(page);
    await route.mock(page);
    await new AutoCorePage(page, 'Finance').navigate(route.path);
    await route.ready(page);
    expect(errors).toEqual([]);
    await testInfo.attach('console-errors-settings-finance-none-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
