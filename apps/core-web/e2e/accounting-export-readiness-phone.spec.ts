import { test, expect } from './fixtures/test';
import { DE_COMMON } from './helpers/de-common';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';
import { mockAccountingExportReadiness, type MockReadinessDocument } from './utils/accounting-export-readiness-mocks';
import { mockScopeContextHandshake } from './utils/scope-context-handshake';
import { trackErrors } from './utils/track-errors';

test.describe('Accounting export readiness on a phone (AUT-1301)', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true });

  test('cards show number, type, date, status and reasons; KPIs use two rows; no overflow or errors', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page, [
      { id: 'inv-1', number: 'RE-2026-0001', date: '2026-12-02', partyName: 'Johanna Huber', grossTotal: '114.00', status: 'BLOCKED', blockerCode: 'LEGACY_DOCUMENT_UNSUPPORTED' },
      { id: 'tx-2', number: 'BV-0002', kind: 'STOCK_ADJUSTMENT', date: '2026-12-03' },
    ]);

    await page.goto('/finance/accounting-export-readiness');
    await page.waitForLoadState('networkidle');

    const card = page.locator('[data-table-list] li', { hasText: 'RE-2026-0001' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('Rechnung');
    await expect(card).toContainText('Blockiert');
    await expect(card).toContainText('Älterer Beleg (nicht exportierbar)');
    await expect(card).toContainText(/02\. Dez\. 2026/);
    await expect(card).toContainText('Johanna Huber');
    await expect(card).toContainText(/114,00/);
    // Stock movement without customer and gross: the only placeholder is the reasons line, none for customer or gross.
    const movement = page.locator('[data-table-list] li', { hasText: 'BV-0002' });
    await expect(movement).toBeVisible();
    await expect(movement.getByText(DE_COMMON.placeholders.missing, { exact: true }).filter({ visible: true })).toHaveCount(1);
    await expect(movement.locator('dl')).not.toContainText(DE_COMMON.placeholders.missing);

    const tops = await page
      .getByRole('region', { name: 'Zusammenfassung Bereitschaft' })
      .locator(':scope > div')
      .evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size);
    expect(tops, 'KPI rows').toBeLessThanOrEqual(2);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, 'horizontal overflow').toBeLessThanOrEqual(0);
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);

    await card.scrollIntoViewIfNeeded();
    await testInfo.attach('accounting-export-readiness-phone-cards-de-390', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await testInfo.attach('accounting-export-readiness-phone-blocked-card-de-390', {
      body: await card.screenshot(),
      contentType: 'image/png',
    });
  });
});

// 44 documents, 13 of them blocked; every third position, so the date order mixes both.
const MIXED_PERIOD: MockReadinessDocument[] = Array.from({ length: 44 }, (_, index) => ({
  id: `inv-${index + 1}`,
  number: `RE-2026-${String(index + 1).padStart(4, '0')}`,
  status: index % 3 === 1 && index < 39 ? 'BLOCKED' : 'EXPORTABLE',
}));

test.describe('Readiness summary cards on a phone (AUT-2889)', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

  test('WHEN the Blockiert card is used by keyboard and tapped near its edge THEN exactly the 13 blocked documents show', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockScopeContextHandshake(page);
    await mockAccountingExportReadiness(page, { documents: MIXED_PERIOD });
    await page.goto('/finance/accounting-export-readiness?legalEntityId=le-1&dateFrom=2026-11-01&dateTo=2026-11-30');
    // Only the cards carry a document number; the reason lines inside them are list items too.
    const entries = page.locator('[data-table-list] li', { hasText: /RE-2026-\d{4}/ });
    const blockedCard = page.getByRole('button', { name: 'Blockiert', exact: true });
    // Without a filter the blocked documents lead the list; the data also gives the cards their final height.
    await expect(entries.first()).toContainText('RE-2026-0002');

    await page.getByRole('button', { name: 'Exportierbar', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(blockedCard).toBeFocused();
    await page.keyboard.press('Space');
    await expect(blockedCard).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Space');
    await expect(page).not.toHaveURL(/status=/);

    // The gross sum at the bottom of the card, far from the label: the whole card is the target.
    const box = (await blockedCard.boundingBox())!;
    await blockedCard.tap({ position: { x: box.width / 2, y: box.height - 8 } });

    await expect(page).toHaveURL(/[?&]status=BLOCKED/);
    await expect(entries).toHaveCount(13);
    await expect(entries.filter({ hasText: 'Blockiert' })).toHaveCount(13);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
    await testInfo.attach('aut-2889-blocked-card-filter-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Events that are not in the booking file on a phone (AUT-4527)', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

  test('WHEN the single items of a correction without cost are opened THEN part, quantity and "ohne Kosten" fit the phone', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockScopeContextHandshake(page);
    await mockAccountingExportReadiness(page, {
      documents: [],
      notExported: {
        rows: [{ month: '2026-11', kind: 'STOCK_CORRECTION_NO_COST', count: 1, total: null, withoutCostCount: 1, mark: null }],
        items: [{ id: 'tx-1', date: '2026-11-15', reference: 'BRK-4711 Bremsscheibe vorne belüftet', party: null, quantity: '-2', amount: null, discount: null, href: '/inventory/i1/ledger?movement=tx-1' }],
        controlSums: [{ month: '2026-11', iban: 'AT611904300234573201', received: '12600.00', exported: '8000.00', notExported: '4520.00', difference: '80.00' }],
      },
    });
    await page.goto('/finance/accounting-export-readiness?legalEntityId=le-1&dateFrom=2026-11-01&dateTo=2026-11-30');

    const card = page.getByTestId('not-exported-2026-11.STOCK_CORRECTION_NO_COST');
    await card.getByRole('button', { name: 'Einzelposten' }).click();

    await expect(card.getByRole('link', { name: 'BRK-4711 Bremsscheibe vorne belüftet' })).toBeVisible();
    await expect(card).toContainText('Menge -2');
    await expect(card).toContainText('ohne Kosten');
    for (const name of ['Einzelposten', 'CSV', 'Wird von Hand gebucht']) {
      const button = card.getByRole('button', { name });
      await expect
        .poll(async () => Math.round((await button.boundingBox())?.height ?? 0), { message: `${name} target` })
        .toBeGreaterThanOrEqual(44);
    }
    const sum = page.getByTestId('control-sum-2026-11.AT611904300234573201');
    await expect(sum).toContainText('Summe passt nicht');
    const wholeList = page.getByRole('button', { name: 'Gesamte Liste (CSV)' });
    await expect
      .poll(async () => Math.round((await wholeList.boundingBox())?.height ?? 0), { message: 'whole list target' })
      .toBeGreaterThanOrEqual(44);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, 'horizontal overflow').toBeLessThanOrEqual(0);
    expect(errors, 'console errors').toEqual([]);

    await sum.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await testInfo.attach('aut-4673-bank-control-total-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await card.scrollIntoViewIfNeeded();
    await testInfo.attach('accounting-export-not-exported-items-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
