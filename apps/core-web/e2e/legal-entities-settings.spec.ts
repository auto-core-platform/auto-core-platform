import { test, expect } from '@playwright/test';
import { framedPdf } from './utils/preview-frame';
import { previewPdf } from './utils/preview-pdf';
import deErrors from '../../../locales/de/errors.json' with { type: 'json' };
import deNav from '../../../locales/de/nav.json' with { type: 'json' };
import enSettings from '../../../locales/en/settings.json' with { type: 'json' };
import { AutoCorePage } from './pom/AutoCorePage';
import { mockCommonSettingsApi } from './utils/settings-api-mocks';
import { trackErrors } from './utils/track-errors';
import { DE_COMMON, DE_SETTINGS } from './helpers/de-settings';
import { DE_SHELL } from './helpers/de-shell';
import {
  createMockAccountingProfile,
  createMockListResponse,
  createMockLegalEntity,
} from './utils/mock-factories';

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

test.describe('Legal entities seller settings', () => {
  test('shows seller identity form, readiness, and autosaves updates', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Legal Entity');
    const mockEntity = createMockLegalEntity();

    let currentEntity = mockEntity;
    let currentProfile = createMockAccountingProfile({
      legal_entity_id: mockEntity.id,
      tenant_id: mockEntity.tenant_id,
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([currentEntity]),
        });
        return;
      }

      await route.continue();
    });

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/legal-entities/${mockEntity.id}`),
      async (route) => {
        if (route.request().method() === 'PATCH') {
          const payload = route.request().postDataJSON() as Record<string, unknown>;
          currentEntity = {
            ...currentEntity,
            address_street:
              typeof payload.addressStreet === 'string'
                ? payload.addressStreet
                : currentEntity.address_street,
            vat_id:
              typeof payload.vatId === 'string' ? payload.vatId : currentEntity.vat_id,
            payment_terms_days:
              typeof payload.paymentTermsDays === 'number'
                ? payload.paymentTermsDays
                : currentEntity.payment_terms_days,
            seller_readiness: {
              is_ready: true,
              missing_fields: [],
            },
          };

          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(currentEntity),
          });
          return;
        }

        await route.continue();
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(
        `/api/legal-entities/${mockEntity.id}/accounting-profile`,
      ),
      async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(currentProfile),
          });
          return;
        }

        if (route.request().method() === 'PATCH') {
          const payload = route.request().postDataJSON() as Record<string, unknown>;
          currentProfile = {
            ...currentProfile,
            advisor_number:
              typeof payload.advisorNumber === 'string'
                ? payload.advisorNumber
                : currentProfile.advisor_number,
            version: currentProfile.version + 1,
            mapping_readiness: {
              ...currentProfile.mapping_readiness,
              missing_fields: currentProfile.mapping_readiness.missing_fields.filter(
                (field) => field !== 'advisor_number',
              ),
            },
          };

          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(currentProfile),
          });
          return;
        }

        await route.continue();
      },
    );

    await corePage.navigate('/settings/legal-entities');

    await expect(page.getByRole('heading', { level: 1, name: DE_SETTINGS.tabs.legalEntities })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Example GmbH' })).toBeVisible();
    await expect(page.getByRole('link', { name: DE_SETTINGS.legalEntities.table.invoiceDataMissing })).toBeVisible();

    await page.getByLabel(DE_SETTINGS.legalEntities.seller.fields.vatIdAt).fill('ATU12345678');
    await page.getByLabel(DE_SETTINGS.legalEntities.seller.fields.paymentTermsDays).fill('14');

    await expect(page.getByText(DE_COMMON.documentSave.saved)).toBeVisible({ timeout: 5000 });
    // AUT-2617: the OK state is a check mark only, the sentence is not shown.
    await expect(page.getByRole('img', { name: DE_SETTINGS.legalEntities.seller.ready })).toBeVisible();
    await expect(page.getByText(DE_SETTINGS.legalEntities.seller.ready)).toHaveCount(0);
    const autosaveIndicator = page.getByText(DE_COMMON.documentSave.saved);
    await autosaveIndicator.scrollIntoViewIfNeeded();
    await expect(autosaveIndicator).toBeInViewport();
    await testInfo.attach('legal-entity-invoice-data-autosaved-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await expect(page.getByRole('heading', { name: DE_SETTINGS.legalEntities.profile.title })).toHaveCount(0);
    await page.getByRole('link', { name: DE_SETTINGS.legalEntities.detail.sections.accounting, exact: true }).click();
    await expect(page.getByRole('heading', { name: DE_SETTINGS.legalEntities.profile.title })).toBeVisible();
    await expect(page.getByText(/^Unvollständig: \d+ Angaben? fehl(?:t|en)$/)).toBeVisible();
    await expect(page.getByLabel(DE_SETTINGS.legalEntities.profile.fields.advisorNumber)).toHaveCount(0);

    await page.screenshot({
      path: '/opt/cursor/artifacts/legal-entities-seller-settings.png',
      fullPage: true,
    });
  });

  test('WHEN another admin changed the IBAN THEN a phone edit sends only the phone and keeps both (AUT-3391)', async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page);
    const corePage = new AutoCorePage(page, 'Legal Entity');
    await mockCommonSettingsApi(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), async (route) => {
      await route.fulfill({ json: [] });
    });
    const mockEntity = createMockLegalEntity({ iban: 'AT483200000012345864' });
    let stored = mockEntity;
    const patches: Record<string, unknown>[] = [];
    let releaseFirstSave: () => void = () => undefined;
    const firstSaveHeld = new Promise<void>((resolve) => {
      releaseFirstSave = resolve;
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), async (route) => {
      await route.fulfill({ json: [stored] });
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${mockEntity.id}`), async (route) => {
      const payload = route.request().postDataJSON() as { phone?: string; iban?: string; email?: string };
      patches.push(payload);
      if (patches.length === 1) await firstSaveHeld;
      stored = { ...stored, ...payload };
      await route.fulfill({ json: stored });
    });
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/legal-entities/${mockEntity.id}/accounting-profile`),
      async (route) => {
        await route.fulfill({
          json: createMockAccountingProfile({ legal_entity_id: mockEntity.id, tenant_id: mockEntity.tenant_id }),
        });
      },
    );
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/legal-entities/${mockEntity.id}/document-branding`),
      async (route) => {
        await route.fulfill({ json: BRANDING });
      },
    );

    await corePage.navigate('/settings/legal-entities');
    const iban = page.getByLabel(DE_SETTINGS.legalEntities.seller.fields.iban, { exact: true });
    const phone = page.getByLabel(DE_SETTINGS.legalEntities.seller.fields.phone, { exact: true });
    await expect(iban).toHaveValue('AT483200000012345864');

    // The other admin stores a new IBAN while this page is open.
    stored = { ...stored, iban: 'DE89370400440532013000' };
    await phone.fill('+43 316 123456');
    await expect.poll(() => patches.length).toBe(1);
    // Typing goes on while the first save is still running.
    const email = page.getByLabel(DE_SETTINGS.legalEntities.seller.fields.email, { exact: true });
    await email.fill('office@example.com');
    releaseFirstSave();

    await expect(iban).toHaveValue('DE89370400440532013000', { timeout: 5000 });
    await expect.poll(() => patches.length).toBe(2);
    await expect(page.getByText(DE_COMMON.documentSave.saved)).toBeVisible();
    await expect(phone).toHaveValue('+43 316 123456');
    await expect(email).toHaveValue('office@example.com');
    expect(patches).toEqual([{ phone: '+43 316 123456' }, { email: 'office@example.com' }]);
    expect(stored).toMatchObject({ iban: 'DE89370400440532013000', phone: '+43 316 123456' });
    await iban.scrollIntoViewIfNeeded();
    await testInfo.attach('legal-entity-partial-save-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await iban.scrollIntoViewIfNeeded();
    await testInfo.attach('legal-entity-partial-save-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(errors).toEqual([]);
  });

  test('WHEN the settings UI renders THEN REQUIRED_ACP_RKSV shows as unavailable in DE and EN', async ({
    page,
  }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Legal Entity');
    const mockEntity = createMockLegalEntity();
    const mockProfile = createMockAccountingProfile({
      legal_entity_id: mockEntity.id,
      tenant_id: mockEntity.tenant_id,
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([mockEntity]),
        });
        return;
      }
      await route.continue();
    });

    await page.route(
      AutoCorePage.apiRouteMatcher(
        `/api/legal-entities/${mockEntity.id}/accounting-profile`,
      ),
      async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(mockProfile),
          });
          return;
        }
        await route.continue();
      },
    );

    await corePage.navigate('/settings/legal-entities');

    const deTrigger = page.getByLabel(DE_SETTINGS.legalEntities.seller.fields.rksvMode);
    await expect(deTrigger).toBeVisible();
    await deTrigger.scrollIntoViewIfNeeded();
    await deTrigger.click();

    const deOption = page.getByRole('option', {
      name: DE_SETTINGS.legalEntities.seller.rksv.acpRksv,
    });
    await expect(deOption).toBeVisible();
    await expect(deOption).toHaveAttribute('aria-disabled', 'true');
    await expect(deOption).toContainText(/nicht verfügbar/i);
    await testInfo.attach('rksv-mode-unavailable-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 375, height: 812 });
    await deTrigger.scrollIntoViewIfNeeded();
    await deTrigger.click();
    await expect(deOption).toBeVisible();
    await testInfo.attach('rksv-mode-unavailable-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('button', { name: DE_SHELL.user.accountEmail }).click();
    await page.getByTestId('language-option-en').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    const enTrigger = page.getByLabel(enSettings.legalEntities.seller.fields.rksvMode);
    await expect(enTrigger).toBeVisible();
    await enTrigger.scrollIntoViewIfNeeded();
    await enTrigger.click();

    const enOption = page.getByRole('option', {
      name: enSettings.legalEntities.seller.rksv.acpRksv,
    });
    await expect(enOption).toBeVisible();
    await expect(enOption).toHaveAttribute('aria-disabled', 'true');
    await expect(enOption).toContainText(/unavailable/i);
    await testInfo.attach('rksv-mode-unavailable-en-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 375, height: 812 });
    await enTrigger.scrollIntoViewIfNeeded();
    await enTrigger.click();
    await expect(enOption).toBeVisible();
    await testInfo.attach('rksv-mode-unavailable-en-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN clearing payment terms THEN UI shows field error and blocks PATCH', async ({
    page,
  }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Legal Entity');
    const mockEntity = createMockLegalEntity();
    const mockProfile = createMockAccountingProfile({
      legal_entity_id: mockEntity.id,
      tenant_id: mockEntity.tenant_id,
    });
    let patchCount = 0;

    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([mockEntity]),
        });
        return;
      }
      await route.continue();
    });

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/legal-entities/${mockEntity.id}`),
      async (route) => {
        if (route.request().method() === 'PATCH') {
          patchCount += 1;
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({ message: 'paymentTermsDays must be an integer between 0 and 365' }),
          });
          return;
        }
        await route.continue();
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(
        `/api/legal-entities/${mockEntity.id}/accounting-profile`,
      ),
      async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(mockProfile),
          });
          return;
        }
        await route.continue();
      },
    );

    await corePage.navigate('/settings/legal-entities');

    const paymentTermsInput = page.getByLabel(
      DE_SETTINGS.legalEntities.seller.fields.paymentTermsDays,
    );
    await expect(paymentTermsInput).toBeVisible();
    await paymentTermsInput.scrollIntoViewIfNeeded();
    await paymentTermsInput.fill('');

    const fieldError = page.locator('#seller-payment-days-error');
    await expect(fieldError).toBeVisible();
    await expect(fieldError).toHaveText(
      DE_SETTINGS.legalEntities.seller.errors.paymentTermsDaysRequired,
    );
    await expect(paymentTermsInput).toHaveAttribute('aria-invalid', 'true');
    // Wait past the 750 ms autosave debounce so a missing guard would have fired the PATCH.
    await page.waitForTimeout(1200);
    expect(patchCount).toBe(0);

    await testInfo.attach('payment-terms-days-required-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await paymentTermsInput.scrollIntoViewIfNeeded();
    await expect(fieldError).toBeVisible();
    await testInfo.attach('payment-terms-days-required-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test.describe('field-level validation', () => {
    type Patch = Record<string, unknown>;

    async function openForm(
      page: import('@playwright/test').Page,
      onPatch: (payload: Patch, count: number) => { status: number; body: unknown },
    ) {
      const corePage = new AutoCorePage(page, 'Legal Entity');
      const mockEntity = createMockLegalEntity({ address_street: null, address_zip: null, address_city: null });
      const mockProfile = createMockAccountingProfile({
        legal_entity_id: mockEntity.id,
        tenant_id: mockEntity.tenant_id,
      });
      const patches: Patch[] = [];

      await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([mockEntity]),
          });
          return;
        }
        await route.continue();
      });
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/legal-entities/${mockEntity.id}`),
        async (route) => {
          if (route.request().method() !== 'PATCH') {
            await route.continue();
            return;
          }
          const payload = route.request().postDataJSON() as Patch;
          patches.push(payload);
          const { status, body } = onPatch(payload, patches.length);
          await route.fulfill({
            status,
            contentType: 'application/json',
            body: JSON.stringify(
              status === 200 ? { ...mockEntity, ...{ address_street: payload.addressStreet } } : body,
            ),
          });
        },
      );
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/legal-entities/${mockEntity.id}/accounting-profile`),
        async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(mockProfile),
          });
        },
      );
      await corePage.navigate('/settings/legal-entities');
      await expect(page.getByLabel(DE_SETTINGS.legalEntities.seller.fields.street)).toBeVisible();
      return patches;
    }

    const f = DE_SETTINGS.legalEntities.seller.fields;
    const codes = deErrors.codes;

    test('WHEN IBAN has a wrong check digit and UID is too short THEN both fields show a hint and the valid fields still save', async ({
      page,
    }, testInfo) => {
      // Unrelated shell calls (sites, saved views, document branding) have no backend in the smoke run and answer 502
      // regardless of this flow, so their browser-generated "Failed to load resource" messages are ignored. Every other
      // console error, including those logged by the app's own scripts, fails the test.
      const pathOf = (url: string) => new URL(url, 'http://localhost').pathname;
      const isFlowUrl = (url: string) => /^\/api\/legal-entities(\/[^/]+)?$/.test(pathOf(url));
      const isForeignApiUrl = (url: string) => pathOf(url).startsWith('/api/') && !isFlowUrl(url);
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      const failedResponses: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error' && !isForeignApiUrl(message.location().url)) {
          consoleErrors.push(message.text());
        }
      });
      page.on('pageerror', (error) => pageErrors.push(error.message));
      page.on('response', (response) => {
        if (isFlowUrl(response.url()) && response.status() >= 400) {
          failedResponses.push(`${response.status()} ${response.url()}`);
        }
      });
      const patches = await openForm(page, () => ({ status: 200, body: {} }));

      await page.getByLabel(f.street, { exact: true }).fill('Annenstraße 12');
      await page.getByLabel(f.zip, { exact: true }).fill('8020');
      await page.getByLabel(f.city, { exact: true }).fill('Graz');
      await page.getByLabel(f.iban).fill('AT61 1904 3002 3457 3200');
      await page.getByLabel(f.vatIdAt).fill('ATU1234');

      await expect(page.locator('#seller-iban-error')).toHaveText(codes.LEGAL_ENTITY_IBAN_INVALID);
      await expect(page.locator('#seller-vatId-error')).toHaveText(codes.LEGAL_ENTITY_VAT_ID_INVALID);
      await expect(page.locator('#seller-vatId-error')).toContainText('ATU12345678');
      await expect(page.getByLabel(f.iban)).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByLabel(f.vatIdAt)).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByText(DE_COMMON.documentSave.saved)).toBeVisible({ timeout: 5000 });

      expect(patches.length).toBeGreaterThan(0);
      const last = patches[patches.length - 1];
      expect(last).toMatchObject({ addressStreet: 'Annenstraße 12', addressZip: '8020', addressCity: 'Graz' });
      expect(last.iban ?? null).toBeNull();
      expect(last.vatId ?? null).toBeNull();
      // AC 5: the whole flow produced no console errors, page errors or failed legal-entity requests.
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(failedResponses).toEqual([]);

      await testInfo.attach('legal-entity-invalid-iban-uid-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await page.setViewportSize({ width: 375, height: 812 });
      await page.getByLabel(f.iban).scrollIntoViewIfNeeded();
      await expect(page.locator('#seller-iban-error')).toBeVisible();
      await testInfo.attach('legal-entity-invalid-iban-uid-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the value is corrected THEN the hint disappears and the field is saved', async ({ page }, testInfo) => {
      const patches = await openForm(page, () => ({ status: 200, body: {} }));

      await page.getByLabel(f.iban).fill('AT61 1904 3002 3457 3200');
      await expect(page.locator('#seller-iban-error')).toBeVisible();
      await page.getByLabel(f.iban).fill('AT61 1904 3002 3457 3201');
      await expect(page.locator('#seller-iban-error')).toHaveCount(0);
      await expect(page.getByLabel(f.iban)).toHaveAttribute('aria-invalid', 'false');
      await expect(page.getByText(DE_COMMON.documentSave.saved)).toBeVisible({ timeout: 5000 });
      expect(patches[patches.length - 1].iban).toBe('AT61 1904 3002 3457 3201');
      await testInfo.attach('legal-entity-iban-corrected-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the server rejects a field with a field issue THEN the hint shows at the field and the other fields are retried', async ({
      page,
    }, testInfo) => {
      const patches = await openForm(page, (payload, count) =>
        count === 1
          ? {
              status: 400,
              body: {
                code: 'LEGAL_ENTITY_VALIDATION_FAILED',
                message: 'The legal entity has invalid fields.',
                field_issues: [{ field: 'bic', code: 'LEGAL_ENTITY_BIC_INVALID' }],
              },
            }
          : { status: 200, body: payload },
      );

      await page.getByLabel(f.street, { exact: true }).fill('Annenstraße 12');
      await page.getByLabel(f.bic).fill('BKAUATWW');

      await expect(page.locator('#seller-bic-error')).toHaveText(codes.LEGAL_ENTITY_BIC_INVALID);
      await expect(page.getByLabel(f.bic)).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByText(DE_COMMON.documentSave.saved)).toBeVisible({ timeout: 5000 });
      expect(patches).toHaveLength(2);
      expect(patches[1]).toMatchObject({ addressStreet: 'Annenstraße 12' });
      expect(patches[1].bic ?? null).toBeNull();
      await testInfo.attach('legal-entity-server-field-issue-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN a field is invalid THEN leaving the page asks for confirmation', async ({ page }, testInfo) => {
      await openForm(page, () => ({ status: 200, body: {} }));

      await page.getByLabel(f.iban).click();
      await page.keyboard.type('AT61 1904 3002 3457 3200');
      await expect(page.locator('#seller-iban-error')).toBeVisible();
      await testInfo.attach('legal-entity-leave-guard-invalid-iban-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      const dialogPromise = page.waitForEvent('dialog');
      await page.close({ runBeforeUnload: true });
      const dialog = await dialogPromise;
      expect(dialog.type()).toBe('beforeunload');
      await dialog.dismiss();
    });

    const sidebarCustomers = (page: import('@playwright/test').Page) =>
      page
        .getByRole('navigation', { name: DE_SHELL.mainNavigation })
        .getByRole('link', { name: DE_SHELL.modules.customers, exact: true })
        .first();

    /** Console/page errors and failed flow calls; shell calls without a backend in the smoke run (502) are ignored. */
    function trackLeaveFlowErrors(page: import('@playwright/test').Page) {
      const problems: string[] = [];
      const isShellApi = (url: string) => {
        const path = new URL(url, 'http://localhost').pathname;
        return path.startsWith('/api/') && !/^\/api\/(legal-entities|customers)(\/|$)/.test(path);
      };
      page.on('console', (message) => {
        if (message.type() === 'error' && !isShellApi(message.location().url)) problems.push(message.text());
      });
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('response', (response) => {
        if (response.status() >= 400 && !isShellApi(response.url()) && response.url().includes('/api/'))
          problems.push(`${response.status()} ${response.url()}`);
      });
      return problems;
    }

    async function mockBranding(page: import('@playwright/test').Page) {
      await page.route(AutoCorePage.apiRouteMatcher(/\/api\/legal-entities\/[^/]+\/document-branding(\?.*)?$/), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BRANDING) }),
      );
    }

    async function mockEmptyCustomers(page: import('@playwright/test').Page) {
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
      );
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers/capped-count'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: 0, isCapped: false }) }),
      );
    }

    const customersLoaded = (page: import('@playwright/test').Page) =>
      page.getByText('Noch keine Kunden angelegt.').first();

    test('AUT-2276 WHEN a field is rejected and the sidebar is used THEN a dialog asks and Stay keeps the input', async ({
      page,
    }, testInfo) => {
      const problems = trackLeaveFlowErrors(page);
      await mockBranding(page);
      await openForm(page, () => ({ status: 200, body: {} }));
      await page.getByLabel(f.iban).fill('AT61 1904 3002 3457 3200');
      await expect(page.locator('#seller-iban-error')).toBeVisible();

      await sidebarCustomers(page).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toBeVisible();
      await testInfo.attach('legal-entity-sidebar-leave-dialog-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await dialog.getByRole('button', { name: 'Hier bleiben' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page).toHaveURL(/\/settings\/legal-entities/);
      await expect(page.getByLabel(f.iban)).toHaveValue('AT61 1904 3002 3457 3200');
      await page.getByLabel(f.iban).scrollIntoViewIfNeeded();
      await testInfo.attach('legal-entity-sidebar-leave-stay-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });

    test('AUT-2276 WHEN a field is rejected and Strg+K opens Kunden THEN the dialog asks and Stay keeps the input', async ({
      page,
    }, testInfo) => {
      const problems = trackLeaveFlowErrors(page);
      await mockBranding(page);
      await openForm(page, () => ({ status: 200, body: {} }));
      await page.getByLabel(f.iban).fill('AT61 1904 3002 3457 3200');
      await expect(page.locator('#seller-iban-error')).toBeVisible();

      await page.keyboard.press('ControlOrMeta+k');
      const input = page.getByPlaceholder(deNav.globalSearch.placeholder);
      await expect(input).toBeVisible();
      await input.fill(DE_SHELL.modules.customers);
      await page.getByRole('option', { name: new RegExp(`^${DE_SHELL.modules.customers}`) }).first().click();

      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toBeVisible();
      await expect(page).toHaveURL(/\/settings\/legal-entities/);
      await testInfo.attach('legal-entity-palette-leave-dialog-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await dialog.getByRole('button', { name: 'Hier bleiben' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page).toHaveURL(/\/settings\/legal-entities/);
      await expect(page.getByLabel(f.iban)).toHaveValue('AT61 1904 3002 3457 3200');
      expect(problems).toEqual([]);
    });

    test('AUT-2276 WHEN the dialog is confirmed THEN the sidebar navigation goes through', async ({ page }, testInfo) => {
      const problems = trackLeaveFlowErrors(page);
      await mockBranding(page);
      await mockEmptyCustomers(page);
      await openForm(page, () => ({ status: 200, body: {} }));
      await page.getByLabel(f.iban).fill('AT61 1904 3002 3457 3200');
      await sidebarCustomers(page).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Verlassen' }).click();
      await expect(page).toHaveURL(/\/customers/);
      await expect(customersLoaded(page)).toBeVisible();
      await testInfo.attach('legal-entity-sidebar-leave-confirmed-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });

    test('AUT-2276 WHEN nothing is open THEN the sidebar navigates without a dialog', async ({ page }, testInfo) => {
      const problems = trackLeaveFlowErrors(page);
      await mockBranding(page);
      await mockEmptyCustomers(page);
      await openForm(page, () => ({ status: 200, body: {} }));
      await expect(page.getByLabel(f.iban)).toBeVisible();
      await sidebarCustomers(page).click();
      await expect(page).toHaveURL(/\/customers/);
      await expect(customersLoaded(page)).toBeVisible();
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await testInfo.attach('legal-entity-sidebar-leave-clean-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });

    const requiredCases = [
      {
        title: 'payment term 1414',
        slug: 'payment-term-out-of-range',
        label: f.paymentTermsDays,
        value: '1414',
        errorId: '#seller-payment-days-error',
        message: DE_SETTINGS.legalEntities.seller.errors.paymentTermsDaysRange,
        unsent: 'paymentTermsDays',
      },
      {
        title: 'payment term empty',
        slug: 'payment-term-empty',
        label: f.paymentTermsDays,
        value: '',
        errorId: '#seller-payment-days-error',
        message: DE_SETTINGS.legalEntities.seller.errors.paymentTermsDaysRequired,
        unsent: 'paymentTermsDays',
      },
      {
        title: 'company name empty',
        slug: 'name-empty',
        label: f.legalName,
        value: '',
        errorId: '#seller-name-error',
        message: DE_SETTINGS.legalEntities.seller.errors.nameRequired,
        unsent: 'name',
      },
    ];

    for (const scenario of requiredCases) {
      test(`AUT-3389 WHEN ${scenario.title} THEN the other fields save, the top hint shows and leaving asks`, async ({
        page,
      }, testInfo) => {
        const problems = trackLeaveFlowErrors(page);
        await mockBranding(page);
        const patches = await openForm(page, () => ({ status: 200, body: {} }));

        await page.getByLabel(scenario.label).fill(scenario.value);
        await page.getByLabel(f.city, { exact: true }).fill('Linz');

        await expect.poll(() => patches.at(-1)?.addressCity).toBe('Linz');
        // AUT-3391: a PATCH names only changed fields; the invalid one is never among them.
        expect(patches.filter((patch) => scenario.unsent in patch)).toEqual([]);
        await expect(page.locator(scenario.errorId)).toHaveText(scenario.message);
        await expect(page.getByLabel(scenario.label)).toHaveAttribute('aria-invalid', 'true');
        await expect(page.getByLabel(scenario.label)).toHaveValue(scenario.value);
        const hint = page.getByText(DE_SETTINGS.legalEntities.seller.invalidFieldsNotSaved);
        await expect(hint).toBeVisible();
        await hint.scrollIntoViewIfNeeded();
        await testInfo.attach(`legal-entity-${scenario.slug}-hint-de-1280`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });

        await sidebarCustomers(page).click();
        const dialog = page.getByRole('alertdialog');
        await expect(dialog).toBeVisible();
        await testInfo.attach(`legal-entity-${scenario.slug}-leave-dialog-de-1280`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
        await dialog.getByRole('button', { name: 'Hier bleiben' }).click();
        await expect(dialog).toHaveCount(0);

        await page.setViewportSize({ width: 375, height: 812 });
        // Centre it: scrollIntoViewIfNeeded can leave the message behind the phone's bottom bar.
        await page.locator(scenario.errorId).evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await expect(page.locator(scenario.errorId)).toBeInViewport();
        await testInfo.attach(`legal-entity-${scenario.slug}-field-de-375`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
        expect(problems).toEqual([]);
      });
    }
  });

  test.describe('AUT-1655 sections in the URL', () => {
    const first = createMockLegalEntity({ id: 'le-a', name: 'Autohaus Alpha GmbH' });
    const second = createMockLegalEntity({ id: 'le-b', name: 'Autohaus Zweig GmbH' });


    async function mockEntities(page: import('@playwright/test').Page, profileStatus = 200) {
      await mockCommonSettingsApi(page);
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      );
      await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      );
      await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([first, second]) });
      });
      for (const entity of [first, second]) {
        await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/document-branding`), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BRANDING) }),
        );
        await page.route(
          AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/accounting-profile`),
          async (route) => {
            await route.fulfill({
              status: profileStatus,
              contentType: 'application/json',
              body: JSON.stringify(
                profileStatus === 200
                  ? createMockAccountingProfile({ legal_entity_id: entity.id, tenant_id: entity.tenant_id })
                  : { message: 'boom' },
              ),
            });
          },
        );
      }
    }

    test('WHEN the repair order section is opened on a phone THEN requirement and terms are shown', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await mockEntities(page);
      await page.route(/\/api\/workshop\/repair-order-terms/, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ current: null }) }),
      );
      await new AutoCorePage(page, 'Legal Entity').navigate('/settings/legal-entities/le-a/repair-order');

      const section = page.getByRole('region', { name: DE_SETTINGS.legalEntities.repairOrder.title });
      await expect(section.getByLabel(DE_SETTINGS.legalEntities.repairOrder.bodyDe)).toBeVisible();
      await section.scrollIntoViewIfNeeded();
      await testInfo.attach('legal-entity-repair-order-settings-de-375', {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      });
    });

    test('WHEN the page opens without an id THEN the first entity and Rechnungsdaten are in the URL and survive a reload', async ({
      page,
    }, testInfo) => {
      const problems = trackErrors(page);
      await mockEntities(page);
      const corePage = new AutoCorePage(page, 'Legal Entity');
      await corePage.navigate('/settings/legal-entities');
      await expect(page).toHaveURL(/\/settings\/legal-entities\/le-a\/invoice-data$/);

      await page.getByRole('cell', { name: second.name }).click();
      await page.getByRole('link', { name: DE_SETTINGS.legalEntities.detail.sections['shop-supplies'] }).click();
      await expect(page).toHaveURL(/\/settings\/legal-entities\/le-b\/shop-supplies$/);
      await expect(page.getByLabel(DE_SETTINGS.legalEntities.shopSupplies.percent)).toBeVisible();
      await expect(page.getByLabel(DE_SETTINGS.legalEntities.seller.fields.vatIdAt)).toBeHidden();

      await page.reload();
      await expect(page).toHaveURL(/\/settings\/legal-entities\/le-b\/shop-supplies$/);
      await expect(page.getByLabel(DE_SETTINGS.legalEntities.shopSupplies.percent)).toBeVisible();
      await expect(page.getByRole('row', { name: new RegExp(second.name) })).toHaveAttribute('data-state', 'selected');
      const supplyStatus = page.getByRole('status').filter({ hasText: DE_SETTINGS.legalEntities.shopSupplies.state.saved });
      await expect(supplyStatus).toBeVisible();
      await supplyStatus.scrollIntoViewIfNeeded();
      await expect(supplyStatus).toBeInViewport();
      await testInfo.attach('legal-entity-shop-supplies-reload-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.getByLabel(DE_SETTINGS.legalEntities.shopSupplies.percent).fill('3');
      const unsavedStatus = page.getByRole('status').filter({ hasText: DE_SETTINGS.legalEntities.shopSupplies.state.unsaved });
      await expect(unsavedStatus).toBeVisible();
      await unsavedStatus.scrollIntoViewIfNeeded();
      await expect(unsavedStatus).toBeInViewport();
      await testInfo.attach('legal-entity-shop-supplies-unsaved-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });

    test('AUT-1657 WHEN a logo is stored THEN the branding section shows the image and filename and no asset id', async ({
      page,
    }, testInfo) => {
      const problems = trackErrors(page);
      const logoId = '86e42481-870e-4e47-b321-5ac6d9537fc2';
      await mockEntities(page);
      await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities/le-a/document-branding'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...BRANDING, activeTheme: { ...BRANDING.activeTheme, logoAssetId: logoId } }),
        }),
      );
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/legal-entities/le-a/document-branding/assets/${logoId}`),
        (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: logoId,
              purpose: 'LOGO',
              state: 'READY',
              detectedMimeType: 'image/png',
              byteLength: 70,
              pixelWidth: 1,
              pixelHeight: 1,
              failureCode: null,
              originalFilename: 'autohaus-logo.png',
              pagePreviewAvailable: false,
              createdAt: '2026-12-01T10:00:00.000Z',
              expiresAt: null,
            }),
          }),
      );
      const onePixelPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      );
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/legal-entities/le-a/document-branding/assets/${logoId}/content`),
        (route) => route.fulfill({ status: 200, contentType: 'image/png', body: onePixelPng }),
      );
      await new AutoCorePage(page, 'Legal Entity').navigate('/settings/legal-entities/le-a/branding');
      const preview = page.getByTestId('brand-logo-preview');
      await expect(preview.getByText('autohaus-logo.png')).toBeVisible();
      await expect(preview.getByRole('img')).toBeVisible();
      await expect(preview.getByRole('button', { name: DE_SETTINGS.documentBranding.logo.replace })).toBeVisible();
      await expect(preview.getByRole('button', { name: DE_SETTINGS.documentBranding.logo.remove })).toBeVisible();
      await expect(page.locator('main')).not.toContainText(logoId);
      await preview.scrollIntoViewIfNeeded();
      await testInfo.attach('branding-logo-preview-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await page.setViewportSize({ width: 375, height: 812 });
      await preview.scrollIntoViewIfNeeded();
      await expect(preview.getByRole('img')).toBeVisible();
      await testInfo.attach('branding-logo-preview-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });

    for (const width of [1280, 375] as const) {
      test(`AUT-4319 WHEN the sample preview is requested (${width}px) THEN the rendered page is shown`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 812 });
        const problems = trackErrors(page);
        await mockEntities(page);
        await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities/le-a/document-branding/preview'), (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ pdfBase64: previewPdf([['Invoice', 'SAMPLE - NOT AN INVOICE']]).toString('base64'), warnings: [], themeHash: 'a'.repeat(64) }),
          }),
        );
        await new AutoCorePage(page, 'Legal Entity').navigate('/settings/legal-entities/le-a/branding');
        await page.getByRole('button', { name: DE_SETTINGS.documentBranding.actions.previewSample }).click();
        const preview = page.getByTestId('document-branding-preview');
        expect(await framedPdf(preview)).toContain('SAMPLE - NOT AN INVOICE');
        await preview.scrollIntoViewIfNeeded();
        await testInfo.attach(`document-branding-sample-preview-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
        expect(problems).toEqual([]);
      });
    }

    test('AUT-4319 WHEN the sample preview cannot be rendered THEN no preview is shown', async ({ page }, testInfo) => {
      await mockEntities(page);
      await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities/le-a/document-branding/preview'), (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) }),
      );
      await new AutoCorePage(page, 'Legal Entity').navigate('/settings/legal-entities/le-a/branding');
      const button = page.getByRole('button', { name: DE_SETTINGS.documentBranding.actions.previewSample });
      const failed = page.waitForResponse((response) => response.url().includes('/document-branding/preview'));
      await button.click();
      await failed;
      await expect(button).toBeEnabled();
      await expect(page.getByTestId('document-branding-preview')).toHaveCount(0);
      await testInfo.attach('document-branding-sample-preview-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN the Buchhaltung section opens THEN it shows status and a link to Finanzen with the entity', async ({
      page,
    }, testInfo) => {
      const problems = trackErrors(page);
      await mockEntities(page);
      await new AutoCorePage(page, 'Legal Entity').navigate('/settings/legal-entities/le-b/accounting');
      const link = page.getByRole('link', { name: DE_SETTINGS.legalEntities.detail.accounting.open });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', /\/settings\/finance\?subtab=accounting-export&legalEntityId=le-b$/);
      const accountingStatus = page.getByRole('status').filter({ hasText: /^Unvollständig: \d+ Angaben? fehl(?:t|en)$/ });
      await expect(accountingStatus.getByText(/^Unvollständig: \d+ Angaben? fehl(?:t|en)$/)).toBeVisible();
      await expect(accountingStatus.getByText('Inaktiv', { exact: true })).toHaveCount(0);
      await testInfo.attach('legal-entity-accounting-link-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
      await link.click();
      await expect(page).toHaveURL(/legalEntityId=le-b/);
    });

    test('WHEN the accounting profile cannot be loaded THEN the section shows an error status and the link', async ({
      page,
    }, testInfo) => {
      await mockEntities(page, 500);
      await new AutoCorePage(page, 'Legal Entity').navigate('/settings/legal-entities/le-a/accounting');
      await expect(page.getByText(DE_SETTINGS.legalEntities.detail.accounting.loadFailed)).toBeVisible();
      await expect(page.getByRole('link', { name: DE_SETTINGS.legalEntities.detail.accounting.open })).toBeVisible();
      await expect(page.getByRole('img', { name: DE_SETTINGS.legalEntities.profile.ready })).toHaveCount(0);
      await testInfo.attach('legal-entity-accounting-error-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
});

test.describe('Legal entity list readiness vs status', () => {
  const entities = [
    createMockLegalEntity({
      id: 'le-ready',
      name: 'Bereit GmbH',
      seller_readiness: { is_ready: true, missing_fields: [] },
    }),
    createMockLegalEntity({
      id: 'le-incomplete',
      name: 'Unvollstaendig GmbH',
      seller_readiness: { is_ready: false, missing_fields: ['address_street', 'vat_id', 'payment_terms_days'] },
    }),
    createMockLegalEntity({
      id: 'le-inactive',
      name: 'Inaktiv GmbH',
      is_active: false,
      seller_readiness: { is_ready: true, missing_fields: [] },
    }),
  ];

  async function openList(page: import('@playwright/test').Page) {
    await mockCommonSettingsApi(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(entities) }),
    );
    for (const entity of entities) {
      await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/document-branding`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BRANDING) }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/accounting-profile`), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            createMockAccountingProfile({
              legal_entity_id: entity.id,
              tenant_id: entity.tenant_id,
              mapping_readiness: { is_ready: true, missing_fields: [], unmapped_categories: [] },
              issuance_unmapped_tax_rates: [],
            }),
          ),
        }),
      );
    }
    await new AutoCorePage(page, 'Legal Entity').navigate('/settings/legal-entities');
  }

  test('WHEN an active entity has missing invoice data THEN readiness names the missing invoice data and status Aktiv (DE 1280)', async ({
    page,
  }, testInfo) => {
    const problems = trackErrors(page);
    await openList(page);
    const incomplete = page.getByRole('row', { name: /Unvollstaendig GmbH/ });
    await expect(incomplete.getByRole('link', { name: DE_SETTINGS.legalEntities.table.invoiceDataMissing })).toBeVisible();
    await expect(incomplete.getByText('Aktiv', { exact: true })).toBeVisible();
    await expect(incomplete.getByText('Inaktiv', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('row', { name: /Bereit GmbH/ }).getByText('Bereit', { exact: true })).toBeVisible();
    await expect(page.getByRole('row', { name: /Inaktiv GmbH/ }).getByText('Inaktiv', { exact: true })).toBeVisible();
    await testInfo.attach('legal-entities-list-readiness-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });

  test('WHEN the list renders on a phone THEN cards show the missing invoice data and Aktiv (DE 375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await openList(page);
    const card = page.getByRole('listitem').filter({ hasText: 'Unvollstaendig GmbH' });
    await expect(card.getByRole('link', { name: DE_SETTINGS.legalEntities.table.invoiceDataMissing })).toBeVisible();
    await expect(card.getByText('Aktiv', { exact: true })).toBeVisible();
    await testInfo.attach('legal-entities-list-readiness-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

test.describe('Take over accounting mappings (AUT-3399)', () => {
  test('WHEN the mappings are taken over from the first company THEN the second one is Bereit (DE 375)', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const problems = trackErrors(page);
    const ready = { is_ready: true, missing_fields: [] };
    const entities = [
      createMockLegalEntity({ id: 'le-first', name: 'Default Workshop', country_iso: 'AT', seller_readiness: ready }),
      createMockLegalEntity({ id: 'le-second', name: 'Zweite GmbH', country_iso: 'AT', seller_readiness: ready }),
    ];
    const rule = {
      sourceCategoryKey: 'labor',
      sourceCategoryLabel: 'Arbeit',
      taxMode: 'STANDARD' as const,
      taxRate: '20.00',
      revenueAccount: '4000',
      taxTreatment: 'automatic' as const,
      buKey: null,
    };
    const profileOf = (id: string) =>
      createMockAccountingProfile({ legal_entity_id: id, profile_code: 'ACP-BMD-AT-EUR-1' });
    const first = {
      ...profileOf('le-first'),
      account_length: 4,
      default_debtor_account: '2000',
      advisor_number: '1111',
      mapping_rules: [rule],
      mapping_readiness: { is_ready: true, missing_fields: [], unmapped_categories: [] },
      issuance_unmapped_tax_rates: [] as string[],
    };
    let second = {
      ...profileOf('le-second'),
      account_length: null as number | null,
      default_debtor_account: null as string | null,
      advisor_number: null as string | null,
      mapping_rules: [] as (typeof rule)[],
      mapping_readiness: {
        is_ready: false,
        missing_fields: ['account_length', 'default_debtor_account', 'mapping_rules'],
        unmapped_categories: ['labor'],
      },
    };
    const patches: Record<string, unknown>[] = [];

    await mockCommonSettingsApi(page);
    const mocks: Array<[string, unknown]> = [
      ['/api/saved-views', []],
      ['/api/legal-entities/le-first/document-branding', BRANDING],
      ['/api/legal-entities/le-second/document-branding', BRANDING],
      ['/api/legal-entities', entities],
      ['/api/legal-entities/le-first/accounting-profile', first],
      ['/api/finance/accounting-exports', createMockListResponse([])],
    ];
    for (const [path, body] of mocks) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }));
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities/le-second/accounting-profile'), (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        patches.push(body);
        second = {
          ...second,
          version: second.version + 1,
          account_length: body.accountLength as number,
          default_debtor_account: body.defaultDebtorAccount as string,
          mapping_rules: body.mappingRules as (typeof rule)[],
          mapping_readiness: { is_ready: true, missing_fields: [], unmapped_categories: [] },
          issuance_unmapped_tax_rates: [],
        };
      }
      return route.fulfill({ json: second });
    });

    await new AutoCorePage(page, 'Legal Entity').navigate('/settings/legal-entities');
    const card = page.getByRole('listitem').filter({ hasText: 'Zweite GmbH' });
    await card.getByRole('link', { name: DE_SETTINGS.legalEntities.table.accountingMissing }).click();
    await expect(page).toHaveURL(/legalEntityId=le-second/);
    const copy = page.getByRole('button', {
      name: DE_SETTINGS.legalEntities.profile.copy.action.replace('{{name}}', 'Default Workshop'),
    });
    await copy.click();
    await expect(copy).toHaveCount(0);
    expect(patches.at(-1)).toMatchObject({ accountLength: 4, defaultDebtorAccount: '2000', advisorNumber: '' });

    await page.goBack();
    await expect(card.getByText(DE_SETTINGS.legalEntities.table.readyBadge, { exact: true })).toBeVisible();
    await testInfo.attach('legal-entity-mappings-taken-over-ready-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });
});
