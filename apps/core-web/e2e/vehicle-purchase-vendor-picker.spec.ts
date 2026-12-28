import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockPurchaseBase } from './utils/vehicle-purchase-mocks';
import { createMockListResponse } from './utils/mock-factories';
import { trackErrors } from './utils/track-errors';
import { deVehicleStock } from '../src/test/de-vehicleStock';

/** AUT-1711: the vendor of a purchase is found by typing (server-side search) and can be created in place. */
const copy = deVehicleStock.purchase;
const buildVendors = () => Array.from({ length: 60 }, (_, index) => ({
  id: `vendor-${index + 1}`,
  name: index === 59 ? 'Zeta Fahrzeughandel' : `Teile Lieferant ${String(index + 1).padStart(2, '0')}`,
  is_active: true,
}));

/** Serves the vendor list like the API: filtered by `search`, capped by `pageSize`. */
async function mockVendorSearch(page: Page, options: { createStatus?: number } = {}) {
  const vendors = buildVendors();
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      if (options.createStatus) {
        return route.fulfill({ status: options.createStatus, json: { statusCode: options.createStatus, message: 'refused' } });
      }
      const created = { id: 'vendor-new', name: request.postDataJSON().name, is_active: true };
      vendors.push(created);
      return route.fulfill({ status: 201, json: { id: created.id } });
    }
    const url = new URL(request.url());
    const search = (url.searchParams.get('search') ?? '').toLowerCase();
    const size = Number(url.searchParams.get('pageSize') ?? 20);
    const rows = vendors.filter((vendor) => vendor.name.toLowerCase().includes(search)).slice(0, size);
    return route.fulfill({ json: createMockListResponse(rows) });
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill({ json: createMockListResponse([]) }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/duplicates'), (route) => route.fulfill({ json: [] }));
  await page.route(/\/api\/vendors\/vendor-[\w-]+$/, (route) => {
    const id = route.request().url().split('/').pop();
    return route.fulfill({ json: vendors.find((vendor) => vendor.id === id) });
  });
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 720 },
]) {
  test.describe(`Purchase vendor picker (AUT-1711, ${viewport.width}px)`, () => {
    test.use({ viewport });

    test('WHEN a vendor beyond the first 50 is typed THEN it is found and picked', async ({ page }, testInfo) => {
      await mockPurchaseBase(page);
      await mockVendorSearch(page);
      const errors = trackErrors(page);
      await new AutoCorePage(page, copy.title).navigate('/vehicle-stock/purchases/new');

      const picker = page.getByRole('combobox', { name: copy.vendor, exact: true });
      await picker.click();
      await page.getByPlaceholder(copy.vendorSearch).fill('Zeta');
      const list = page.getByRole('listbox');
      await expect(list.getByRole('option')).toHaveText(['Zeta Fahrzeughandel', copy.newVendor]);
      await testInfo.attach(`purchase-vendor-search-found-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await page.getByRole('option', { name: 'Zeta Fahrzeughandel' }).click();
      await expect(picker).toHaveText('Zeta Fahrzeughandel');
      expect(errors).toEqual([]);
    });

    test('WHEN no vendor matches THEN the empty state shows and a new vendor can be created in place', async ({ page }, testInfo) => {
      await mockPurchaseBase(page);
      await mockVendorSearch(page);
      const errors = trackErrors(page);
      await new AutoCorePage(page, copy.title).navigate('/vehicle-stock/purchases/new');

      await page.getByRole('combobox', { name: copy.vendor, exact: true }).click();
      await page.getByPlaceholder(copy.vendorSearch).fill('Autohaus Neu');
      await expect(page.getByText(copy.vendorEmpty)).toBeVisible();
      await testInfo.attach(`purchase-vendor-search-empty-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.getByRole('option', { name: copy.newVendor }).click();
      await page.getByRole('dialog').getByLabel('Name').fill('Autohaus Neu');
      await testInfo.attach(`purchase-vendor-create-dialog-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await page.getByRole('dialog').getByRole('button', { name: 'Lieferant speichern' }).click();
      await expect(page.getByRole('combobox', { name: copy.vendor, exact: true })).toHaveText('Autohaus Neu');
      await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Lieferant angelegt' })).toHaveCSS('opacity', '1');
      await testInfo.attach(`purchase-vendor-created-selected-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(errors).toEqual([]);
    });

    test('WHEN creating the vendor is refused THEN a toast shows, the dialog returns with the entries and no vendor is selected', async ({ page }, testInfo) => {
      await mockPurchaseBase(page);
      await mockVendorSearch(page, { createStatus: 409 });
      const errors = trackErrors(page, { status: 409, urlSuffix: '/api/vendors' });
      await new AutoCorePage(page, copy.title).navigate('/vehicle-stock/purchases/new');

      const picker = page.getByRole('combobox', { name: copy.vendor, exact: true });
      await picker.click();
      await page.getByPlaceholder(copy.vendorSearch).fill('Autohaus Neu');
      await page.getByRole('option', { name: copy.newVendor }).click();
      await page.getByRole('dialog').getByLabel('Name').fill('Autohaus Neu');
      await page.getByRole('dialog').getByRole('button', { name: 'Lieferant speichern' }).click();

      const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Lieferant konnte nicht angelegt werden' });
      await expect(toast).toBeVisible();
      await expect(toast).toHaveCSS('opacity', '1');
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByLabel('Name')).toHaveValue('Autohaus Neu');
      await expect(dialog.getByTestId('vendor-create-refused')).toBeVisible();
      await testInfo.attach(`purchase-vendor-create-failed-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(picker).toHaveText(copy.selectVendor);
      expect(errors).toEqual([]);
    });
  });
}
