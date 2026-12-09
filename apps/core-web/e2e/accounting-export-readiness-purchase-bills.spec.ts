import { test, expect } from '@playwright/test';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';

const READINESS_URL = '/finance/accounting-export-readiness';
const SETTINGS_HREF = '/settings/finance?subtab=accounting-export&legalEntityId=le-1';

const bill = (id: string, number: string, extra: Record<string, unknown> = {}) => ({
  id,
  number,
  kind: 'PURCHASE_INVOICE',
  date: '2026-12-02',
  partyName: 'Teile GmbH',
  grossTotal: '-119.00',
  href: `/purchase-bills/${id}`,
  ...extra,
});

const BILLS = [
  bill('pi-ok', 'LR-2026-001'),
  bill('pi-creditor', 'LR-2026-002', { status: 'BLOCKED', blockerCode: 'MISSING_CREDITOR_ACCOUNT' }),
  bill('pi-expense', 'LR-2026-003', { status: 'BLOCKED', blockerCode: 'MISSING_EXPENSE_ACCOUNT' }),
  bill('pi-vat', 'LR-2026-004', { status: 'BLOCKED', blockerCode: 'INVALID_VAT_RATE' }),
];

test.describe('Accounting export readiness: incoming bills (AUT-1541)', () => {
  test('WHEN bills are posted THEN they are listed as Eingangsrechnung with vendor and credit amount', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page, BILLS);
    await page.goto(READINESS_URL);
    await page.waitForLoadState('networkidle');

    const row = page.getByRole('row', { name: /LR-2026-001/ });
    await expect(row.getByText('Eingangsrechnung')).toBeVisible();
    await expect(row.getByText('Teile GmbH')).toBeVisible();
    await expect(row.getByText('119,00', { exact: false })).toBeVisible();
    await testInfo.attach('purchase-bills-listed-de-desktop', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });

  test('WHEN a bill is blocked THEN the row names the reason and the next step with its link', async ({ page }, testInfo) => {
    await mockAccountingReadinessPage(page, BILLS);
    await page.goto(READINESS_URL);
    await page.waitForLoadState('networkidle');

    const creditor = page.getByRole('row', { name: /LR-2026-002/ });
    await expect(creditor.getByText('Kreditorenkonto fehlt')).toBeVisible();
    await creditor.getByText('Was tun?').click();
    await expect(creditor.getByText('Kreditorenkonto beim Lieferanten hinterlegen (nur Ziffern).')).toBeVisible();
    await expect(creditor.getByRole('link', { name: 'Beleg öffnen' })).toHaveAttribute('href', '/purchase-bills/pi-creditor');

    const expense = page.getByRole('row', { name: /LR-2026-003/ });
    await expense.getByText('Was tun?').click();
    await expect(expense.getByText('Aufwandskonto für Eingangsrechnungen im Exportprofil hinterlegen.')).toBeVisible();
    await expect(expense.getByRole('link', { name: 'Exportprofil öffnen' })).toHaveAttribute('href', SETTINGS_HREF);

    const vat = page.getByRole('row', { name: /LR-2026-004/ });
    await vat.getByText('Was tun?').click();
    await expect(vat.getByText('USt-Satz der Positionen auf 0, 7 oder 19 % korrigieren.')).toBeVisible();
    await expect(vat.getByRole('link', { name: 'Beleg öffnen' })).toHaveAttribute('href', '/purchase-bills/pi-vat');
    await testInfo.attach('purchase-bills-blockers-next-step-de-desktop', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });

  test('WHEN no bill is in the period THEN the empty state is shown', async ({ page }, testInfo) => {
    await mockAccountingReadinessPage(page, []);
    await page.goto(READINESS_URL);
    await page.waitForLoadState('networkidle');

    await expect(page.getByText('Keine Belege entsprechen diesen Filtern.')).toBeVisible();
    await testInfo.attach('purchase-bills-empty-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test.describe('phone', () => {
    test.use({ viewport: { width: 375, height: 900 }, hasTouch: true });

    test('WHEN opened at 375px THEN a blocked bill shows its reason and a 44px link to fix it', async ({ page }, testInfo) => {
      await mockAccountingReadinessPage(page, BILLS);
      await page.goto(READINESS_URL);
      await page.waitForLoadState('networkidle');

      const card = page.getByText('LR-2026-002').locator('xpath=ancestor::*[.//a[normalize-space()="Beleg öffnen"]][1]');
      await expect(card.getByText('Kreditorenkonto fehlt')).toBeVisible();
      const link = card.getByRole('link', { name: 'Beleg öffnen' });
      await link.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await expect(link).toHaveAttribute('href', '/purchase-bills/pi-creditor');
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await testInfo.attach('purchase-bills-blocked-card-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
});
