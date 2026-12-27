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

test.describe('Footer stale hint after address change (AUT-3401)', () => {
  test('WHEN the street changes and the page is reloaded THEN the branding tab still warns and one click replaces the old details (375)', async ({
    page,
  }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.setViewportSize({ width: 375, height: 812 });

    let entity = createMockLegalEntity();
    let footer = OLD_FOOTER;
    const branding = `/api/legal-entities/${entity.id}/document-branding`;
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
    await page.route(AutoCorePage.apiRouteMatcher(branding), (route) => route.fulfill(json(profile(footer))));
    // The API decides from the change log; the mock does the same from the current state.
    await page.route(AutoCorePage.apiRouteMatcher(`${branding}/footer-status`), (route) =>
      route.fulfill(json({ outdated: entity.address_street === NEW_STREET && footer === OLD_FOOTER })),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`${branding}/footer-update`), (route) => {
      footer = OLD_FOOTER.replace('Hauptstraße 1', NEW_STREET);
      return route.fulfill(json({ ...profile(footer), revision: 3 }));
    });

    await new AutoCorePage(page, '').navigate('/settings/legal-entities');
    const hint = page.getByTestId('brand-footer-stale-hint').filter({ visible: true });
    await page.locator('#seller-street').fill(NEW_STREET);
    // The hint also appears on the invoice data section, without a visit to the branding tab.
    await expect(hint).toBeVisible();

    await page.reload();
    await page.getByRole('link', { name: 'Briefpapier' }).click();
    await expect(hint).toContainText('Fußtext enthält noch alte Firmendaten.');
    const replace = hint.getByRole('button', { name: 'Durch aktuelle Angaben ersetzen' });
    await replace.scrollIntoViewIfNeeded();
    await expect.poll(async () => Math.round((await replace.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
    await testInfo.attach('footer-stale-hint-after-reload-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await replace.click();
    await expect(page.getByTestId('brand-footer-stale-hint')).toHaveCount(0);
    await expect(page.locator('#brand-footer-text')).toHaveValue(OLD_FOOTER.replace('Hauptstraße 1', NEW_STREET));
    expect(pageErrors).toEqual([]);
  });
});
