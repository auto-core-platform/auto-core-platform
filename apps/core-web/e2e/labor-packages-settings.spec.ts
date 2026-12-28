import { test, expect, type Page } from '@playwright/test';
import EN_SETTINGS from '../../../locales/en/settings.json' with { type: 'json' };
import { DE_SETTINGS } from './helpers/de-settings';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockAccountingProfile, createMockLegalEntity, createMockWorkshopOrder } from './utils/mock-factories';
import { mockCommonSettingsApi } from './utils/settings-api-mocks';
import { trackRequests } from './utils/settled-requests';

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

/** One legal entity whose PATCH is stored, so a reload shows what was saved. Returns the PATCH bodies. */
async function mockShopSuppliesEntity(page: Page) {
  let entity = createMockLegalEntity({ id: 'le-1', name: 'Werkstatt GmbH' });
  const patches: Record<string, unknown>[] = [];
  const decimal = (value: unknown) => (typeof value === 'number' ? value.toFixed(2) : null);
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
    if (route.request().method() !== 'PATCH') {
      await route.continue();
      return;
    }
    const patch = route.request().postDataJSON() as Record<string, unknown>;
    patches.push(patch);
    entity = {
      ...entity,
      shop_supplies_enabled: patch.shopSuppliesEnabled === true,
      shop_supplies_percent: decimal(patch.shopSuppliesPercent),
      shop_supplies_base: patch.shopSuppliesBase as typeof entity.shop_supplies_base,
      shop_supplies_cap_net: decimal(patch.shopSuppliesCapNet),
    };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(entity) });
  });
  return patches;
}

/** An intake order with one task; `addPackageLine` makes the next read return the package line. */
async function mockPickerOrder(page: Page) {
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
  return {
    addPackageLine: () => {
      added = true;
    },
  };
}

async function openPackagePicker(page: Page) {
  await new AutoCorePage(page, 'Order').navigate('/workshop/orders/wo-pkg');
  await page.getByRole('button', { name: /General Inspection/ }).click({ position: { x: 20, y: 10 } });
  const trigger = page.getByTestId('task-package-trigger-TASK-1');
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
}

const applicableItem = (code: string, name: string) => ({
  package_id: code,
  code,
  name,
  version_id: `ver-${code}`,
  version: 1,
  fixed_price_net: '199.00',
});

/** Two pages for no search, one hit for the two-word search, nothing otherwise. Returns the query strings. */
async function mockPagedPackages(page: Page) {
  const queries: string[] = [];
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/packages/applicable'), (route) => {
    const params = new URL(route.request().url()).searchParams;
    const search = params.get('search');
    queries.push(params.toString());
    let body = { hasMore: true, items: [applicableItem('SVC-1', 'Ölservice')] };
    if (params.get('offset') === '1') body = { hasMore: false, items: [applicableItem('SVC-2', 'Inspektion groß')] };
    if (search) {
      body = { hasMore: false, items: search === 'vorne brems' ? [applicableItem('BRK-1', 'Bremsen vorne')] : [] };
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return queries;
}

test.describe('Labor packages and shop supplies settings', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('shop supplies card saves percent and base (happy)', async ({ page }, testInfo) => {
    const patches = await mockShopSuppliesEntity(page);
    await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/legal-entities/le-1/shop-supplies');
    await page.locator('#shop-supplies-enabled').click();
    await page.locator('#shop-supplies-percent').fill('5');
    await page.locator('#shop-supplies-base').click();
    await page.getByRole('option', { name: 'Nur Arbeit' }).click();
    await page.getByRole('button', { name: 'Speichern' }).first().click();
    await expect.poll(() => patches[0]?.shopSuppliesPercent).toBe(5);
    expect(patches[0]?.shopSuppliesBase).toBe('LABOR');
    await expect(page.getByText('Kleinmaterial-Einstellungen gespeichert')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.locator('#shop-supplies-percent').scrollIntoViewIfNeeded();
    await testInfo.attach('shop-supplies-card-saved-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(patches[0]?.shopSuppliesEnabled).toBe(true);
  });

  const capCases = [
    { language: 'de', percent: '3,5', typed: '1.500', saved: 1500, shown: '1.500,00', slug: '1500' },
    { language: 'de', percent: '3,5', typed: '1.200,50', saved: 1200.5, shown: '1.200,50', slug: '1200-50' },
    { language: 'en', percent: '3.5', typed: '1,500', saved: 1500, shown: '1,500.00', slug: '1500' },
  ] as const;

  for (const { language, percent, typed, saved, shown, slug } of capCases) {
    test(`AUT-3392 WHEN the ${language} cap ${typed} is saved and the page reloads THEN it shows ${shown}`, async ({
      page,
    }, testInfo) => {
      const problems: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(message.text());
      });
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('requestfailed', (request) => {
        if (request.url().includes('/api/legal-entities')) problems.push(request.url());
      });
      const requestsSettled = trackRequests(page);
      const patches = await mockShopSuppliesEntity(page);
      await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language);
      const copy = language === 'en' ? EN_SETTINGS : DE_SETTINGS;
      await new AutoCorePage(page, copy.page.title).navigate('/settings/legal-entities/le-1/shop-supplies');

      await page.locator('#shop-supplies-percent').fill(percent);
      await page.locator('#shop-supplies-cap').fill(typed);
      await page.getByRole('button', { name: copy.legalEntities.shopSupplies.save }).first().click();
      await expect(page.getByText(copy.legalEntities.shopSupplies.saved)).toBeVisible();
      expect(patches).toEqual([expect.objectContaining({ shopSuppliesPercent: 3.5, shopSuppliesCapNet: saved })]);

      // The save loads the list of legal entities again; a reload would cancel it.
      await requestsSettled();
      await page.reload();
      await expect(page.locator('#shop-supplies-cap')).toHaveValue(shown);
      await expect(page.locator('#shop-supplies-percent')).toHaveValue(percent);
      await page.locator('#shop-supplies-cap').scrollIntoViewIfNeeded();
      await testInfo.attach(`shop-supplies-cap-${slug}-reload-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(problems).toEqual([]);
    });
  }

  test('AUT-3392 WHEN the cap is not a number THEN the field explains it and nothing is saved', async ({
    page,
  }, testInfo) => {
    const patches = await mockShopSuppliesEntity(page);
    await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/legal-entities/le-1/shop-supplies');
    await page.locator('#shop-supplies-cap').fill('1,500.00');
    await expect(page.getByText(DE_SETTINGS.legalEntities.shopSupplies.errors.capNet.range)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Speichern' }).first()).toBeDisabled();
    expect(patches).toEqual([]);
    await page.locator('#shop-supplies-cap').evaluate((input) => input.scrollIntoView({ block: 'center' }));
    await testInfo.attach('shop-supplies-cap-invalid-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('package picker adds the package lines to a task (happy)', async ({ page }, testInfo) => {
    const order = await mockPickerOrder(page);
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
        order.addPackageLine();
        return route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
      },
    );
    await openPackagePicker(page);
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

  test('AUT-4356 WHEN more fitting packages exist THEN they can be loaded', async ({ page }, testInfo) => {
    await mockPickerOrder(page);
    const queries = await mockPagedPackages(page);
    await openPackagePicker(page);
    await expect(page.getByText('Ölservice')).toBeVisible();
    await page.getByRole('option', { name: 'Mehr laden' }).click();
    await expect(page.getByText('Inspektion groß')).toBeVisible();
    await expect(page.getByText('Ölservice')).toBeVisible();
    await expect(page.getByRole('option', { name: 'Mehr laden' })).toHaveCount(0);
    expect(queries.at(-1)).toContain('offset=1');
    await testInfo.attach('task-package-picker-loaded-more-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-4356 WHEN several words are searched THEN the hit shows, and no hit shows the empty state', async ({
    page,
  }, testInfo) => {
    await mockPickerOrder(page);
    await mockPagedPackages(page);
    await openPackagePicker(page);
    const input = page.getByPlaceholder('Paket suchen');
    await input.fill('vorne brems');
    await expect(page.getByText('Bremsen vorne')).toBeVisible();
    await testInfo.attach('task-package-picker-word-search-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    await input.fill('gibtsnicht');
    await expect(page.getByText('Kein passendes Paket')).toBeVisible();
    // The package list only: the line rows below have their own <select> options.
    await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(0);
    await testInfo.attach('task-package-picker-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
