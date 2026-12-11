import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockVehicleListItem } from './utils/mock-factories';
import { mockCursorList } from './utils/cursor-list-mock';
import { trackErrors } from './utils/track-errors';
import { DE_COMMON } from './helpers/de-common';
import { DE_VEHICLES } from './helpers/de-vehicles';
import vehiclesDe from '../../../locales/de/vehicles.json' with { type: 'json' };

/** AUT-1758: the vehicle list separates customer vehicles from dealer stock (filter `kind` in the URL, server-side). */
const kinds = vehiclesDe.list.kind;

const customerVehicle = { ...createMockVehicleListItem({ id: 'veh-c1', make: 'Skoda', model: 'Octavia', plate: 'W-12345' }), inventory_role: 'CUSTOMER' };
const stockVehicle = { ...createMockVehicleListItem({ id: 'veh-s1', make: 'Fiat', model: '500 Hybrid', plate: '', vin: '' }), inventory_role: 'USED', customer: null };
/** The toggle fades its colours; capture only after the animation, so the screenshot shows the settled state. */
const settled = (page: Page) => page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));

const ROWS = [customerVehicle, stockVehicle];

const rowsForKind = (rows: typeof ROWS, params: URLSearchParams) => {
  const kind = params.get('vehicleKind');
  if (kind === 'customer') return rows.filter((row) => row.inventory_role === 'CUSTOMER');
  if (kind === 'stock') return rows.filter((row) => row.inventory_role !== 'CUSTOMER');
  return rows;
};

for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
  test.describe(`Vehicle list kind filter at ${viewport.width}px (AUT-1758)`, () => {
    test.use({ viewport });

    test('defaults to customer vehicles, switches to stock with a badge linking to the stock detail, and keeps kind in the URL', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const requests = await mockCursorList(page, { path: '/api/vehicles', rows: ROWS, filterRows: rowsForKind });
      const corePage = new AutoCorePage(page, DE_VEHICLES.list.addVehicle);

      await corePage.navigate('/vehicles');
      await expect(page.getByText('Skoda Octavia').first()).toBeVisible();
      await expect(page.getByText('Fiat 500 Hybrid')).toHaveCount(0);
      await expect(page.getByRole('radio', { name: kinds.customer })).toBeChecked();
      expect(requests.list.every((url) => url.searchParams.get('vehicleKind') === 'customer')).toBe(true);
      await settled(page);
      await testInfo.attach(`vehicles-kind-customer-default-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' });

      const stockToggle = page.getByRole('radio', { name: kinds.stock });
      const box = await stockToggle.boundingBox();
      if (viewport.width < 640) expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await stockToggle.click();

      await expect(page.getByText('Fiat 500 Hybrid').first()).toBeVisible();
      await expect(page.getByText('Skoda Octavia')).toHaveCount(0);
      await expect(page).toHaveURL(/kind=stock/);
      const badge = page.getByRole('link', { name: /Bestandsfahrzeug Fiat 500 Hybrid/ });
      await expect(badge).toHaveAttribute('href', '/vehicle-stock/veh-s1');
      await expect(badge).toContainText(vehiclesDe.list.stockBadge);
      await settled(page);
      await testInfo.attach(`vehicles-kind-stock-badge-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' });

      await page.getByRole('radio', { name: kinds.all }).click();
      await expect(page.getByText('Skoda Octavia').first()).toBeVisible();
      await expect(page.getByText('Fiat 500 Hybrid').first()).toBeVisible();
      await expect(page).toHaveURL(/kind=all/);
      await settled(page);
      await testInfo.attach(`vehicles-kind-all-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' });

      // Unmocked shell endpoints (sites, saved views) answer 502 in this offline harness; the vehicle flow itself must be clean.
      expect(errors.filter((error) => error.includes('/api/vehicles') || error.startsWith('pageerror'))).toEqual([]);
    });

    if (viewport.width !== 375) {
      test('restores the stock filter from the URL and shows an empty list without stock', async ({ page }, testInfo) => {
        await mockCursorList(page, { path: '/api/vehicles', rows: [customerVehicle], filterRows: rowsForKind });
        const corePage = new AutoCorePage(page, DE_VEHICLES.list.addVehicle);
  
        await corePage.navigate('/vehicles?kind=stock');
        await expect(page.getByRole('radio', { name: kinds.stock })).toBeChecked();
        await expect(page.getByText('Skoda Octavia')).toHaveCount(0);
        await expect(page.getByText(DE_COMMON.dataTable.noResults).first()).toBeVisible();
        await settled(page);
        await testInfo.attach(`vehicles-kind-stock-empty-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' });
      });
    }
  });
}
