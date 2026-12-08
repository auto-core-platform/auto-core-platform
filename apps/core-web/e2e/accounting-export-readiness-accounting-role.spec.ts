import { test, expect } from '@playwright/test';
import { createMockLegalEntity } from './utils/mock-factories';
import {
  collectBrowserErrors,
  makeReadiness,
  makeReadinessDocument,
  openReadinessAsAccounting,
} from './utils/accounting-export-readiness';

test.describe('Accounting export readiness as ACCOUNTING (AUT-1289)', () => {
  test('ACCOUNTING opens the page, sees the legal entity and documents, with no console or network errors', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = collectBrowserErrors(page);

    await openReadinessAsAccounting(
      page,
      makeReadiness([
        makeReadinessDocument('inv-1', 'RE-2026-0001'),
        makeReadinessDocument('inv-2', 'RE-2026-0002'),
      ]),
    );

    await expect(page.getByRole('heading', { level: 1, name: 'Buchhaltungsexport-Bereitschaft' })).toBeVisible();
    await expect(page.getByText('Werkstatt GmbH').first()).toBeVisible();
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await expect(page.getByText('RE-2026-0002')).toBeVisible();

    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);

    await testInfo.attach('accounting-export-readiness-accounting-role-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

const AT_ENTITY = createMockLegalEntity({ id: 'legal-entity-at', name: 'Werkstatt Wien GmbH', country_iso: 'AT' });

const PROFILE_MISMATCH_READINESS = {
  ...makeReadiness([makeReadinessDocument('inv-at-1', 'RE-2026-0101', ['EXPORT_PROFILE_COUNTRY_MISMATCH'])]),
  legalEntityId: AT_ENTITY.id,
  exportProfile: { configured: true, canGenerate: false },
  tenantWideBlockers: [
    {
      code: 'EXPORT_PROFILE_COUNTRY_MISMATCH',
      message: 'Export profile DATEV (Germany) does not match the legal entity in Austria. Choose RZL or BMD.',
    },
  ],
};

test.describe('Accounting export readiness profile country mismatch (AUT-1294)', () => {
  for (const [locale, notice, link, chip] of [
    ['de', 'Exportprofil passt nicht zum Land des Rechtsträgers.', 'Exportprofil öffnen', 'Exportprofil ≠ Land'],
    ['en', "Export profile does not match the legal entity's country.", 'Open export profile', 'Profile ≠ country'],
  ] as const) {
    test(`AT legal entity with a DATEV profile shows one configuration notice (${locale})`, async ({ page }, testInfo) => {
      const { consoleErrors, failedResponses } = collectBrowserErrors(page);

      await page.setViewportSize({ width: 375, height: 800 });
      await openReadinessAsAccounting(page, PROFILE_MISMATCH_READINESS, { entity: AT_ENTITY, locale });

      await expect(page.getByText(notice)).toHaveCount(1);
      const settingsLink = page.getByRole('link', { name: link });
      await expect(settingsLink).toHaveAttribute('href', '/settings/finance?subtab=accounting-export');
      expect((await settingsLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);

      await testInfo.attach(`accounting-export-readiness-profile-mismatch-${locale}-375`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      // The row chip is checked on desktop.
      await page.setViewportSize({ width: 1280, height: 900 });
      const row = page.getByRole('row', { name: /RE-2026-0101/ });
      await expect(row.getByText(chip)).toBeVisible();
      await expect(page.getByText(notice)).toHaveCount(1);
      await testInfo.attach(`accounting-export-readiness-profile-mismatch-${locale}-desktop`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      expect(failedResponses, 'failed API responses').toEqual([]);
      expect(consoleErrors, 'console errors').toEqual([]);
    });
  }
});
