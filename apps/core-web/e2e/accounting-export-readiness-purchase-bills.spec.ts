import { test, expect } from '@playwright/test';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';

const READINESS_URL = '/finance/accounting-export-readiness';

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
];

// The profile link is offered to roles that may open the profile (AUT-2297).
const ADMIN_SESSION = { session: { role: 'ADMIN' as const } };

const UNSUPPORTED_BILLS = [
  bill('pi-profile', 'ER-2026-0001', { status: 'BLOCKED', blockerCode: 'PURCHASE_PROFILE_UNSUPPORTED' }),
  bill('pi-rate', 'ER-2026-0002', { status: 'BLOCKED', blockerCode: 'PURCHASE_TAX_RATE_UNSUPPORTED' }),
];

test.describe('Accounting export readiness: incoming bills (AUT-1541)', () => {
  test('WHEN the profile or tax rate cannot carry bills THEN they are blocked with reason and next step, not left out (AUT-2430)', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page, UNSUPPORTED_BILLS, ADMIN_SESSION);
    await page.goto(READINESS_URL);
    await page.waitForLoadState('networkidle');

    const profileRow = page.getByRole('row', { name: /ER-2026-0001/ });
    await expect(profileRow.getByText('Profil ohne Eingangsrechnungen')).toBeVisible();
    const rateRow = page.getByRole('row', { name: /ER-2026-0002/ });
    await expect(rateRow.getByText('Steuersatz ohne Vorsteuerschlüssel')).toBeVisible();
    await expect(rateRow.getByRole('link', { name: 'Exportprofil öffnen' })).toBeVisible();
    await testInfo.attach('purchase-bills-unsupported-blocked-de-desktop', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });

  test('WHEN a bill has no legal entity THEN it is listed as blocked "Rechtsträger fehlt" with next step (AUT-2882)', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(
      page,
      [bill('pi-miete', 'MIETE-2026-11', { status: 'BLOCKED', blockerCode: 'MISSING_LEGAL_ENTITY' })],
      ADMIN_SESSION,
    );
    await page.goto(READINESS_URL);
    await page.waitForLoadState('networkidle');

    const row = page.getByRole('row', { name: /MIETE-2026-11/ });
    await expect(row.getByText('Rechtsträger fehlt')).toBeVisible();
    await testInfo.attach('purchase-bill-legal-entity-missing-de-desktop', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });

  test('WHEN a vendor invoice number cannot be written THEN the bill is blocked with its number and a cancel-and-re-enter hint (AUT-2880)', async ({ page }, testInfo) => {
    const numbers = ['ZT;104b', '-105b', 'ZT\u2192106'];
    const bills = numbers.map((number, index) =>
      bill(`pi-number-${index}`, number, { status: 'BLOCKED', blockerCode: 'PURCHASE_NUMBER_UNWRITABLE' }),
    );
    const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page, bills, {
      ...ADMIN_SESSION,
      summary: { reasons: [{ code: 'PURCHASE_NUMBER_UNWRITABLE', documentCount: bills.length }] },
    });
    await page.goto(READINESS_URL);
    await page.waitForLoadState('networkidle');

    for (const [index, number] of numbers.entries()) {
      const row = page.getByRole('row', { name: new RegExp(number.replace(/[;\-\u2192]/g, '.')) });
      await expect(row.getByText('Rechnungsnummer nicht exportierbar')).toBeVisible();
      await row.getByText('Was tun?').click();
      await expect(row.getByText(/Gebuchte Rechnung stornieren und mit gültiger Nummer neu erfassen/)).toBeVisible();
      await expect(row.getByRole('link', { name: 'Beleg öffnen' })).toHaveAttribute('href', `/purchase-bills/pi-number-${index}`);
      await expect(row.getByRole('link', { name: 'Exportprofil öffnen' })).toHaveCount(0);
    }
    await testInfo.attach('purchase-bills-number-unwritable-de-desktop', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });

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

  test('WHEN no bill is in the period THEN the empty state is shown', async ({ page }, testInfo) => {
    await mockAccountingReadinessPage(page, []);
    await page.goto(READINESS_URL);
    await page.waitForLoadState('networkidle');

    await expect(page.getByText(/Im Zeitraum \d{2}\.\d{2}\.\d{4}–\d{2}\.\d{2}\.\d{4} gibt es keine Belege\./)).toBeVisible();
    await testInfo.attach('purchase-bills-empty-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test.describe('phone', () => {
    test.use({ viewport: { width: 375, height: 900 }, hasTouch: true });

    test('WHEN opened at 375px THEN an unsupported-profile bill shows its reason and a 44px link to the export profile (AUT-2430)', async ({ page }, testInfo) => {
      await mockAccountingReadinessPage(page, UNSUPPORTED_BILLS, ADMIN_SESSION);
      await page.goto(READINESS_URL);
      await page.waitForLoadState('networkidle');

      const card = page.getByText('ER-2026-0001').locator('xpath=ancestor::*[.//a[normalize-space()="Exportprofil öffnen"]][1]');
      await expect(card.getByText('Profil ohne Eingangsrechnungen')).toBeVisible();
      await card.getByText('Was tun?').tap();
      await expect(card.getByText(/Aufwandskonto für Eingangsrechnungen hinterlegen/)).toBeVisible();
      const link = card.getByRole('link', { name: 'Exportprofil öffnen' });
      await link.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await testInfo.attach('purchase-bills-unsupported-profile-card-de-375', {
        body: await card.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN opened at 375px THEN a blocked bill shows its reason and a 44px link to fix it', async ({ page }, testInfo) => {
      await mockAccountingReadinessPage(page, BILLS);
      await page.goto(READINESS_URL);
      await page.waitForLoadState('networkidle');

      const card = page.getByText('LR-2026-002').locator('xpath=ancestor::*[.//a[normalize-space()="Beleg öffnen"]][1]');
      await expect(card.getByText('Kreditorenkonto fehlt')).toBeVisible();
      await card.getByText('Was tun?').tap();
      await expect(card.getByText('Kreditorenkonto beim Lieferanten hinterlegen (nur Ziffern).')).toBeVisible();
      const link = card.getByRole('link', { name: 'Beleg öffnen' });
      await link.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await expect(link).toHaveAttribute('href', '/purchase-bills/pi-creditor');
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await testInfo.attach('purchase-bills-blocked-card-de-375', {
        body: await card.screenshot(),
        contentType: 'image/png',
      });
    });
  });
});
