import { test, expect } from '@playwright/test';
import { DE_SETTINGS } from './helpers/de-settings';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockLegalEntity } from './utils/mock-factories';

const TYPED_UID = 'atu 1234 5678';
const COMPACT_UID = 'ATU12345678';

for (const viewport of [
  { label: '1280', width: 1280, height: 900 },
  { label: '375', width: 375, height: 800 },
]) {
  test.describe(`Legal entity UID normalization (AUT-1662) ${viewport.label}`, () => {
    test(`UID typed with spaces is shown compact after autosave (${viewport.label})`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const corePage = new AutoCorePage(page, 'Legal Entity');
      const mockEntity = createMockLegalEntity();
      let currentEntity = mockEntity;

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

      // Mirrors the API: UID is stored without whitespace, uppercase.
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/legal-entities/${mockEntity.id}`),
        async (route) => {
          if (route.request().method() === 'PATCH') {
            const payload = route.request().postDataJSON() as Record<string, unknown>;
            currentEntity = {
              ...currentEntity,
              vat_id:
                typeof payload.vatId === 'string'
                  ? payload.vatId.replace(/\s+/g, '').toUpperCase()
                  : currentEntity.vat_id,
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

      await corePage.navigate('/settings/legal-entities');
      const uid = page.getByLabel(DE_SETTINGS.legalEntities.seller.fields.vatIdAt);
      await expect(uid).toBeVisible();

      const saved = page.waitForRequest(
        (req) => req.method() === 'PATCH' && req.url().includes(`/api/legal-entities/${mockEntity.id}`),
      );
      await uid.fill(TYPED_UID);
      await saved;

      await expect(uid).toHaveValue(COMPACT_UID);
      await uid.scrollIntoViewIfNeeded();
      await testInfo.attach(`legal-entity-uid-compact-after-save-de-${viewport.label}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
