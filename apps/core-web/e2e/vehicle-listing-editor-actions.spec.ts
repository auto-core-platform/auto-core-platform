import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse, createMockVehicleStockRow } from './utils/mock-factories';

const VEHICLE_ID = 'listing-actions-vehicle';
const PURCHASE_ID = 'purchase-received-actions';

const photos = [
  { id: 'ph-1', width: 800, height: 600 },
  { id: 'ph-2', width: 800, height: 600 },
  { id: 'ph-3', width: 640, height: 480 },
];

function listing(photoIds: string[], revision: number) {
  return {
    id: 'listing-actions-1',
    site_id: 'site-1',
    vehicle_id: VEHICLE_ID,
    stock_purchase_id: PURCHASE_ID,
    listing_ref: 'L0123456789abcdef0123456789abcdef',
    revision,
    description: 'Synthetic used vehicle listing.',
    description_language: 'DE',
    equipment_free_text: null,
    portal_category: 'Car.Limousine',
    export_assertion_damage_free: true,
    export_assertion_metallic: null,
    export_assertion_guarantee: null,
    export_assertion_jahreswagen: null,
    export_assertion_recommendation: null,
    export_assertion_demo_vehicle: null,
    content_sha256: 'abc',
    price_display: {
      price_gross_eur: '14500.00',
      vat_display: 'STANDARD',
      consumer_hint_de: 'inkl. USt.',
      nova_included_confirmed: true,
      mandatory_fees_included_confirmed: true,
    },
    photos: photoIds.map((id, index) => ({ media_id: id, position: index })),
    channels: [],
  };
}

async function mockEditor(page: Page, patches: string[][]) {
  const stockRow = createMockVehicleStockRow({ id: VEHICLE_ID });
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({
      json: [{ id: 'site-1', code: 'MAIN', name: 'Main site', legalEntityId: 'entity-1', legalEntityName: 'Synthetic Motors GmbH' }],
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), (route) =>
    route.fulfill({ json: createMockListResponse([stockRow]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) =>
    route.fulfill({
      json: {
        ...stockRow,
        purchases: [{ id: PURCHASE_ID, purchase_number: 'VP-100', status: 'RECEIVED' }],
        sales: [],
        workshop_orders: [],
      },
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { photo_ids?: string[] };
      patches.push(body.photo_ids ?? []);
      return route.fulfill({ json: listing(body.photo_ids ?? [], 3) });
    }
    return route.fulfill({ json: listing(['ph-1', 'ph-2'], 2) });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing/export/validate`), (route) =>
    route.fulfill({ json: { channels: [] } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/photos`), (route) =>
    route.fulfill({ json: photos }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-equipment-options'), (route) =>
    route.fulfill({
      json: { data: [{ id: 'opt-abs', code: 'ABS', label_de: 'ABS', label_en: 'ABS', category: 'SAFETY', active: true }] },
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/equipment`), (route) =>
    route.fulfill({ json: { stock_purchase_id: PURCHASE_ID, selections: [], free_text_items: [] } }),
  );
}

for (const viewport of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test.describe(`Vehicle listing editor registry actions at ${viewport.name}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test(`AUT-1166 moves a photo from the registry button and offers the actions in Cmd+K (${viewport.name})`, async ({ page }, testInfo) => {
      const patches: string[][] = [];
      await mockEditor(page, patches);
      await page.goto(`/vehicle-stock/${VEHICLE_ID}/listing`);

      const moveDown = page.locator('[data-action-id="vehicleListing.movePhotoDown.ph1"]');
      await expect(moveDown).toBeEnabled();
      await expect(page.locator('[data-action-id="vehicleListing.movePhotoUp.ph1"]')).toBeDisabled();
      await expect(page.locator('[data-action-id="vehicleListing.includePhoto.ph3"]')).toBeVisible();

      await moveDown.click();
      await expect.poll(() => patches.at(-1)).toEqual(['ph-2', 'ph-1']);
      await testInfo.attach(`listing-editor-photo-moved-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.keyboard.press('ControlOrMeta+k');
      await expect(page.getByText('Aktueller Datensatz')).toBeVisible();
      await expect(
        page.getByRole('option').and(page.locator('[data-action-id="vehicleListing.movePhotoDown"]')),
      ).toBeVisible();
      await expect(
        page.getByRole('option').and(page.locator('[data-action-id="vehicleListing.exportAssertion"]')),
      ).toBeVisible();
      await testInfo.attach(`listing-editor-cmdk-actions-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.getByRole('option').and(page.locator('[data-action-id="vehicleListing.back"]')).click();
      await expect(page).toHaveURL(new RegExp(`/vehicle-stock/${VEHICLE_ID}$`));
    });
  });
}
