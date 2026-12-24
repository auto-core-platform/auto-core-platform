import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_COMMON, DE_SETTINGS } from './helpers/de-settings';
import { DE_SHELL } from './helpers/de-shell';
import { mockCommonSettingsApi } from './utils/settings-api-mocks';
import { createMockAccountingProfile, createMockListResponse, createMockLegalEntity } from './utils/mock-factories';

/** AUT-3390: the last input must survive leaving the invoice data form right after typing. */
const ALPHA = 'Autohaus Alpha GmbH';
const ZWEIG = 'Autohaus Zweig GmbH';
const fields = DE_SETTINGS.legalEntities.seller.fields;
const NO_CUSTOMERS = 'Noch keine Kunden angelegt.';

const BRANDING = {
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

type Patch = { id: string; body: Record<string, unknown> };

async function setup(page: Page, options: { patchStatus?: number } = {}) {
  const entities = [
    createMockLegalEntity({ id: 'le-a', name: ALPHA, address_city: 'Wien' }),
    createMockLegalEntity({ id: 'le-b', name: ZWEIG, address_city: 'Linz' }),
  ];
  const patches: Patch[] = [];
  const problems: string[] = [];
  const isShellApi = (url: string) => {
    const path = new URL(url, 'http://localhost').pathname;
    return path.startsWith('/api/') && !/^\/api\/(legal-entities|customers)(\/|$)/.test(path);
  };
  const expectedFailure = (text: string) => options.patchStatus !== undefined && text.includes(String(options.patchStatus));
  page.on('console', (message) => {
    if (message.type() === 'error' && !isShellApi(message.location().url) && !expectedFailure(message.text()))
      problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400 && response.status() !== options.patchStatus && response.url().includes('/api/'))
      if (!isShellApi(response.url())) problems.push(`${response.status()} ${response.url()}`);
  });

  await mockCommonSettingsApi(page);
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])));
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
    route.fulfill(json(createMockListResponse([]))),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/capped-count'), (route) =>
    route.fulfill(json({ count: 0, isCapped: false })),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill(json(entities)));
  for (const entity of entities) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}`), async (route) => {
      if (route.request().method() !== 'PATCH') return route.continue();
      const body = route.request().postDataJSON() as Record<string, unknown>;
      patches.push({ id: entity.id, body });
      if (options.patchStatus) return route.fulfill(json({ message: 'failed' }, options.patchStatus));
      entity.address_city = (body.addressCity as string | null) ?? entity.address_city;
      return route.fulfill(json(entity));
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/document-branding`), (route) =>
      route.fulfill(json(BRANDING)),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/accounting-profile`), (route) =>
      route.fulfill(json(createMockAccountingProfile({ legal_entity_id: entity.id, tenant_id: entity.tenant_id }))),
    );
  }

  const corePage = new AutoCorePage(page, 'Legal Entity');
  await corePage.navigate('/settings/legal-entities/le-a/invoice-data');
  await expect(city(page)).toHaveValue('Wien');
  return { patches, problems };
}

const city = (page: Page) => page.getByLabel(fields.city, { exact: true });
const iban = (page: Page) => page.getByLabel(fields.iban);
const dialogOf = (page: Page) => page.getByRole('alertdialog');
const customersLink = (page: Page) =>
  page
    .getByRole('navigation', { name: DE_SHELL.mainNavigation })
    .getByRole('link', { name: DE_SHELL.modules.customers, exact: true })
    .first();
/** The company row (desktop table) or card (phone list). */
const company = (page: Page, name: string) => page.getByRole('main').getByText(name, { exact: true }).first();

/** Opens the second company and waits for its form, so that browser back has an entry to go to. */
async function openSecond(page: Page) {
  await company(page, ZWEIG).click();
  await expect(page).toHaveURL(/\/le-b\/invoice-data$/);
  await expect(city(page)).toHaveValue('Linz');
}

test.describe('AUT-3390 leaving right after typing with valid input', () => {
  test('WHEN Kunden is clicked at once THEN the city is saved and still there on return', async ({ page }, testInfo) => {
    const { patches, problems } = await setup(page);
    await city(page).fill('Graz');
    await customersLink(page).click();

    await expect(page.getByText(NO_CUSTOMERS).first()).toBeVisible();
    await expect(dialogOf(page)).toHaveCount(0);
    expect(patches.map((patch) => [patch.id, patch.body.addressCity])).toEqual([['le-a', 'Graz']]);

    await page.goBack();
    await expect(city(page)).toHaveValue('Graz');
    await city(page).scrollIntoViewIfNeeded();
      await testInfo.attach('legal-entity-autosave-sidebar-return-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(problems).toEqual([]);
  });

  for (const width of [1280, 375]) {
    test(`WHEN another company is clicked at once THEN the city is saved at the old company only (${width})`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 812 });
      const { patches, problems } = await setup(page);
      await city(page).fill('Graz');
      await openSecond(page);

      await expect(dialogOf(page)).toHaveCount(0);
      await city(page).scrollIntoViewIfNeeded();
      await testInfo.attach(`legal-entity-autosave-switch-other-unchanged-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      await company(page, ALPHA).click();
      await expect(city(page)).toHaveValue('Graz');
      await city(page).scrollIntoViewIfNeeded();
      await testInfo.attach(`legal-entity-autosave-switch-old-saved-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(patches.map((patch) => [patch.id, patch.body.addressCity])).toEqual([['le-a', 'Graz']]);
      expect(problems).toEqual([]);
    });
  }

  test('WHEN browser back is used at once THEN the city is saved and back goes through', async ({ page }, testInfo) => {
    const { patches, problems } = await setup(page);
    await openSecond(page);
    await city(page).fill('Steyr');
    await page.goBack();

    await expect(page).toHaveURL(/\/le-a\/invoice-data$/);
    await expect(city(page)).toHaveValue('Wien');
    await expect(dialogOf(page)).toHaveCount(0);
    expect(patches.map((patch) => [patch.id, patch.body.addressCity])).toEqual([['le-b', 'Steyr']]);
    await company(page, ZWEIG).click();
    await expect(city(page)).toHaveValue('Steyr');
    await city(page).scrollIntoViewIfNeeded();
      await testInfo.attach('legal-entity-autosave-back-saved-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(problems).toEqual([]);
  });

  test('WHEN the page is reloaded at once THEN the city is sent and still there', async ({ page }, testInfo) => {
    const { patches } = await setup(page);
    page.on('dialog', (dialog) => void dialog.accept());
    await city(page).fill('Graz');
    await page.reload();

    await expect(city(page)).toHaveValue('Graz');
    expect(patches.map((patch) => [patch.id, patch.body.addressCity])).toContainEqual(['le-a', 'Graz']);
    await city(page).scrollIntoViewIfNeeded();
      await testInfo.attach('legal-entity-autosave-reload-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('AUT-3390 leaving right after typing with input that cannot be saved', () => {
  async function typeInvalid(page: Page) {
    await iban(page).fill('AT61 1904 3002 3457 3200');
  }

  async function stay(page: Page, path: RegExp) {
    await dialogOf(page).getByRole('button', { name: 'Hier bleiben' }).click();
    await expect(dialogOf(page)).toHaveCount(0);
    await expect(page).toHaveURL(path);
    await expect(iban(page)).toHaveValue('AT61 1904 3002 3457 3200');
  }

  test('WHEN the sidebar is used THEN a dialog asks and Stay keeps the input', async ({ page }, testInfo) => {
    const { problems } = await setup(page);
    await typeInvalid(page);
    await customersLink(page).click();
    await expect(dialogOf(page)).toBeVisible();
    await testInfo.attach('legal-entity-invalid-sidebar-dialog-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    await stay(page, /\/le-a\/invoice-data$/);
    expect(problems).toEqual([]);
  });

  for (const width of [1280, 375]) {
    test(`WHEN another company is clicked THEN a dialog asks and Stay keeps the input (${width})`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 812 });
      const { patches, problems } = await setup(page);
      await typeInvalid(page);
      await company(page, ZWEIG).click();
      await expect(dialogOf(page)).toBeVisible();
      await testInfo.attach(`legal-entity-invalid-switch-dialog-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      await stay(page, /\/le-a\/invoice-data$/);
      expect(patches).toEqual([]);
      expect(problems).toEqual([]);
    });
  }

  test('WHEN browser back is used THEN a dialog asks and Stay keeps the input', async ({ page }, testInfo) => {
    const { problems } = await setup(page);
    await openSecond(page);
    await typeInvalid(page);
    await page.goBack();
    await expect(dialogOf(page)).toBeVisible();
    await testInfo.attach('legal-entity-invalid-back-dialog-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    await stay(page, /\/le-b\/invoice-data$/);

    await page.goBack();
    await dialogOf(page).getByRole('button', { name: 'Verlassen' }).click();
    await expect(page).toHaveURL(/\/le-a\/invoice-data$/);
    expect(problems).toEqual([]);
  });

  test('WHEN back is used after a section switch THEN Stay keeps the page', async ({ page }, testInfo) => {
    const { problems } = await setup(page);
    const sections = page.getByRole('navigation', { name: DE_SETTINGS.legalEntities.detail.navAria });
    await sections.getByRole('link', { name: DE_SETTINGS.legalEntities.detail.sections.branding }).click();
    await sections.getByRole('link', { name: DE_SETTINGS.legalEntities.detail.sections['invoice-data'] }).click();
    await typeInvalid(page);
    await page.goBack();
    await expect(dialogOf(page)).toBeVisible();
    await testInfo.attach('legal-entity-invalid-back-after-section-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    await stay(page, /\/le-a\/invoice-data$/);
    expect(problems).toEqual([]);
  });

  test('WHEN the page is reloaded THEN the browser asks', async ({ page }, testInfo) => {
    await setup(page);
    await typeInvalid(page);
    await expect(page.locator('#seller-iban-error')).toBeVisible();
    await testInfo.attach('legal-entity-invalid-reload-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    const prompt = page.waitForEvent('dialog');
    void page.evaluate(() => window.location.reload());
    const dialog = await prompt;
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();
    await expect(iban(page)).toHaveValue('AT61 1904 3002 3457 3200');
  });

  test('WHEN payment terms are cleared THEN switching the company asks', async ({ page }, testInfo) => {
    await setup(page);
    await page.getByLabel(fields.paymentTermsDays).fill('');
    await company(page, ZWEIG).click();
    await expect(dialogOf(page)).toBeVisible();
    await testInfo.attach('legal-entity-invalid-payment-days-dialog-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN saving fails on leaving THEN a dialog asks instead of dropping the city', async ({ page }, testInfo) => {
    const { patches, problems } = await setup(page, { patchStatus: 500 });
    await city(page).fill('Graz');
    await company(page, ZWEIG).click();
    await expect(dialogOf(page)).toBeVisible();
    await expect(page.getByText(DE_COMMON.documentSave.error).first()).toBeVisible();
    await testInfo.attach('legal-entity-save-failed-dialog-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    await expect(page).toHaveURL(/\/le-a\/invoice-data$/);
    expect(patches.map((patch) => patch.id)).toEqual(['le-a']);
    expect(problems).toEqual([]);
  });
});
