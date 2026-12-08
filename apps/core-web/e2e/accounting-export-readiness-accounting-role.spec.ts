import { test, expect } from '@playwright/test';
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
