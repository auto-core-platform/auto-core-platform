import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_COMMON, DE_SETTINGS } from './helpers/de-settings';
import { createMockAccountingProfile, createMockLegalEntity } from './utils/mock-factories';

const DE_ERRORS = {
  nameTaken: 'Ein Rechtsträger mit diesem Namen existiert bereits.',
};

const BRANDING_PROFILE = {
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

const DEACTIVATE_LABEL = DE_SETTINGS.legalEntities.table.deactivate;

function site(id: string, name: string, legalEntityId: string, isActive = true) {
  return { id, tenant_id: 'tenant-1', legal_entity_id: legalEntityId, code: id, name, is_active: isActive };
}

async function mockLegalEntities(
  page: Page,
  options: {
    sites: ReturnType<typeof site>[];
    onCreate?: () => { status: number; body: unknown };
    onPatch?: () => { status: number; body: unknown };
  },
) {
  const first = createMockLegalEntity({ id: 'le-1', name: 'Autohaus Zweig Graz GmbH' });
  const second = createMockLegalEntity({ id: 'le-2', name: 'Default Workshop' });
  const entities = [first, second];
  const calls = { create: 0, patch: 0 };

  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), async (route) => {
    const method = route.request().method();
    if (method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(entities) });
      return;
    }
    if (method === 'POST' && options.onCreate) {
      calls.create += 1;
      const { status, body } = options.onCreate();
      await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      return;
    }
    await route.continue();
  });

  for (const entity of entities) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}`), async (route) => {
      if (route.request().method() === 'PATCH' && options.onPatch) {
        calls.patch += 1;
        const { status, body } = options.onPatch();
        await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        return;
      }
      await route.continue();
    });
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/accounting-profile`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            createMockAccountingProfile({ legal_entity_id: entity.id, tenant_id: entity.tenant_id }),
          ),
        });
      },
    );
  }

  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  for (const entity of entities) {
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/document-branding`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(BRANDING_PROFILE),
        });
      },
    );
  }

  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(options.sites) });
  });

  return { entities, calls };
}

test.describe('Legal entity conflicts (AUT-1649)', () => {
  let problems: string[] = [];

  test.beforeEach(({ page }) => {
    problems = [];
    page.on('console', (message) => {
      // The mocked 409 responses of these scenarios are logged by the browser on purpose.
      if (message.type() === 'error' && !message.text().includes('409')) {
        problems.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    page.on('response', (response) => {
      if (response.status() >= 400 && response.status() !== 409) {
        problems.push(`http ${response.status()}: ${response.url()}`);
      }
    });
  });

  test.afterEach(() => {
    expect(problems).toEqual([]);
  });

  test('WHEN the name is already taken THEN the name field shows the message, keeps the input and opens the existing entity', async ({
    page,
  }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Legal Entity');
    await mockLegalEntities(page, {
      sites: [],
      onCreate: () => ({
        status: 409,
        body: {
          message: 'A legal entity with that name already exists in this tenant.',
          code: 'LEGAL_ENTITY_NAME_TAKEN',
        },
      }),
    });
    await corePage.navigate('/settings/legal-entities');

    const nameInput = page.getByLabel(DE_SETTINGS.legalEntities.create.nameLabel, { exact: true });
    await nameInput.fill('Default Workshop');
    await page.getByRole('button', { name: DE_SETTINGS.legalEntities.create.submit }).click();

    const alert = page.locator('#legal-entity-name-error');
    await expect(alert).toContainText(DE_ERRORS.nameTaken);
    await expect(nameInput).toHaveValue('Default Workshop');
    await expect(nameInput).toHaveAttribute('aria-invalid', 'true');
    await testInfo.attach('legal-entity-name-taken-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(alert).toBeVisible();
    await testInfo.attach('legal-entity-name-taken-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await alert.getByRole('button', { name: DE_SETTINGS.legalEntities.create.openExisting }).click();
    await expect(page.getByRole('button', { name: 'Default Workshop', pressed: true })).toBeVisible();

    await nameInput.fill('Neue GmbH');
    await expect(alert).toHaveCount(0);
  });

  test('WHEN deactivating an entity with active sites THEN the dialog names the sites and links to Standorte', async ({
    page,
  }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Legal Entity');
    const { calls } = await mockLegalEntities(page, {
      sites: [
        site('s1', 'Wien', 'le-2'),
        site('s2', 'Graz', 'le-2'),
        site('s3', 'Linz', 'le-1'),
      ],
      onPatch: () => ({ status: 200, body: {} }),
    });
    await corePage.navigate('/settings/legal-entities');

    await page.getByRole('row', { name: /Default Workshop/ }).getByRole('button', { name: DEACTIVATE_LABEL }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('Noch 2 aktive Standorte: Wien, Graz.');
    await expect(dialog).not.toContainText('Linz');
    await expect(dialog.getByRole('link', { name: DE_SETTINGS.legalEntities.deactivateDialog.openSites })).toHaveAttribute(
      'href',
      '/settings/sites',
    );
    await expect(dialog.getByRole('button', { name: DEACTIVATE_LABEL })).toHaveCount(0);
    expect(calls.patch).toBe(0);
    await testInfo.attach('legal-entity-deactivate-blocked-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(dialog).toBeVisible();
    await testInfo.attach('legal-entity-deactivate-blocked-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN deactivating an entity without active sites THEN a confirmation precedes the request', async ({
    page,
  }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Legal Entity');
    const { calls } = await mockLegalEntities(page, {
      sites: [site('s2', 'Graz', 'le-2', false)],
      onPatch: () => ({ status: 200, body: createMockLegalEntity({ id: 'le-2', name: 'Default Workshop', is_active: false }) }),
    });
    await corePage.navigate('/settings/legal-entities');

    await page.getByRole('row', { name: /Default Workshop/ }).getByRole('button', { name: DEACTIVATE_LABEL }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('Default Workshop deaktivieren?');
    expect(calls.patch).toBe(0);
    await testInfo.attach('legal-entity-deactivate-confirm-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await dialog.getByRole('button', { name: DE_COMMON.actions.cancel }).click();
    await expect(dialog).toHaveCount(0);
    expect(calls.patch).toBe(0);

    await page.getByRole('row', { name: /Default Workshop/ }).getByRole('button', { name: DEACTIVATE_LABEL }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: DEACTIVATE_LABEL }).click();
    await expect(page.getByText(DE_SETTINGS.legalEntities.toast.deactivated)).toBeVisible();
    expect(calls.patch).toBe(1);
  });

  test('WHEN the server still rejects the deactivation THEN the catalog text is shown', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Legal Entity');
    await mockLegalEntities(page, {
      sites: [],
      onPatch: () => ({
        status: 409,
        body: {
          message: 'Cannot deactivate a legal entity that still has an active site.',
          code: 'LEGAL_ENTITY_HAS_ACTIVE_SITES',
        },
      }),
    });
    await corePage.navigate('/settings/legal-entities');

    await page.getByRole('row', { name: /Default Workshop/ }).getByRole('button', { name: DEACTIVATE_LABEL }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: DEACTIVATE_LABEL }).click();

    const toast = page
      .locator('[data-sonner-toast]')
      .filter({ hasText: 'Der Rechtsträger hat noch aktive Standorte.' });
    await expect(toast).toHaveAttribute('data-visible', 'true');
    await expect(toast).toHaveCSS('opacity', '1');
    await testInfo.attach('legal-entity-deactivate-server-conflict-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
