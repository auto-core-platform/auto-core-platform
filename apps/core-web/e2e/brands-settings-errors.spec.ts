import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';

const BRANDS = [
  { id: 1, name: 'Audi', isVehicleMake: true, isPartManufacturer: false, logoUrl: null },
  { id: 2, name: 'Cupra', isVehicleMake: true, isPartManufacturer: false, logoUrl: null },
];

const DIALOG = DE_SETTINGS.brands.addDialog;
const TABLE = DE_SETTINGS.brands.table;

async function mockBrands(
  page: Page,
  options: { onPost?: () => { status: number; body: unknown }; onDelete?: () => { status: number; body: unknown } },
) {
  const calls = { post: 0, delete: 0 };
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), async (route) => {
    const method = route.request().method();
    if (method === 'POST' && options.onPost) {
      calls.post += 1;
      const { status, body } = options.onPost();
      await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      return;
    }
    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: BRANDS,
          meta: { total: BRANDS.length, page: 1, limit: BRANDS.length, totalPages: 1 },
        }),
      });
      return;
    }
    await route.continue();
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands/1'), async (route) => {
    if (route.request().method() === 'DELETE' && options.onDelete) {
      calls.delete += 1;
      const { status, body } = options.onDelete();
      await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      return;
    }
    await route.continue();
  });
  return calls;
}

async function openCreateDialog(page: Page) {
  await page.getByRole('button', { name: DIALOG.trigger, exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

async function fillBrand(page: Page, name: string, logoUrl = '') {
  await page.getByLabel(DIALOG.name, { exact: true }).fill(name);
  await page.getByRole('checkbox', { name: DIALOG.vehicleMake }).click();
  await page.getByLabel(DIALOG.logoUrl).fill(logoUrl);
  await page.getByRole('button', { name: DIALOG.create }).click();
}

async function attachBoth(page: Page, testInfo: import('@playwright/test').TestInfo, name: string, visible: () => Promise<void>) {
  await testInfo.attach(`${name}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });
  await page.setViewportSize({ width: 375, height: 812 });
  await visible();
  await testInfo.attach(`${name}-de-375`, { body: await page.screenshot(), contentType: 'image/png' });
}

test.describe('Brand settings errors (AUT-2149)', () => {
  test('WHEN the name already exists THEN the name field names the existing brand and keeps the input', async ({
    page,
  }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Brands');
    await mockBrands(page, {
      onPost: () => ({
        status: 409,
        body: { code: 'BRAND_NAME_EXISTS', message: 'Brand with name "Cupra" already exists', existingName: 'Cupra' },
      }),
    });
    await corePage.navigate('/settings/brands');
    await openCreateDialog(page);
    await fillBrand(page, '  cupra ');

    const alert = page.locator('#brand-name-error');
    await expect(alert).toHaveText('Die Marke „Cupra“ existiert bereits.');
    await expect(page.getByLabel(DIALOG.name, { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByLabel(DIALOG.name, { exact: true })).toHaveValue('  cupra ');
    await attachBoth(page, testInfo, 'brand-name-exists', () => expect(alert).toBeVisible());
  });

  test('WHEN a brand with linked parts is deleted THEN the dialog says how many and stays open', async ({
    page,
  }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Brands');
    const calls = await mockBrands(page, {
      onDelete: () => ({
        status: 409,
        body: {
          code: 'BRAND_IN_USE_CATALOG_ITEMS',
          message: 'Cannot delete brand with 4 catalogItems linked',
          brandName: 'Audi',
          count: '4',
        },
      }),
    });
    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    await corePage.navigate('/settings/brands');
    await page.getByRole('button', { name: TABLE.deleteAria.replace('{{name}}', 'Audi') }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText(TABLE.deleteConfirm);
    await dialog.getByRole('button', { name: TABLE.deleteAction }).click();

    await expect(dialog.getByRole('alert')).toHaveText('Audi wird von 4 Teilen verwendet und lässt sich nicht löschen.');
    expect(calls.delete).toBe(1);
    expect(dialogs).toEqual([]);
    await attachBoth(page, testInfo, 'brand-delete-blocked', () => expect(dialog).toBeVisible());
  });

  test('WHEN the logo URL is not a link THEN the field shows the error and nothing is sent', async ({
    page,
  }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Brands');
    const calls = await mockBrands(page, { onPost: () => ({ status: 201, body: {} }) });
    await corePage.navigate('/settings/brands');
    await openCreateDialog(page);
    await fillBrand(page, 'Seat', 'kein-link');

    const alert = page.locator('#brand-logo-url-error');
    await expect(alert).toHaveText(DIALOG.logoUrlInvalid);
    await expect(page.getByLabel(DIALOG.logoUrl)).toHaveAttribute('aria-invalid', 'true');
    expect(calls.post).toBe(0);
    await attachBoth(page, testInfo, 'brand-logo-url-invalid', () => expect(alert).toBeVisible());
  });

  test('AUT-2606: WHEN no brand type is picked THEN the type group shows the error, the dialog stays open and the input stays', async ({
    page,
  }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Brands');
    const calls = await mockBrands(page, { onPost: () => ({ status: 201, body: {} }) });
    await corePage.navigate('/settings/brands');
    await openCreateDialog(page);
    await page.getByLabel(DIALOG.name, { exact: true }).fill('Seat');
    await page.getByRole('button', { name: DIALOG.create }).click();

    const alert = page.locator('#brand-types-error');
    await expect(alert).toHaveText(DIALOG.typeRequired);
    await expect(page.getByRole('group', { name: DIALOG.typesLabel })).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByLabel(DIALOG.name, { exact: true })).toHaveValue('Seat');
    expect(calls.post).toBe(0);
    await attachBoth(page, testInfo, 'brand-type-required', () => expect(alert).toBeVisible());
  });
});
