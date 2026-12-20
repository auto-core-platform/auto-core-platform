import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse, createMockVendor } from './utils/mock-factories';
import { DE_FINANCE } from './helpers/de-finance';
import { pageOverflow } from './utils/phone-layout';

const VENDOR_ID = 'vendor-tax-de';
const POLICIES = {
  DE: { country: 'DE', allowedRates: [19, 7, 0], defaultRate: 19 },
  AT: { country: 'AT', allowedRates: [20, 13, 10, 0], defaultRate: 20 },
} as const;

async function mockForm(page: Page, country: keyof typeof POLICIES) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Müller GmbH' });
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/tax-policy'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(POLICIES[country]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(vendor) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([vendor])) }),
  );
}

async function addFreeLine(page: Page) {
  await page.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Teile Müller GmbH' }).click();
  await page.locator('#bill-item-search').fill('Bremsscheibe frei');
  await page.getByRole('option', { name: /als freie Position hinzufügen/ }).click();
}

function taxSelect(page: Page) {
  return page.getByLabel(DE_FINANCE.columns.taxPercent).first();
}

async function optionLabels(page: Page) {
  return taxSelect(page).locator('option').allTextContents();
}

test.describe('AUT-2883: purchase bill VAT rates follow the country of the active site', () => {
  test('German entity: picker offers 19, 7 and 0 % and preselects 19 %', async ({ page }, testInfo) => {
    const consoleErrors: string[] = [];
    const failedRequests: string[] = [];
    page.on('response', (res) => {
      if (/\/api\/(purchase-invoices|vendors)/.test(res.url()) && res.status() >= 400) {
        failedRequests.push(`${res.request().method()} ${res.url()} ${res.status()}`);
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) consoleErrors.push(msg.text());
    });
    await mockForm(page, 'DE');
    await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/new');
    await addFreeLine(page);

    await expect(taxSelect(page)).toHaveValue('19');
    expect(await optionLabels(page)).toEqual(['19 %', '7 %', '0 %']);
    expect(consoleErrors).toEqual([]);
    expect(failedRequests).toEqual([]);
    await taxSelect(page).scrollIntoViewIfNeeded();
    await testInfo.attach('purchase-bill-tax-rates-de-entity-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('German entity at 375px: rate picker is usable and 19 % stays preselected', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockForm(page, 'DE');
    await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/new');
    await addFreeLine(page);

    await expect(taxSelect(page)).toHaveValue('19');
    expect((await taxSelect(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
    await taxSelect(page).scrollIntoViewIfNeeded();
    await testInfo.attach('purchase-bill-tax-rates-de-entity-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('Austrian entity keeps 20, 13, 10 and 0 % with 20 % preselected', async ({ page }, testInfo) => {
    await mockForm(page, 'AT');
    await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/new');
    await addFreeLine(page);

    await expect(taxSelect(page)).toHaveValue('20');
    expect(await optionLabels(page)).toEqual(['20 %', '13 %', '10 %', '0 %']);
    await taxSelect(page).scrollIntoViewIfNeeded();
    await testInfo.attach('purchase-bill-tax-rates-at-entity-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
