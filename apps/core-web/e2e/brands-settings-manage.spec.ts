import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';

type MockBrand = {
  id: number;
  name: string;
  isVehicleMake: boolean;
  isPartManufacturer: boolean;
  isActive: boolean;
  logoUrl: null;
};

const brand = (id: number, name: string, isVehicleMake: boolean, isActive = true): MockBrand => ({
  id,
  name,
  isVehicleMake,
  isPartManufacturer: !isVehicleMake,
  isActive,
  logoUrl: null,
});

const TABLE = DE_SETTINGS.brands.table;
const MERGE = DE_SETTINGS.brands.merge;
const FILTERS = DE_SETTINGS.brands.filters;
const label = (template: string, name: string) => template.replace('{{name}}', name);

/** Stateful brand API: PATCH and merge change what the next list request returns. */
async function mockBrandApi(page: Page, options: { mergeStatus?: number } = {}) {
  let brands: MockBrand[] = [brand(1, 'Skoda', true), brand(2, 'Škoda', true), brand(3, 'Bosch', false)];
  const calls = { listUrls: [] as string[], patch: [] as unknown[], merge: [] as unknown[] };
  const fulfill = (route: import('@playwright/test').Route, status: number, body: unknown) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    calls.listUrls.push(route.request().url());
    return fulfill(route, 200, {
      data: brands,
      meta: { total: brands.length, page: 1, limit: brands.length, totalPages: 1 },
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands/1'), async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const body = route.request().postDataJSON() as { isActive: boolean };
    calls.patch.push(body);
    brands = brands.map((b) => (b.id === 1 ? { ...b, isActive: body.isActive } : b));
    return fulfill(route, 200, brands[0]);
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands/1/merge'), async (route) => {
    calls.merge.push(route.request().postDataJSON());
    if (options.mergeStatus && options.mergeStatus >= 400) {
      return fulfill(route, options.mergeStatus, { message: 'Merge failed on the server' });
    }
    brands = brands.filter((b) => b.id !== 1);
    return fulfill(route, 200, brands[0]);
  });
  return calls;
}

async function attachBoth(page: Page, testInfo: TestInfo, name: string, visible: () => Promise<void>) {
  await visible();
  await testInfo.attach(`${name}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });
  await page.setViewportSize({ width: 375, height: 812 });
  await visible();
  await testInfo.attach(`${name}-de-375`, { body: await page.screenshot(), contentType: 'image/png' });
}

test.describe('Brand settings: search, deactivate, merge (AUT-2150)', () => {
  test('WHEN the list is searched THEN accents are ignored, the type filter narrows it and an empty result says so', async ({
    page,
  }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Brands');
    const calls = await mockBrandApi(page);
    await corePage.navigate('/settings/brands');

    await page.getByPlaceholder(FILTERS.search).fill('skoda');
    await expect(page.getByText('Škoda', { exact: true })).toBeVisible();
    await expect(page.getByText('Bosch', { exact: true })).toHaveCount(0);
    expect(calls.listUrls.every((url) => url.includes('includeInactive=true'))).toBe(true);
    await attachBoth(page, testInfo, 'brand-search-accent-insensitive', () =>
      expect(page.getByText('Škoda', { exact: true })).toBeVisible(),
    );

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByPlaceholder(FILTERS.search).fill('');
    await page.getByRole('combobox', { name: FILTERS.typeAria }).click();
    await page.getByRole('option', { name: TABLE.partManufacturerBadge }).click();
    await expect(page.getByText('Bosch', { exact: true })).toBeVisible();
    await expect(page.getByText('Škoda', { exact: true })).toHaveCount(0);

    await page.getByPlaceholder(FILTERS.search).fill('zzz');
    await expect(page.getByText(FILTERS.empty)).toBeVisible();
    await attachBoth(page, testInfo, 'brand-search-empty', () => expect(page.getByText(FILTERS.empty)).toBeVisible());
  });

  test('WHEN a used brand is deactivated THEN it stays in the list marked inactive and can be activated again', async ({
    page,
  }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Brands');
    const calls = await mockBrandApi(page);
    await corePage.navigate('/settings/brands');

    await page.getByRole('button', { name: label(TABLE.deactivateAria, 'Skoda') }).click();

    await expect(page.getByText(TABLE.inactiveBadge)).toBeVisible();
    expect(calls.patch).toEqual([{ isActive: false }]);
    await expect(page.getByRole('button', { name: label(TABLE.activateAria, 'Skoda') })).toBeVisible();
    await attachBoth(page, testInfo, 'brand-deactivated', () => expect(page.getByText(TABLE.inactiveBadge)).toBeVisible());

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole('button', { name: label(TABLE.activateAria, 'Skoda') }).click();
    await expect(page.getByText(TABLE.inactiveBadge)).toHaveCount(0);
    expect(calls.patch).toEqual([{ isActive: false }, { isActive: true }]);
  });

  test('WHEN a brand is merged into another THEN the old brand leaves the list and the target is sent', async ({
    page,
  }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Brands');
    const calls = await mockBrandApi(page);
    await corePage.navigate('/settings/brands');

    await page.getByRole('button', { name: label(TABLE.mergeAria, 'Skoda') }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('combobox', { name: MERGE.target }).click();
    await page.getByRole('option', { name: 'Škoda' }).click();
    await attachBoth(page, testInfo, 'brand-merge-dialog', () => expect(dialog).toBeVisible());

    await page.setViewportSize({ width: 1280, height: 800 });
    await dialog.getByRole('button', { name: MERGE.action, exact: true }).click();

    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Skoda', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Škoda', { exact: true })).toBeVisible();
    expect(calls.merge).toEqual([{ targetBrandId: 2 }]);
    await attachBoth(page, testInfo, 'brand-merged', () => expect(page.getByText('Škoda', { exact: true })).toBeVisible());
  });

  test('WHEN the merge fails THEN the dialog stays open and shows the error', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Brands');
    await mockBrandApi(page, { mergeStatus: 500 });
    await corePage.navigate('/settings/brands');

    await page.getByRole('button', { name: label(TABLE.mergeAria, 'Skoda') }).click();
    const dialog = page.getByRole('alertdialog');
    await dialog.getByRole('combobox', { name: MERGE.target }).click();
    await page.getByRole('option', { name: 'Bosch' }).click();
    await dialog.getByRole('button', { name: MERGE.action, exact: true }).click();

    await expect(dialog.getByRole('alert')).toBeVisible();
    await attachBoth(page, testInfo, 'brand-merge-failed', () => expect(dialog.getByRole('alert')).toBeVisible());
  });
});
