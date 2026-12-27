import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse, createMockVehicleStockRow } from './utils/mock-factories';
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout';

const VEHICLE_ID = 'listing-vehicle-001';
const PURCHASE_ID = 'purchase-received-001';
const LISTING_ID = 'listing-uuid-001';

function mockListing(overrides: Record<string, unknown> = {}) {
  return {
    id: LISTING_ID,
    site_id: 'site-1',
    vehicle_id: VEHICLE_ID,
    stock_purchase_id: PURCHASE_ID,
    listing_ref: 'L0123456789abcdef0123456789abcdef',
    revision: 2,
    description: 'Synthetic used vehicle listing.',
    description_language: 'DE',
    equipment_free_text: null,
    portal_category: 'Car.Limousine',
    export_assertion_damage_free: true,
    export_assertion_metallic: false,
    export_assertion_guarantee: false,
    export_assertion_jahreswagen: false,
    export_assertion_recommendation: false,
    export_assertion_demo_vehicle: false,
    content_sha256: 'abc',
    price_display: {
      price_gross_eur: '14500.00',
      vat_display: 'STANDARD',
      consumer_hint_de: 'inkl. USt. und NoVA',
      nova_included_confirmed: true,
      mandatory_fees_included_confirmed: true,
    },
    photos: [],
    channels: [
      {
        id: 'ch-mobile',
        platform: 'MOBILE_DE',
        serializer_profile: 'MOBILE_DE_REFERENCE_V1',
        mapping_version: 'v1',
        desired_state: 'INACTIVE',
        export_state: 'NEVER_EXPORTED',
        remote_state: 'UNKNOWN',
        last_export_at: null,
        last_export_content_sha256: null,
        external_ref: null,
      },
      {
        id: 'ch-as24',
        platform: 'AS24',
        serializer_profile: 'AS24_PROVISIONAL_V1',
        mapping_version: 'v1',
        desired_state: 'INACTIVE',
        export_state: 'NEVER_EXPORTED',
        remote_state: 'UNKNOWN',
        last_export_at: null,
        last_export_content_sha256: null,
        external_ref: null,
      },
      {
        id: 'ch-willhaben',
        platform: 'WILLHABEN',
        serializer_profile: 'WILLHABEN_GENERIC_V1',
        mapping_version: 'v1',
        desired_state: 'INACTIVE',
        export_state: 'NEVER_EXPORTED',
        remote_state: 'UNKNOWN',
        last_export_at: null,
        last_export_content_sha256: null,
        external_ref: null,
      },
    ],
    ...overrides,
  };
}

test.describe('Vehicle listing editor', () => {
  test('loads listing editor and saves description via auto-save', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Vehicle');
    const stockRow = createMockVehicleStockRow({ id: VEHICLE_ID });

    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 'site-1',
            code: 'MAIN',
            name: 'Main site',
            legalEntityId: 'entity-1',
            legalEntityName: 'Synthetic Motors GmbH',
          },
        ]),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([stockRow])),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...stockRow,
          cost_basis: '10000',
          key_number: null,
          registration_certificate_no: null,
          reserved_for_customer_id: null,
          location_id: 'lot-1',
          ledger_entries: [],
          purchases: [{ id: PURCHASE_ID, purchase_number: 'VP-100', status: 'RECEIVED' }],
          sales: [],
          workshop_orders: [],
        }),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), async (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockListing()),
        });
      }
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as { description?: string; expected_revision: number };
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            mockListing({
              revision: 3,
              description: body.description,
            }),
          ),
        });
      }
      return route.fallback();
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing/price-history`), (route) =>
      route.fulfill({ json: { items: [] } }),
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing/export/validate`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            channels: [
              {
                platform: 'MOBILE_DE',
                serializer_profile: 'MOBILE_DE_REFERENCE_V1',
                serializer_supported: true,
                issues: [
                  {
                    field: 'vehicle.mileage_km',
                    code: 'LISTING_VEHICLE_MILEAGE_REQUIRED',
                    message: 'Mileage is required for mobile.de reference export.',
                  },
                ],
              },
            ],
          }),
        });
      },
    );

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/photos`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-equipment-options'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'opt-abs',
              code: 'ABS',
              label_de: 'ABS',
              label_en: 'ABS',
              category: 'SAFETY',
              active: true,
            },
          ],
        }),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/equipment`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          stock_purchase_id: PURCHASE_ID,
          selections: [],
          free_text_items: [],
        }),
      });
    });

    await corePage.navigate(`/vehicle-stock/${VEHICLE_ID}/listing`);

    await expect(page.getByRole('heading', { name: /Edit listing|Inserat bearbeiten/i })).toBeVisible();
    const description = page.locator('#listing-description');
    await description.fill('Updated synthetic listing copy.');

    const patchRequest = page.waitForRequest(
      (req) =>
        req.method() === 'PATCH' &&
        req.url().includes(`/api/vehicle-stock/${VEHICLE_ID}/listing`) &&
        req.postDataJSON()?.expected_revision === 2,
    );
    await patchRequest;
    await expect(page.getByText(/gespeichert/i)).toBeVisible({ timeout: 10_000 });

    await page.getByRole('tab', { name: 'MOBILE.DE' }).click();
    await expect(page.getByRole('tabpanel')).toContainText(
      /Mileage is required|Kilometerstand ist für den Export erforderlich|Dieses Feld muss vor dem Export geprüft werden/i,
    );
  });

  test('shows revision conflict banner when auto-save returns 409', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Vehicle');
    const stockRow = createMockVehicleStockRow({ id: 'listing-vehicle-409' });

    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 'site-1',
            code: 'MAIN',
            name: 'Main site',
            legalEntityId: 'entity-1',
            legalEntityName: 'Synthetic Motors GmbH',
          },
        ]),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([stockRow])),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/listing-vehicle-409'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...stockRow,
          purchases: [{ id: PURCHASE_ID, purchase_number: 'VP-100', status: 'RECEIVED' }],
          sales: [],
          workshop_orders: [],
        }),
      });
    });

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/vehicle-stock/listing-vehicle-409/listing'),
      async (route) => {
        if (route.request().method() === 'GET') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(mockListing({ vehicle_id: 'listing-vehicle-409' })),
          });
        }
        if (route.request().method() === 'PATCH') {
          return route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({
              code: 'VEHICLE_LISTING_REVISION_CONFLICT',
              message: 'Listing was modified by another request.',
            }),
          });
        }
        return route.fallback();
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/vehicle-stock/listing-vehicle-409/listing/export/validate'),
      async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ channels: [] }) });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/vehicle-stock/listing-vehicle-409/photos'),
      async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
      },
    );

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-equipment-options'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/vehicle-stock/listing-vehicle-409/equipment'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ stock_purchase_id: PURCHASE_ID, selections: [], free_text_items: [] }),
        });
      },
    );

    await corePage.navigate('/vehicle-stock/listing-vehicle-409/listing');
    const conflictResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        response.url().includes('/api/vehicle-stock/listing-vehicle-409/listing') &&
        response.status() === 409,
    );
    await page.locator('#listing-description').fill('Conflict while saving.');
    await conflictResponse;

    await expect(
      page.getByRole('button', { name: /Reload current version|Aktuelle Version laden/i }),
    ).toBeVisible();
  });

  test('creates listing after null 200 without 4xx or console error', async ({ page }, testInfo) => {
    const clientErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('response', (r) => {
      if (r.url().includes('/listing') && r.status() >= 400) clientErrors.push(`${r.status()} ${r.url()}`);
    });
    page.on('console', (m) => {
      if (m.type() === 'error' && m.location().url.includes('/listing')) consoleErrors.push(m.text());
    });
    const corePage = new AutoCorePage(page, 'Vehicle');
    const stockRow = createMockVehicleStockRow({ id: VEHICLE_ID });
    let listingGetCount = 0;
    let postCount = 0;

    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 'site-1',
            code: 'MAIN',
            name: 'Main site',
            legalEntityId: 'entity-1',
            legalEntityName: 'Synthetic Motors GmbH',
          },
        ]),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([stockRow])),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...stockRow,
          purchases: [{ id: PURCHASE_ID, purchase_number: 'VP-100', status: 'RECEIVED' }],
          sales: [],
          workshop_orders: [],
        }),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), async (route) => {
      if (route.request().method() === 'GET') {
        listingGetCount += 1;
        if (listingGetCount === 1) {
          return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockListing()),
        });
      }
      if (route.request().method() === 'POST') {
        postCount += 1;
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(mockListing({ revision: 1 })),
        });
      }
      return route.fallback();
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing/price-history`), (route) =>
      route.fulfill({ json: { items: [] } }),
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing/export/validate`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ channels: [] }),
        });
      },
    );

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/photos`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-equipment-options'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/equipment`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ stock_purchase_id: PURCHASE_ID, selections: [], free_text_items: [] }),
      });
    });

    await corePage.navigate(`/vehicle-stock/${VEHICLE_ID}/listing`);
    await expect(page.getByRole('heading', { name: /Edit listing|Inserat bearbeiten/i })).toBeVisible();
    expect(postCount).toBe(1);
    expect(clientErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
    await testInfo.attach('listing-editor-first-open-no-listing-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('shows load error when listing GET fails without creating', async ({ page }) => {
    const failVehicleId = 'listing-vehicle-fail-get';
    const corePage = new AutoCorePage(page, 'Vehicle');
    const stockRow = createMockVehicleStockRow({ id: failVehicleId });
    let postCount = 0;

    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 'site-1',
            code: 'MAIN',
            name: 'Main site',
            legalEntityId: 'entity-1',
            legalEntityName: 'Synthetic Motors GmbH',
          },
        ]),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([stockRow])),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${failVehicleId}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...stockRow,
          purchases: [{ id: PURCHASE_ID, purchase_number: 'VP-100', status: 'RECEIVED' }],
          sales: [],
          workshop_orders: [],
        }),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${failVehicleId}/listing`), async (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'fail' }),
        });
      }
      if (route.request().method() === 'POST') {
        postCount += 1;
        return route.fulfill({ status: 201, body: JSON.stringify(mockListing({ vehicle_id: failVehicleId })) });
      }
      return route.fallback();
    });

    await corePage.navigate(`/vehicle-stock/${failVehicleId}/listing`);
    await expect(
      page.getByRole('heading', { name: /Could not load listing|Inserat konnte nicht geladen werden/i }),
    ).toBeVisible();
    expect(postCount).toBe(0);
  });
});

const REGISTRY_PHOTOS = [
  { id: 'ph-1', width: 800, height: 600 },
  { id: 'ph-2', width: 1024, height: 768 },
  { id: 'ph-3', width: 640, height: 480 },
];

async function mockEditorRoutes(page: Page, patches: string[][]) {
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
      return route.fulfill({ json: mockListing({ revision: 3, photos: (body.photo_ids ?? []).map((id, position) => ({ media_id: id, position })) }) });
    }
    return route.fulfill({ json: mockListing({ photos: [{ media_id: 'ph-1', position: 0 }, { media_id: 'ph-2', position: 1 }] }) });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing/price-history`), (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing/export/validate`), (route) =>
    route.fulfill({ json: { channels: [] } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/photos`), (route) =>
    route.fulfill({ json: REGISTRY_PHOTOS }),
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
      await mockEditorRoutes(page, patches);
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

      await page.locator('[data-action-id="vehicleListing.includePhoto.ph3"]').click();
      await expect.poll(() => patches.at(-1)).toEqual(['ph-2', 'ph-1', 'ph-3']);
      await page.locator('[data-action-id="vehicleListing.excludePhoto.ph3"]').click();
      await expect(page.getByRole('alertdialog')).toContainText('Foto entfernen?');
      await testInfo.attach(`listing-editor-remove-photo-confirm-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await page.getByRole('alertdialog').getByRole('button', { name: 'Entfernen' }).click();
      await expect.poll(() => patches.at(-1)).toEqual(['ph-2', 'ph-1']);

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

      await expect(
        page.getByRole('option').and(page.locator('[data-action-id="vehicleListing.channelActive"]')),
      ).toBeVisible();

      await page.getByRole('option').and(page.locator('[data-action-id="vehicleListing.back"]')).click();
      await expect(page).toHaveURL(new RegExp(`/vehicle-stock/${VEHICLE_ID}$`));
    });
  });
}

test.describe('Vehicle listing price', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test('AUT-3594 WHEN the price is changed twice THEN the large cut asks first and the history lists both', async ({ page }, testInfo) => {
    const changes: Array<Record<string, string | null>> = [];
    let price = '15990.00';
    let revision = 2;
    await mockEditorRoutes(page, []);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) => {
      if (route.request().method() === 'PATCH') {
        const next = (route.request().postDataJSON() as { price_gross_eur: number }).price_gross_eur.toFixed(2);
        changes.unshift({
          changed_at: new Date().toISOString(),
          changed_by_name: 'Berta Beispiel',
          old_price_gross_eur: price,
          new_price_gross_eur: next,
        });
        price = next;
        revision += 1;
      }
      return route.fulfill({ json: mockListing({ revision, price_display: { price_gross_eur: price } }) });
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing/price-history`), (route) =>
      route.fulfill({ json: { items: changes } }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing/price-check`), (route) => {
      const asked = Number(new URL(route.request().url()).searchParams.get('price_gross_eur'));
      return route.fulfill({ json: { warnings: asked < 1000 ? ['LARGE_CHANGE', 'BELOW_FLOOR'] : [] } });
    });
    await page.goto(`/vehicle-stock/${VEHICLE_ID}/listing`);

    const field = page.locator('#listing-price');
    await field.fill('14990');
    await field.blur();
    await expect(page.getByText(/Preis zuletzt geändert am .* von Berta Beispiel/)).toBeVisible();

    await field.fill('500');
    await field.blur();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('Preis unter der Untergrenze');
    await expect.poll(async () => (await dialog.getByRole('button', { name: 'Preis speichern' }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await testInfo.attach('listing-price-confirm-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    await dialog.getByRole('button', { name: 'Preis speichern' }).click();

    await page.getByText('Preisverlauf').click();
    const history = page.getByTestId('listing-price-history');
    await expect(history.getByRole('listitem')).toHaveCount(2);
    await expect(history).toContainText(/14\.990,00.*→.*500,00/);
    await history.scrollIntoViewIfNeeded();
    await testInfo.attach('listing-price-history-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Vehicle listing editor on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('AUT-3600 WHEN the listing with field errors is opened at 390px THEN nothing is wider than the screen', async ({ page }, testInfo) => {
    await mockEditorRoutes(page, []);
    const fields = ['listing.description', 'price_gross_eur', 'vat_display', 'portal_category', 'equipment_free_text', 'images', 'vehicle.mileage_km'];
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing/export/validate`), (route) =>
      route.fulfill({
        json: {
          channels: [{
            platform: 'MOBILE_DE',
            serializer_profile: 'MOBILE_DE_REFERENCE_V1',
            serializer_supported: true,
            issues: fields.map((field) => ({ field, code: 'LISTING_VEHICLE_MILEAGE_REQUIRED', message: 'Mileage is required.' })),
          }],
        },
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-equipment-options'), (route) =>
      route.fulfill({
        json: {
          data: ['Anhängerkupplung', 'Adaptiver Abstandsregeltempomat', 'Einparkhilfe mit Rückfahrkamera'].map((label, index) => ({
            id: `opt-${index}`, code: `O${index}`, label_de: label, label_en: label, category: 'COMFORT', active: true,
          })),
        },
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) =>
      route.fulfill({ json: mockListing({ description: 'Unfallfrei, Serviceheft: https://beispiel.example/fahrzeug/serviceheft-vollstaendig-und-lueckenlos-gefuehrt', photos: [{ media_id: 'ph-1', position: 0 }, { media_id: 'ph-2', position: 1 }] }) }),
    );
    await page.goto(`/vehicle-stock/${VEHICLE_ID}/listing`);
    await expect(page.locator('#listing-description')).toBeVisible();
    await expect(page.locator('[data-action-id="vehicleListing.includePhoto.ph3"]')).toBeVisible();
    await expect(page.getByRole('tabpanel')).toBeVisible();

    await expectNoPageScroll(page);
    expect(await controlsShorterThan44(page.locator('main'))).toEqual([]);
    await testInfo.attach('aut3600-listing-editor-fits-de-390', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });
});
