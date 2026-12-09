import { test, expect, type Page } from '@playwright/test';
import { DE_SETTINGS } from './helpers/de-settings';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockAccountingProfile, createMockLegalEntity, createMockWorkshopOrder } from './utils/mock-factories';
import { mockCommonSettingsApi } from './utils/settings-api-mocks';

const PACKAGE = {
  id: 'pkg-1',
  code: 'SVC-BASIC',
  name: 'Basisservice',
  is_active: true,
  versions: [
    {
      id: 'ver-1',
      version: 1,
      valid_from: '2026-01-01',
      valid_to: null,
      fixed_price_net: '199.00',
      items: [],
    },
  ],
};

const DOCUMENT_BRANDING = {
  revision: 1,
  activeRevision: 1,
  activeTheme: {
    schemaVersion: 1,
    presetId: 'standard-v1',
    logoAssetId: null,
    primaryColor: '#111827',
    secondaryColor: '#E5E7EB',
    fontId: 'acp-sans-v1',
    headerBand: 'none',
    footerBand: 'none',
    headerText: '',
    footerText: '',
  },
  draftTheme: null,
  confirmedAt: null,
  confirmedByUserId: null,
  capabilities: {
    extractionAvailable: false,
    theme: { decorativeTextMaxCodePoints: 120 },
    uploads: {
      logo: { maxBytes: 2097152, mimeTypes: ['image/png'], accept: 'image/png', requirementLabel: 'PNG' },
      source: { maxBytes: 10485760, mimeTypes: ['application/pdf'], accept: 'application/pdf', requirementLabel: 'PDF' },
    },
  },
  draftSourceAssetId: null,
  draftSourceAsset: null,
};

async function mockLaborSettings(page: Page, packages: unknown[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/categories'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ categories: [] }) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/packages'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: packages }) }),
  );
}

test.describe('Labor packages and shop supplies settings', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('package list shows fixed-price package (happy)', async ({ page }, testInfo) => {
    await mockLaborSettings(page, [PACKAGE]);
    await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/labor');
    await expect(page.getByTestId('labor-package-SVC-BASIC')).toBeVisible();
    await testInfo.attach('labor-packages-list-de-375', {
      body: await page.getByTestId('labor-packages-section').screenshot(),
      contentType: 'image/png',
    });
  });

  test('empty state when no package exists (empty)', async ({ page }, testInfo) => {
    await mockLaborSettings(page, []);
    await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/labor');
    await expect(page.getByTestId('labor-packages-empty')).toBeVisible();
    await testInfo.attach('labor-packages-empty-de-375', {
      body: await page.getByTestId('labor-packages-section').screenshot(),
      contentType: 'image/png',
    });
  });

  test('incomplete package is rejected before any request (error)', async ({ page }, testInfo) => {
    await mockLaborSettings(page, []);
    let posted = false;
    await page.route(AutoCorePage.apiRouteMatcher('/api/labor/packages'), async (route) => {
      if (route.request().method() === 'POST') posted = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [] }) });
    });
    await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/labor');
    await page.getByRole('button', { name: 'Paket anlegen' }).click();
    await page.getByRole('button', { name: 'Speichern' }).click();
    const error = page.getByText('Code und Name angeben');
    await error.scrollIntoViewIfNeeded();
    await expect(error).toBeInViewport();
    await testInfo.attach('labor-package-error-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(posted).toBe(false);
  });

  test('shop supplies card saves percent and base (happy)', async ({ page }, testInfo) => {
    const entity = createMockLegalEntity({ id: 'le-1', name: 'Werkstatt GmbH' });
    let patched: Record<string, unknown> | null = null;
    await mockCommonSettingsApi(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities/le-1/accounting-profile'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockAccountingProfile({ legal_entity_id: 'le-1' })),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities/le-1/document-branding'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(DOCUMENT_BRANDING) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([entity]) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities/le-1'), async (route) => {
      if (route.request().method() === 'PATCH') {
        patched = route.request().postDataJSON() as Record<string, unknown>;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...entity, shop_supplies_enabled: true, shop_supplies_percent: '5.00', shop_supplies_base: 'LABOR' }),
        });
        return;
      }
      await route.continue();
    });
    await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/legal-entities/le-1/shop-supplies');
    await page.locator('#shop-supplies-enabled').click();
    await page.locator('#shop-supplies-percent').fill('5');
    await page.locator('#shop-supplies-base').click();
    await page.getByRole('option', { name: 'Nur Arbeit' }).click();
    await page.getByRole('button', { name: 'Speichern' }).first().click();
    await expect.poll(() => patched?.shopSuppliesPercent).toBe(5);
    expect(patched?.shopSuppliesBase).toBe('LABOR');
    await expect(page.getByText('Kleinmaterial-Einstellungen gespeichert')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.locator('#shop-supplies-percent').scrollIntoViewIfNeeded();
    await testInfo.attach('shop-supplies-card-saved-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(patched?.shopSuppliesEnabled).toBe(true);
  });

  test('package picker adds the package lines to a task (happy)', async ({ page }, testInfo) => {
    const order = {
      ...createMockWorkshopOrder({ id: 'wo-pkg', order_number: 'WO-PKG-1', status: 'INTAKE' }),
      vehicle_id: 'veh-pkg',
    };
    const packageLine = {
      id: 'line-pkg-1',
      type: 'LABOR',
      itemNo: 'SVC-BASIC',
      description: 'Basisservice Arbeit',
      qty: 1,
      unitPrice: 199,
      packageVersionId: 'ver-1',
      packageGroupId: 'grp-1',
    };
    let added = false;
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-pkg'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...order,
          tasks: order.tasks.map((task) => ({
            ...task,
            lineItems: added ? [...task.lineItems, packageLine] : task.lineItems,
          })),
        }),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-pkg/estimates'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/labor/packages/applicable'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          hasMore: false,
          items: [
            { package_id: 'pkg-1', code: 'SVC-BASIC', name: 'Basisservice', version_id: 'ver-1', version: 1, fixed_price_net: '199.00' },
          ],
        }),
      }),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-pkg/tasks/TASK-1/package-lines'),
      (route) => {
        added = true;
        return route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
      },
    );
    await new AutoCorePage(page, 'Order').navigate('/workshop/orders/wo-pkg');
    await page.getByRole('button', { name: /General Inspection/ }).click({ position: { x: 20, y: 10 } });
    const trigger = page.getByTestId('task-package-trigger-TASK-1');
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();
    await expect(page.getByText('Basisservice')).toBeVisible();
    await testInfo.attach('task-package-picker-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.getByText('Basisservice').click();
    await expect(page.getByText('Basisservice Arbeit').first()).toBeVisible();
    await testInfo.attach('task-package-lines-added-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
