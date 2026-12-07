import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { DE_SETTINGS } from './helpers/de-settings';
import { expectNoPageScroll } from './utils/phone-layout';
import { createMockCustomer, createMockFinanceSettings, createMockListResponse } from './utils/mock-factories';

/**
 * AUT-1177: labor price groups in Settings > Arbeit, the Cmd+K action and the price group select on the customer.
 * The API is mocked; the role matrix and tenant isolation live in the backend e2e spec.
 */

type MockGroup = { id: string; code: string; name: string; hourly_rate: number; is_active: boolean; created_at: string; updated_at: string };

const NOW = new Date().toISOString();
const group = (id: string, code: string, name: string, rate: number, active = true): MockGroup => ({
  id,
  code,
  name,
  hourly_rate: rate,
  is_active: active,
  created_at: NOW,
  updated_at: NOW,
});

const seeded = [group('pg-1', 'SYN-A', 'Synthetic A', 95.5), group('pg-2', 'SYN-OLD', 'Synthetic retired', 70, false)];
const t = DE_SETTINGS.labor.priceGroups;

async function json(page: Page, path: string | RegExp, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function mockSettings(page: Page) {
  await json(page, '/api/finance/settings', createMockFinanceSettings());
  await json(page, '/api/finance/revenue-groups', []);
  await json(page, '/api/brands', createMockListResponse([]));
  await json(page, '/api/inventory/locations/tree', []);
  await json(page, '/api/labor/categories', { data: [], meta: { total: 0, topLevelCount: 0, childCount: 0 } });
}

/** Stateful fake of the price group endpoints; a duplicate code answers 409 like the API. */
async function mockPriceGroups(page: Page, initial: MockGroup[]) {
  const groups = [...initial];
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/price-groups'), async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Omit<MockGroup, 'id' | 'created_at' | 'updated_at'>;
      if (groups.some((entry) => entry.code === body.code)) {
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ message: 'exists' }) });
        return;
      }
      const created = group(`pg-${groups.length + 1}`, body.code, body.name, body.hourly_rate, body.is_active);
      groups.push(created);
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: groups }) });
  });
}

async function openSection(page: Page) {
  await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/labor');
  await expect(page.getByTestId('price-groups-section')).toBeVisible();
}

test.describe('AUT-1177: labor price groups settings', () => {
  test('WHEN an admin creates a group THEN it is listed with code, name and rate; a duplicate code shows an error', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await mockSettings(page);
    await mockPriceGroups(page, seeded);
    await openSection(page);

    await page.getByTestId('price-groups-section').getByRole('button', { name: new RegExp(t.add) }).click();
    const dialog = page.getByRole('dialog', { name: t.addTitle });
    await dialog.getByLabel(t.code).fill('SYN-NEW');
    await dialog.getByLabel(t.name).fill('Synthetic new');
    await dialog.getByLabel(t.rate).fill('88,25');
    await dialog.getByRole('button', { name: t.save }).click();
    await expect(dialog).toBeHidden();

    const row = page.getByTestId('price-group-row').filter({ hasText: 'SYN-NEW' });
    await expect(row).toContainText('Synthetic new');
    await expect(row).toContainText('88,25');
    await testInfo.attach('aut-1177-price-group-created-de-1280', { body: await page.getByTestId('price-groups-section').screenshot(), contentType: 'image/png' });

    await page.getByTestId('price-groups-section').getByRole('button', { name: new RegExp(t.add) }).click();
    const again = page.getByRole('dialog', { name: t.addTitle });
    await again.getByLabel(t.code).fill('SYN-A');
    await again.getByLabel(t.name).fill('Duplicate');
    await again.getByLabel(t.rate).fill('10');
    await again.getByRole('button', { name: t.save }).click();
    await expect(again.getByRole('alert')).toHaveText(t.errors.duplicate);
    await testInfo.attach('aut-1177-price-group-duplicate-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the section is opened at 375px THEN rows are readable and targets are at least 44px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockSettings(page);
    await mockPriceGroups(page, seeded);
    await openSection(page);

    const rows = page.getByTestId('price-group-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText(t.inactive);
    await expectNoPageScroll(page);
    for (const target of [page.getByTestId('price-groups-section').getByRole('button', { name: new RegExp(t.add) }), rows.first().getByRole('button')]) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    }
    await testInfo.attach('aut-1177-price-groups-de-375', { body: await page.getByTestId('price-groups-section').screenshot(), contentType: 'image/png' });
  });

  test('WHEN Cmd+K is searched for Preisgruppen THEN the action opens the section', async ({ page }, testInfo) => {
    await mockSettings(page);
    await mockPriceGroups(page, seeded);
    await json(page, '/api/me/sites', []);
    await page.goto('/dashboard');
    await expect(page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+k');
    await page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…').fill(t.title);
    await page.getByRole('option', { name: new RegExp(t.title) }).first().click();
    await expect(page).toHaveURL(/\/settings\/labor#price-groups$/);
    await expect(page.getByTestId('price-groups-section')).toBeVisible();
    await testInfo.attach('aut-1177-cmdk-price-groups-de', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN a group is deactivated THEN the customer form does not offer it', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await mockPriceGroups(page, seeded);
    await json(page, '/api/customers', createMockListResponse([createMockCustomer()]));
    await new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer).navigate('/customers');
    await page.getByRole('button', { name: DE_CUSTOMERS.list.addCustomer, exact: true }).click();

    await page.getByRole('button', { name: DE_CUSTOMERS.dialog.moreDetails }).click();
    await page.getByTestId('customer-price-group-select').click();
    await expect(page.getByRole('option', { name: /SYN-A/ })).toBeVisible();
    await expect(page.getByRole('option', { name: /SYN-OLD/ })).toHaveCount(0);
    await testInfo.attach('aut-1177-customer-price-group-select-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
