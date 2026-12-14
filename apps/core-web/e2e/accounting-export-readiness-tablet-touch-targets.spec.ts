import { test, expect } from '@playwright/test';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';

const DOCS = [
  { id: 'inv-margin', number: 'RE-2026-0001', status: 'BLOCKED' as const, blockerCode: 'UNSUPPORTED_EXPORT_TAX_MODE' },
  { id: 'inv-owner', number: 'RE-2026-0003', status: 'BLOCKED' as const, blockerCode: 'MISSING_OWNERSHIP_EVIDENCE' },
];

async function open(page: import('@playwright/test').Page) {
  const mocks = await mockAccountingReadinessPage(page, DOCS, {
    summary: { reasons: DOCS.map((doc) => ({ code: doc.blockerCode, documentCount: 1 })) },
    session: { role: 'ADMIN' },
  });
  await page.goto('/finance/accounting-export-readiness');
  await page.waitForLoadState('networkidle');
  return mocks;
}

test.describe('Accounting export readiness touch targets (AUT-2299)', () => {
  test.describe('tablet touch', () => {
    test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true });

    test('WHEN opened on a 768px touch tablet THEN what-to-do, row links, reason chips and info icons are at least 44px', async ({ page }, testInfo) => {
      const { consoleErrors, failedResponses } = await open(page);
      const row = page.getByRole('row', { name: /RE-2026-0001/ });
      const targets = [
        row.locator('summary').first(),
        row.getByRole('link', { name: 'Exportprofil öffnen' }),
        page.getByRole('button', { name: /^Nicht unterstützter Steuermodus/ }).first(),
        page.getByRole('button', { name: /^Was tun\? Hinweis zum Grund/ }).first(),
      ];
      for (const target of targets) {
        const box = (await target.boundingBox())!;
        expect(box.height, 'target height').toBeGreaterThanOrEqual(44);
      }
      const summaryBox = (await row.locator('summary').first().boundingBox())!;
      const linkBox = (await row.getByRole('link', { name: 'Exportprofil öffnen' }).boundingBox())!;
      expect(linkBox.y - (summaryBox.y + summaryBox.height), 'gap between what-to-do and link').toBeGreaterThanOrEqual(8);
      await testInfo.attach('readiness-touch-targets-de-768', { body: await page.screenshot(), contentType: 'image/png' });
      expect(failedResponses, 'failed API responses').toEqual([]);
      expect(consoleErrors, 'console errors').toEqual([]);
    });
  });

  test.describe('desktop mouse', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('WHEN opened on a 1440px desktop THEN what-to-do and row link stay compact', async ({ page }, testInfo) => {
      await open(page);
      const row = page.getByRole('row', { name: /RE-2026-0001/ });
      expect((await row.locator('summary').first().boundingBox())!.height).toBeLessThan(32);
      expect((await row.getByRole('link', { name: 'Exportprofil öffnen' }).boundingBox())!.height).toBeLessThan(32);
      await testInfo.attach('readiness-touch-targets-compact-de-1440', { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
});
