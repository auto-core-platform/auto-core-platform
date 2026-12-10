import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockLegalEntity } from './utils/mock-factories';

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const OLD_FOOTER = 'Example GmbH · Hauptstraße 1 · 1010 Wien · UID ATU12345678';
const NEW_STREET = 'Mariahilfer Straße 99';

const theme = (footerText: string) => ({
  schemaVersion: 1,
  presetId: 'standard-v1',
  logoAssetId: null,
  primaryColor: '#111827',
  secondaryColor: '#E5E7EB',
  fontId: 'acp-sans-v1',
  headerBand: 'none',
  footerBand: 'none',
  headerText: '',
  footerText,
});

const profile = (footerText: string) => ({
  revision: 2,
  activeRevision: 1,
  activeTheme: theme(OLD_FOOTER),
  draftTheme: theme(footerText),
  confirmedAt: null,
  confirmedByUserId: null,
  capabilities: {
    extractionAvailable: false,
    theme: { decorativeTextMaxCodePoints: 120 },
    uploads: {
      logo: { maxBytes: 2 * 1024 * 1024, mimeTypes: ['image/png'], accept: 'image/png,.png', requirementLabel: 'PNG' },
      source: { maxBytes: 10 * 1024 * 1024, mimeTypes: ['application/pdf', 'image/png'], accept: 'application/pdf,image/png,.pdf,.png', requirementLabel: 'PDF / PNG' },
    },
  },
  draftSourceAssetId: null,
  draftSourceAsset: null,
});

for (const viewport of [
  { label: '1280', width: 1280, height: 900 },
  { label: '375', width: 375, height: 800 },
]) {
  test.describe(`Footer stale hint after address change (AUT-1656, ${viewport.label})`, () => {
    test(`WHEN the street changes while the footer holds the old address THEN a hint with a jump to the field appears (${viewport.label})`, async ({
      page,
    }, testInfo) => {
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.setViewportSize({ width: viewport.width, height: viewport.height });

      let entity = createMockLegalEntity();
      await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), async (route) => {
        if (route.request().method() === 'GET') return route.fulfill(json([entity]));
        return route.continue();
      });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}`), async (route) => {
        if (route.request().method() !== 'PATCH') return route.continue();
        const payload = route.request().postDataJSON() as Record<string, unknown>;
        entity = {
          ...entity,
          address_street: typeof payload.addressStreet === 'string' ? payload.addressStreet : entity.address_street,
        };
        return route.fulfill(json(entity));
      });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/document-branding`), (route) =>
        route.fulfill(json(profile(OLD_FOOTER))),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/document-branding/draft`), (route) =>
        route.fulfill(json(profile(OLD_FOOTER))),
      );

      await new AutoCorePage(page, '').navigate('/settings/legal-entities');
      const footerField = page.locator('#brand-footer-text');
      const branding = page.getByRole('link', { name: 'Briefpapier' });
      await branding.click();
      await expect(footerField).toHaveValue(OLD_FOOTER);
      await expect(page.getByTestId('brand-footer-stale-hint')).toHaveCount(0);

      await page.getByRole('link', { name: 'Rechnungsdaten' }).click();
      await page.locator('#seller-street').fill(NEW_STREET);
      await branding.click();
      const hint = page.getByTestId('brand-footer-stale-hint');
      await expect(hint).toBeVisible();
      await expect(hint).toContainText('Fußtext enthält noch alte Firmendaten.');
      const adjust = hint.getByRole('button', { name: 'Jetzt anpassen' });
      await adjust.scrollIntoViewIfNeeded();
      await testInfo.attach(`footer-stale-hint-de-${viewport.label}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await adjust.click();
      await expect(footerField).toBeFocused();
      expect(pageErrors).toEqual([]);
    });
  });
}
