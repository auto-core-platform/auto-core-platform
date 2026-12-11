import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';
import { createMockFinanceSettings, createMockListResponse } from './utils/mock-factories';

/** AUT-2145: the category's default hourly rate shows a realistic placeholder and a hint on what it affects. API mocked. */

const t = DE_SETTINGS.labor.categories.addDialog;

async function json(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

test.describe('AUT-2145: category default hourly rate hint', () => {
  test('WHEN the add form is opened at 375px THEN the placeholder is 115,00 and the hint states where the rate applies', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await json(page, '/api/finance/settings', createMockFinanceSettings());
    await json(page, '/api/finance/revenue-groups', []);
    await json(page, '/api/brands', createMockListResponse([]));
    await json(page, '/api/inventory/locations/tree', []);
    await json(page, '/api/labor/price-groups', { data: [] });
    await json(page, '/api/labor/categories', { data: [], meta: { total: 0, topLevelCount: 0, childCount: 0 } });
    await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/labor');

    const rate = page.locator('#add-category-rate');
    await rate.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await expect(rate).toHaveAttribute('placeholder', t.defaultRatePlaceholder);
    await expect(rate).toBeInViewport({ ratio: 1 });
    await testInfo.attach('aut-2145-category-rate-placeholder-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    await page.getByRole('button', { name: t.defaultRateInfoAria }).click();
    await expect(page.getByText(t.defaultRateInfo)).toBeVisible();
    await testInfo.attach('aut-2145-category-rate-hint-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
