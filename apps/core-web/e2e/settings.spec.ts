import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants';
import enSettings from '../../../locales/en/settings.json' with { type: 'json' };
import {
  createMockFinanceSettings,
  createMockRevenueGroup,
  createMockBrand,
  createMockEmployee,
  createMockBay,
  createMockStorageLocation,
  createMockLaborCategory,
  createMockLaborOperation,
  createMockListResponse,
} from './utils/mock-factories';

/**
 * Blueprint: Settings Page
 *
 * Verifies that the global settings hub appropriately scales across domains
 * without tightly coupling to backend seeded state.
 */
test.describe('Blueprint: Settings Page', () => {
  test('Settings tab navigation and content rendering across tabs', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Settings');

    const waitForApiResponse = (path: string) =>
      page.waitForResponse((response) => {
        return AutoCorePage.apiRouteMatcher(path).test(response.url()) && response.ok();
      });

    const mockFinance = createMockFinanceSettings({ invoice_prefix: 'TEST-', next_invoice_number: 999 });
    const mockRevenueGroup = createMockRevenueGroup({ name: 'Parts Revenue' });
    const mockBrand = createMockBrand({ name: 'Stellantis' });
    const mockEmployee = createMockEmployee({ name: 'Alex Novak', role: 'MECHANIC', sortOrder: 10 });
    const mockBay = createMockBay({ name: 'Bay 01', sortOrder: 1 });
    const mockLocation = createMockStorageLocation({ name: 'Aisle F' });
    const mockLaborCategory = createMockLaborCategory({ name: 'Diagnostic Labor' });
    const mockLaborOperation = createMockLaborOperation({ description: 'Engine Diagnostics' });

    // 1. Mock Endpoints BEFORE Navigation
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockFinance),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([mockRevenueGroup]),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), async (route) => {
      // List response structure is { data, meta } for brands endpoint
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([mockBrand])),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([mockLocation]),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([mockEmployee])),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([mockBay])),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/labor/categories'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([mockLaborCategory])),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/labor/operations'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([mockLaborOperation])),
      });
    });

    // 2. Navigate to settings overview
    await corePage.navigate('/settings');
    await expect(page.getByRole('heading', { level: 1, name: DE_SETTINGS.page.title })).toBeVisible();

    // 3. Navigate to Finance subpage via tile
    await page.locator('main a[href="/settings/finance"]').click();
    await expect(page).toHaveURL(/\/settings\/finance$/);
    await expect(page.getByRole('heading', { level: 1, name: DE_SETTINGS.tabs.finance })).toBeVisible();
    await expect(page.getByLabel(DE_SETTINGS.finance.invoicing.prefix)).toHaveValue('TEST-');
    await expect(page.getByLabel(DE_SETTINGS.finance.invoicing.nextNumber)).toHaveValue('999');

    // 4. Navigate to Revenue Groups via overview
    await page.getByRole('link', { name: DE_SETTINGS.page.backToOverview }).click();
    await page.locator('main a[href="/settings/revenue-groups"]').click();
    await expect(page).toHaveURL(/\/settings\/revenue-groups$/);
    await expect(page.getByRole('cell', { name: 'Parts Revenue', exact: true })).toBeVisible();

    // Verify Revenue Group Create dialog opens
    await page.getByRole('button', { name: DE_SETTINGS.revenueGroups.addDialog.trigger, exact: true }).click();
    await expect(page.getByRole('dialog', { name: DE_SETTINGS.revenueGroups.addDialog.title })).toBeVisible();
    await page.keyboard.press('Escape');

    // 5. Navigate to Brands via overview
    await page.getByRole('link', { name: DE_SETTINGS.page.backToOverview }).click();
    await page.locator('main a[href="/settings/brands"]').click();
    await expect(page).toHaveURL(/\/settings\/brands$/);
    // exact: the row actions are named "Edit brand Stellantis" / "Delete brand Stellantis" (AUT-471),
    // so a substring match would also resolve to the actions cell.
    await expect(page.getByRole('cell', { name: 'Stellantis', exact: true })).toBeVisible();

    // Verify Brand Create dialog opens
    await page.getByRole('button', { name: DE_SETTINGS.brands.addDialog.trigger, exact: true }).click();
    await expect(page.getByRole('dialog', { name: DE_SETTINGS.brands.addDialog.addTitle })).toBeVisible();
    await page.keyboard.press('Escape');

    // 6. Navigate to Storage Locations via overview
    await page.getByRole('link', { name: DE_SETTINGS.page.backToOverview }).click();
    await page.locator('main a[href="/settings/locations"]').click();
    await expect(page).toHaveURL(/\/settings\/locations$/);
    await expect(page.locator('text="Aisle F"').first()).toBeVisible();

    // (Storage locations creation is inline in SettingsPage, so no dialog test needed, just the button visibility)
    await expect(page.getByRole('button', { name: DE_SETTINGS.storageLocations.form.submit })).toBeVisible();

    // 7. Navigate to Employees via overview
    await page.getByRole('link', { name: DE_SETTINGS.page.backToOverview }).click();
    await page.locator('main a[href="/settings/employees"]').click();
    await expect(page).toHaveURL(/\/settings\/employees$/);
    // AUT-1412: employees live under HR; the settings tab only links there.
    await expect(page.getByTestId('employee-table')).toHaveCount(0);
    await expect(page.getByRole('link', { name: DE_SETTINGS.employees.openHr })).toHaveAttribute('href', '/hr/employees');

    // 8. Navigate to Bays via overview
    await page.getByRole('link', { name: DE_SETTINGS.page.backToOverview }).click();
    const baysResponsePromise = waitForApiResponse('/api/bays');
    await page.locator('main a[href="/settings/bays"]').click();
    await expect(page).toHaveURL(/\/settings\/bays$/);
    await baysResponsePromise;
    await expect(page.getByRole('cell', { name: 'Bay 01', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: DE_SETTINGS.bays.createButton })).toBeVisible();

    await page.getByRole('button', { name: DE_SETTINGS.bays.createButton }).click();
    await expect(page.getByRole('dialog', { name: DE_SETTINGS.bays.dialog.title })).toBeVisible();
    await page.keyboard.press('Escape');

    // 9. Navigate to Labor via overview
    await page.getByRole('link', { name: DE_SETTINGS.page.backToOverview }).click();
    const laborCategoriesResponsePromise = waitForApiResponse('/api/labor/categories');
    await page.locator('a[href="/settings/labor"]').click();
    await expect(page).toHaveURL(/\/settings\/labor$/);
    await laborCategoriesResponsePromise;
    await expect(page.getByText('Diagnostic Labor').first()).toBeVisible();

    // Verify Labor category add form is visible
    await expect(page.getByRole('button', { name: DE_SETTINGS.labor.categories.addDialog.submit })).toBeVisible();
  });

  test('Fiscal lock date confirmation dialog opens on first set and saves after confirming', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Settings');
    let currentSettings = createMockFinanceSettings({ lock_date: null });
    const patchPayloads: unknown[] = [];
    await page.clock.setFixedTime(new Date('2026-12-06T10:00:00'));

    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as { lock_date?: string | null };
        patchPayloads.push(body);
        currentSettings = {
          ...currentSettings,
          lock_date: body.lock_date ? `${body.lock_date}T00:00:00.000Z` : currentSettings.lock_date,
        };
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(currentSettings),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(currentSettings),
      });
    });

    await corePage.navigate('/settings/finance');
    const lockDateInput = page.getByRole('textbox', { name: DE_SETTINGS.finance.fiscal.lockDate });
    await expect(lockDateInput).toBeVisible();

    await lockDateInput.fill('31.10.2026');
    await page.getByRole('button', { name: DE_SETTINGS.finance.saveChanges }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(DE_SETTINGS.finance.lockDialog.title)).toBeVisible();
    expect(patchPayloads).toHaveLength(0);

    await testInfo.attach('fiscal-lock-dialog-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(dialog).toBeVisible();
    await testInfo.attach('fiscal-lock-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await dialog.getByRole('button', { name: DE_SETTINGS.finance.lockDialog.confirm }).click();
    await expect(dialog).toBeHidden();
    expect(patchPayloads).toEqual([
      expect.objectContaining({
        lock_date: '2026-10-31',
      }),
    ]);
  });

  test('Fiscal lock date today or later is rejected at the field, dialog names the date (AUT-1639)', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Settings');
    const patchPayloads: unknown[] = [];
    await page.clock.setFixedTime(new Date('2026-12-06T10:00:00'));

    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
      if (route.request().method() === 'PATCH') {
        patchPayloads.push(route.request().postDataJSON());
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockFinanceSettings({ lock_date: null })),
      });
    });

    await corePage.navigate('/settings/finance');
    const lockDateInput = page.getByRole('textbox', { name: DE_SETTINGS.finance.fiscal.lockDate });
    await expect(lockDateInput).toBeVisible();

    await lockDateInput.fill('31.12.2026');
    await expect(page.getByRole('alert').filter({ hasText: DE_SETTINGS.finance.fiscal.lockDateNotPast })).toBeVisible();
    await page.getByRole('button', { name: DE_SETTINGS.finance.saveChanges }).click();
    await expect(page.getByRole('alertdialog')).toBeHidden();
    expect(patchPayloads).toHaveLength(0);
    await testInfo.attach('fiscal-lock-future-date-error-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await testInfo.attach('fiscal-lock-future-date-error-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.getByRole('button', { name: DE_SETTINGS.finance.fiscal.previousMonthEnd }).click();
    await expect(lockDateInput).toHaveValue('30.11.2026');
    await page.getByRole('button', { name: DE_SETTINGS.finance.saveChanges }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('30.11.2026');
    await testInfo.attach('fiscal-lock-dialog-names-date-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await dialog.getByRole('button', { name: DE_SETTINGS.finance.lockDialog.confirm }).click();
    await expect(dialog).toBeHidden();
    expect(patchPayloads).toEqual([expect.objectContaining({ lock_date: '2026-11-30' })]);
  });
});

type SingleTitleCase = {
  /** Settings section route, e.g. `bays` for `/settings/bays`. */
  path: string;
  /** The section name the shell renders as the page h1. */
  title: string;
  /** Explanatory paragraph that used to sit under the section's own heading. */
  paragraph?: string;
  /** Primary action that must stay reachable after the header block goes. */
  action?: string;
};

/**
 * Sentences AUT-1165 deleted together with the duplicate section headings. Their locale keys are gone,
 * so the assertions carry the copy literally and still catch the sentence returning under another key.
 */
type NoDescriptionSection = 'bays' | 'employees' | 'team' | 'locations' | 'revenue-groups' | 'brands' | 'notifications';

const removedSectionDescriptions: Record<'de' | 'en', Record<NoDescriptionSection, string>> = {
  de: {
    bays: 'Werkstatt-Arbeitsplätze und ihre Reihenfolge verwalten.',
    employees: 'Werkstattpersonal für Zuweisungen verwalten.',
    team: 'Mandantenbenutzer einladen und ihre Mitgliedsrollen verwalten.',
    locations: 'Hierarchische Lagerplätze für Ihr Lager verwalten.',
    'revenue-groups': 'Erlöse für Buchhaltung und Steuerbericht kategorisieren.',
    brands: 'Zentral verwaltete Fahrzeugmarken und Teilehersteller.',
    notifications: 'Push-Nachrichten auf diesem Gerät und die Ereignisse, die sie auslösen.',
  },
  en: {
    bays: 'Manage workshop service bays and their ordering.',
    employees: 'Manage workshop personnel available for assignments.',
    team: 'Invite tenant users and manage their membership roles.',
    locations: 'Manage hierarchical bin locations for your warehouse.',
    'revenue-groups': 'Categorize your revenue for accounting and tax reporting.',
    brands: 'Centralized vehicle makes and part manufacturers.',
    notifications: 'Push messages on this device and the events that trigger them.',
  },
};

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const listBody = { data: [], meta: { total: 0, page: 1, limit: 20, pageCount: 1 } };

const openingHours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  isClosed: weekday >= 6,
  openTime: '07:30',
  closeTime: '17:00',
}));

/** Every section is served empty; only the endpoints whose shape is not a list page need an explicit body. */
async function mockSettingsSectionApis(page: Page) {
  const mock = (path: string, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)));

  await mock('/api/finance/settings', { lock_date: null, invoice_prefix: 'RE-', next_invoice_number: 1000 });
  await mock('/api/finance/revenue-groups', []);
  await mock('/api/brands', listBody);
  await mock('/api/employees', listBody);
  await mock('/api/bays', listBody);
  await mock('/api/tenant-members', listBody);
  await mock('/api/sites', []);
  await mock('/api/me/sites', []);
  await mock('/api/legal-entities', []);
  await mock('/api/inventory/locations/tree', []);
  await mock('/api/settings/catalog-providers', {
    id: 'catalog-settings-1',
    defaultIdentityAdapterId: null,
    defaultPartsAftermarketAdapterId: null,
    defaultLaborAftermarketAdapterId: null,
    defaultLaborCategoryId: null,
    defaultLaborCategory: null,
    awMinutes: 6,
    hasIdentityCredential: false,
    hasPartsAftermarketCredential: false,
    hasLaborAftermarketCredential: false,
    oemConcerns: [],
    updatedAt: '2026-12-01T00:00:00.000Z',
  });
  await mock('/api/margin-rules', []);
  await mock('/api/labor/categories', listBody);
  await mock('/api/labor/operations', listBody);
  await mock('/api/tenant-api-keys', listBody);
  await mock('/api/audit-logs', listBody);
  await mock('/api/custom-fields/definitions', []);
  await mock('/api/imports', listBody);
  await mock('/api/imports/entity-types', { data: [] });
  await mock('/api/imports/sources', { data: [] });
  await mock('/api/workshop/settings', {
    timezone: 'Europe/Vienna',
    slotMinutes: 60,
    holidayCountryIso: 'AT',
    holidaySubdivisionCode: null,
    openingHours,
  });
  await mock('/api/workshop/holidays', { data: [] });
  await mock('/api/workshop/resources', []);
  await mock('/api/voice-translation/settings', {
    targetLanguageCode: 'de',
    googleProjectId: '',
    googleLocation: 'global',
    hasGoogleCredential: false,
  });
}

function singleTitleCases(language: 'de' | 'en'): SingleTitleCase[] {
  const copy = language === 'de' ? DE_SETTINGS : enSettings;
  const removed = removedSectionDescriptions[language];
  return [
    { path: 'bays', title: copy.tabs.bays, paragraph: removed.bays, action: copy.bays.createButton },
    { path: 'employees', title: copy.tabs.employees, paragraph: removed.employees },
    { path: 'team', title: copy.tabs.team, paragraph: removed.team, action: copy.team.inviteButton },
    { path: 'api-keys', title: copy.tabs.apiKeys, action: copy.apiKeys.createButton },
    { path: 'audit-logs', title: copy.tabs.auditLogs },
    { path: 'locations', title: copy.tabs.locations, paragraph: removed.locations },
    { path: 'revenue-groups', title: copy.tabs.revenueGroups, paragraph: removed['revenue-groups'], action: copy.revenueGroups.addDialog.trigger },
    { path: 'brands', title: copy.tabs.brands, paragraph: removed.brands, action: copy.brands.addDialog.trigger },
    { path: 'sites', title: copy.tabs.sites },
    { path: 'legal-entities', title: copy.tabs.legalEntities, action: copy.legalEntities.create.submit },
    { path: 'notifications', title: copy.tabs.notifications, paragraph: removed.notifications },
    { path: 'voice-translation', title: copy.tabs.voiceTranslation, action: copy.voiceTranslation.save },
    { path: 'margin-rules', title: copy.tabs.marginRules, action: copy.marginRules.createButton },
    { path: 'data-import', title: copy.tabs.dataImport },
    { path: 'custom-fields', title: copy.tabs.customFields, action: copy.customFields.newField },
    { path: 'finance', title: copy.tabs.finance },
    { path: 'hours', title: copy.tabs.hours },
    { path: 'labor', title: copy.tabs.labor },
    { path: 'vehicle-data', title: copy.tabs.vehicleData },
  ];
}

/**
 * AUT-1165: the settings shell owns the page title, so a section renders no second heading with the
 * page name and no explanatory paragraph, while its primary action stays reachable.
 */
async function expectSingleSectionTitle(page: Page, testCase: SingleTitleCase) {
  await new AutoCorePage(page, '').navigate(`/settings/${testCase.path}`);

  const headings = page.getByRole('heading', { name: testCase.title, exact: true });
  await expect(headings, `"${testCase.title}" renders more than once`).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1, name: testCase.title, exact: true })).toHaveCount(1);
  if (testCase.paragraph) {
    await expect(page.getByText(testCase.paragraph, { exact: true })).toHaveCount(0);
  }
  if (testCase.action) {
    await expect(page.getByRole('button', { name: testCase.action, exact: true }).first()).toBeVisible();
  }
}

test.describe('AUT-1165: settings sections show their title once', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-custom-fields-enabled', 'true'));
    await mockSettingsSectionApis(page);
  });

  for (const width of [1280, 375] as const) {
    for (const language of ['de', 'en'] as const) {
      test(`every settings section at ${width}px in ${language.toUpperCase()} keeps exactly one heading with the page name`, async ({ page }, testInfo) => {
        test.setTimeout(180_000);
        await page.setViewportSize({ width, height: 900 });
        await page.addInitScript(({ key, value }) => window.localStorage.setItem(key, value), {
          key: UI_LANGUAGE_STORAGE_KEY,
          value: language,
        });

        const copy = language === 'de' ? DE_SETTINGS : enSettings;
        const cases = singleTitleCases(language);
        // The review stages the first 40 screenshots. These four pages are attached
        // before the per-route shots so hours, Lagerorte, labor, and vehicle data fit.
        if (width === 1280) {
          const sectionShots: { path: string; ready: () => Promise<void> }[] = [
            {
              path: 'hours',
              ready: async () => {
                await expect(page.getByRole('heading', { level: 2, name: copy.workshopHours.title, exact: true })).toBeVisible();
                await expect(page.getByRole('heading', { level: 2, name: copy.workshopHours.holidays.title, exact: true })).toBeVisible();
              },
            },
            {
              path: 'locations',
              ready: async () => {
                await expect(page.getByRole('heading', { level: 2, name: copy.storageLocations.add.title, exact: true })).toBeVisible();
              },
            },
            {
              path: 'labor',
              ready: async () => {
                await expect(page.getByRole('heading', { level: 3, name: copy.labor.categories.title, exact: true })).toBeVisible();
              },
            },
            {
              path: 'vehicle-data',
              ready: async () => {
                await expect(page.getByRole('heading', { level: 2, name: copy.vehicleData.catalog.title, exact: true })).toBeVisible();
              },
            },
          ];
          for (const section of sectionShots) {
            const testCase = cases.find((item) => item.path === section.path);
            if (!testCase) continue;
            await expectSingleSectionTitle(page, testCase);
            await section.ready();
            await testInfo.attach(`aut1165-${section.path}-${language}`, {
              body: await page.screenshot({ fullPage: true }),
              contentType: 'image/png',
            });
          }
        }

        const shotPaths = new Set([
          'bays',
          'team',
          'employees',
          'api-keys',
          'audit-logs',
          'revenue-groups',
          'brands',
          'sites',
          'legal-entities',
          'finance',
        ]);
        for (const testCase of cases) {
          await expectSingleSectionTitle(page, testCase);
          if (shotPaths.has(testCase.path)) {
            await testInfo.attach(`aut1165-${testCase.path}-${language}-${width}px`, {
              body: await page.screenshot(),
              contentType: 'image/png',
            });
          }
        }

        // AUT-1165 anti-criteria: headings that separate genuinely different sections on one settings page
        // survive the de-duplication. The custom-field GDPR paragraph stays gone (AUT-1111).
        if (width === 1280) {
          await test.step('multi-section pages keep their own headings and the custom-field notice stays gone', async () => {
            const corePage = new AutoCorePage(page, '');

            await corePage.navigate('/settings/hours');
            await expect(page.getByRole('heading', { level: 2, name: copy.workshopHours.title, exact: true })).toBeVisible();
            await expect(page.getByRole('heading', { level: 2, name: copy.workshopHours.holidays.title, exact: true })).toBeVisible();

            await corePage.navigate('/settings/locations');
            await expect(page.getByRole('heading', { level: 2, name: copy.storageLocations.add.title, exact: true })).toBeVisible();

            await corePage.navigate('/settings/labor');
            await expect(page.getByRole('heading', { level: 3, name: copy.labor.categories.title, exact: true })).toBeVisible();

            await corePage.navigate('/settings/vehicle-data');
            await expect(page.getByRole('heading', { level: 2, name: copy.vehicleData.catalog.title, exact: true })).toBeVisible();

            await corePage.navigate('/settings/notifications');
            await expect(page.getByText(copy.notifications.device.title, { exact: true })).toBeVisible();

            await corePage.navigate('/settings/custom-fields');
            await expect(page.getByText(copy.customFields.legalNotice)).toHaveCount(0);
          });
        }
      });
    }
  }
});

test.describe('AUT-2186: AW minutes per OEM concern', () => {
  const concern = (code: string, awMinutes: number | null, memberMakes: { id: number; name: string }[]) => ({
    code,
    partsAdapterId: null,
    laborAdapterId: null,
    hasPartsCredential: false,
    hasLaborCredential: false,
    awMinutes,
    memberMakes,
  });

  for (const width of [1280, 375] as const) {
    test(`concern AW minutes fall back to the default, show the example and save a reset at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript(({ key, value }) => window.localStorage.setItem(key, value), {
        key: UI_LANGUAGE_STORAGE_KEY,
        value: 'de',
      });
      await mockSettingsSectionApis(page);
      await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
        route.fulfill(json(createMockListResponse([createMockBrand({ id: 3, name: 'Peugeot', isVehicleMake: true, isPartManufacturer: false })]))),
      );

      // AC4: no console/page errors and no failed or >=400 requests of the catalog-provider endpoint in this flow.
      const flowErrors: string[] = [];
      const flowUrl = /\/api\/settings\/catalog-providers/;
      page.on('console', (message) => {
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) flowErrors.push(`console: ${message.text()}`);
      });
      page.on('pageerror', (error) => flowErrors.push(`pageerror: ${error.message}`));
      page.on('requestfailed', (request) => {
        if (flowUrl.test(request.url())) flowErrors.push(`requestfailed: ${request.url()}`);
      });
      page.on('response', (response) => {
        if (response.status() >= 400 && flowUrl.test(response.url())) flowErrors.push(`${response.status()}: ${response.url()}`);
      });

      let settings = {
        id: 'catalog-settings-1',
        defaultIdentityAdapterId: null,
        defaultPartsAftermarketAdapterId: null,
        defaultLaborAftermarketAdapterId: null,
        defaultLaborCategoryId: null,
        defaultLaborCategory: null,
        awMinutes: 6,
        hasIdentityCredential: false,
        hasPartsAftermarketCredential: false,
        hasLaborAftermarketCredential: false,
        oemConcerns: [
          concern('BMW', null, []),
          concern('MERCEDES', null, []),
          concern('STELLANTIS', 5, [{ id: 3, name: 'Peugeot' }]),
        ],
        updatedAt: '2026-12-01T00:00:00.000Z',
      };
      const patches: { oemConcerns: { code: string; awMinutes?: number | null }[] }[] = [];
      await page.route(AutoCorePage.apiRouteMatcher('/api/settings/catalog-providers'), async (route) => {
        if (route.request().method() === 'PATCH') {
          const body = route.request().postDataJSON();
          patches.push(body);
          settings = {
            ...settings,
            oemConcerns: settings.oemConcerns.map((item) => {
              const update = body.oemConcerns.find((entry: { code: string }) => entry.code === item.code);
              return update && update.awMinutes !== undefined ? { ...item, awMinutes: update.awMinutes } : item;
            }),
          };
        }
        await route.fulfill(json(settings));
      });

      await new AutoCorePage(page, '').navigate('/settings/vehicle-data');
      const copy = DE_SETTINGS.vehicleData;
      const stellantis = page.locator('#vehicle-aw-minutes-STELLANTIS');
      const bmw = page.locator('#vehicle-aw-minutes-BMW');

      await expect(page.getByTestId('vehicle-aw-minutes-example')).toHaveText('1 AW = 6 Min. → 12 AW = 1,2 h');
      await expect(stellantis).toHaveValue('5');
      await expect(page.getByTestId('vehicle-aw-minutes-STELLANTIS-example')).toHaveText('1 AW = 5 Min. → 12 AW = 1 h');
      await expect(bmw).toHaveValue('');
      await expect(bmw).toHaveAttribute('placeholder', 'Standard (6)');
      await expect(page.getByTestId('vehicle-aw-minutes-BMW-example')).toHaveCount(0);
      await stellantis.scrollIntoViewIfNeeded();
      await testInfo.attach(`aut2186-aw-minutes-concern-fallback-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      await bmw.fill('7');
      await stellantis.fill('');
      await expect(page.getByTestId('vehicle-aw-minutes-BMW-example')).toHaveText('1 AW = 7 Min. → 12 AW = 1,4 h');
      await page.getByRole('button', { name: copy.saveChanges, exact: true }).click();
      await expect(page.getByText(copy.toast.saved)).toBeVisible();
      expect(patches[0].oemConcerns.find((entry) => entry.code === 'BMW')?.awMinutes).toBe(7);
      expect(patches[0].oemConcerns.find((entry) => entry.code === 'STELLANTIS')?.awMinutes).toBeNull();
      await expect(bmw).toHaveValue('7');
      await expect(stellantis).toHaveValue('');
      await testInfo.attach(`aut2186-aw-minutes-concern-saved-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      expect(flowErrors).toEqual([]);
    });

    test(`adapter select shows only known adapters and saves an empty choice as null at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript(({ key, value }) => window.localStorage.setItem(key, value), {
        key: UI_LANGUAGE_STORAGE_KEY,
        value: 'de',
      });
      await mockSettingsSectionApis(page);
      await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
        route.fulfill(json(createMockListResponse([createMockBrand({ id: 3, name: 'Peugeot', isVehicleMake: true, isPartManufacturer: false })]))),
      );

      // The API outputs null for a stored unknown adapter id (AUT-2603), so the select never shows free text.
      let settings = {
        id: 'catalog-settings-1',
        defaultIdentityAdapterId: null as string | null,
        defaultPartsAftermarketAdapterId: null as string | null,
        defaultLaborAftermarketAdapterId: null,
        defaultLaborCategoryId: null,
        defaultLaborCategory: null,
        awMinutes: 6,
        hasIdentityCredential: false,
        hasPartsAftermarketCredential: false,
        hasLaborAftermarketCredential: false,
        oemConcerns: [concern('BMW', null, []), concern('MERCEDES', null, []), concern('STELLANTIS', null, [])],
        updatedAt: '2026-12-01T00:00:00.000Z',
      };
      const patches: { defaultPartsAftermarketAdapterId?: string | null }[] = [];
      await page.route(AutoCorePage.apiRouteMatcher('/api/settings/catalog-providers'), async (route) => {
        if (route.request().method() === 'PATCH') {
          const body = route.request().postDataJSON();
          patches.push(body);
          settings = { ...settings, defaultPartsAftermarketAdapterId: body.defaultPartsAftermarketAdapterId }
        }
        await route.fulfill(json(settings));
      });

      await new AutoCorePage(page, '').navigate('/settings/vehicle-data');
      const copy = DE_SETTINGS.vehicleData;
      const parts = page.locator('#vehicle-parts-aftermarket-adapter');
      await expect(parts).toContainText(copy.catalog.notConfigured);
      await testInfo.attach(`aut2603-adapter-select-not-configured-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      await parts.click();
      await page.getByRole('option', { name: copy.catalog.adapterNames['sandbox-aftermarket-parts'] }).click();
      await page.getByRole('button', { name: copy.saveChanges, exact: true }).click();
      await expect(page.getByText(copy.toast.saved)).toBeVisible();
      expect(patches[0].defaultPartsAftermarketAdapterId).toBe('sandbox-aftermarket-parts');
      await expect(parts).toContainText(copy.catalog.adapterNames['sandbox-aftermarket-parts']);
      await testInfo.attach(`aut2603-adapter-select-known-saved-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      await parts.click();
      await page.getByRole('option', { name: copy.catalog.notConfigured }).first().click();
      await page.getByRole('button', { name: copy.saveChanges, exact: true }).click();
      await expect.poll(() => patches.length).toBe(2);
      expect(patches[1].defaultPartsAftermarketAdapterId).toBeNull();
      await expect(parts).toContainText(copy.catalog.notConfigured);
    });
  }
});
// burn-in proof
