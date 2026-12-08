import { test, expect } from '@playwright/test';
import {
  collectBrowserErrors,
  makeReadiness,
  makeReadinessDocument,
  openReadinessAsAccounting,
} from './utils/accounting-export-readiness';

const MARGIN_TEXT =
  'Mit diesem Profil nicht exportierbar. Manuell buchen oder Differenzbesteuerung im Profil aktivieren (nur DATEV).';
const HINT_NAME = /^Was tun\? Hinweis zum Grund Nicht unterstützter Steuermodus/;
const SETTINGS_HREF = '/settings/finance?subtab=accounting-export&legalEntityId=legal-entity-de';

const BLOCKED = makeReadiness([
  makeReadinessDocument('inv-margin', 'RE-2026-0001', ['UNSUPPORTED_EXPORT_TAX_MODE']),
  makeReadinessDocument('inv-cancelled', 'RE-2026-0002', ['CANCELLED_DOCUMENT']),
  makeReadinessDocument('inv-owner', 'RE-2026-0003', ['MISSING_OWNERSHIP_EVIDENCE']),
]);

test.describe('Accounting export readiness: what to do per blocker (AUT-1296)', () => {
  test('WHEN a margin-scheme invoice is blocked THEN chip hint and row say what to do and link to the export profile', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = collectBrowserErrors(page);
    await openReadinessAsAccounting(page, BLOCKED);

    const row = page.getByRole('row', { name: /RE-2026-0001/ });
    await expect(row.getByText('Nicht unterstützter Steuermodus')).toBeVisible();
    await row.getByText('Was tun?').click();
    await expect(row.getByText(MARGIN_TEXT)).toBeVisible();
    await expect(row.getByRole('link', { name: 'Exportprofil öffnen' })).toHaveAttribute('href', SETTINGS_HREF);
    // A reason that needs no action has a note but no link.
    const cancelledRow = page.getByRole('row', { name: /RE-2026-0002/ });
    await cancelledRow.getByText('Was tun?').click();
    await expect(cancelledRow.getByText('Wird nicht exportiert, keine Aktion nötig.')).toBeVisible();
    await expect(cancelledRow.getByRole('link')).toHaveCount(0);

    await page.getByRole('button', { name: HINT_NAME }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: /Nicht unterstützter Steuermodus/ }).getByText(MARGIN_TEXT)).toBeVisible();
    await testInfo.attach('what-to-do-margin-hint-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.keyboard.press('Escape');
    await row.getByRole('link', { name: 'Exportprofil öffnen' }).click();
    await expect(page).toHaveURL(/\/settings\/finance\?subtab=accounting-export&legalEntityId=legal-entity-de/);
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });

  test('WHEN Enter is pressed on "Was tun?" in a row THEN the text opens and the page stays', async ({ page }, testInfo) => {
    await openReadinessAsAccounting(page, BLOCKED);

    const row = page.getByRole('row', { name: /RE-2026-0001/ });
    await row.getByText('Was tun?').focus();
    await page.keyboard.press('Enter');
    await expect(row.getByText(MARGIN_TEXT)).toBeVisible();
    await expect(page).toHaveURL(/\/finance\/accounting-export-readiness/);
    await testInfo.attach('what-to-do-row-keyboard-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN a reason sits on the document THEN the row link points to the document', async ({ page }, testInfo) => {
    await openReadinessAsAccounting(page, BLOCKED);

    const row = page.getByRole('row', { name: /RE-2026-0003/ });
    const link = row.getByRole('link', { name: 'Beleg öffnen' });
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeInViewport({ ratio: 1 });
    await expect(link).toHaveAttribute('href', '/sales/invoices/inv-owner');
    await expect(row.getByRole('link', { name: 'Exportprofil öffnen' })).toHaveCount(0);
    await testInfo.attach('what-to-do-document-link-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test.describe('phone', () => {
    test.use({ viewport: { width: 375, height: 900 }, hasTouch: true });

    test('WHEN opened at 375px THEN hint, row text and links are reachable with 44px targets', async ({ page }, testInfo) => {
      await openReadinessAsAccounting(page, BLOCKED);

      const hint = page.getByRole('button', { name: HINT_NAME });
      const hintBox = await hint.boundingBox();
      expect(hintBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(hintBox?.width ?? 0).toBeGreaterThanOrEqual(44);
      await hint.click();
      await expect(page.getByRole('dialog', { name: /Nicht unterstützter Steuermodus/ }).getByText(MARGIN_TEXT)).toBeVisible();
      await page.keyboard.press('Escape');

      const card = page.getByText('RE-2026-0001').locator('xpath=ancestor::*[.//a[normalize-space()="Exportprofil öffnen"]][1]');
      const settingsLink = card.getByRole('link', { name: 'Exportprofil öffnen' });
      await expect(settingsLink).toBeVisible();
      await expect(settingsLink).toHaveAttribute('href', SETTINGS_HREF);
      const linkBox = await settingsLink.boundingBox();
      expect(linkBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      await card.getByText('Was tun?').tap();
      await expect(card.getByText(MARGIN_TEXT)).toBeVisible();
      await settingsLink.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await expect(settingsLink).toBeInViewport({ ratio: 1 });
      await testInfo.attach('what-to-do-margin-row-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });

  test('WHEN nothing is blocked THEN no hint or link is shown', async ({ page }, testInfo) => {
    await openReadinessAsAccounting(page, makeReadiness([makeReadinessDocument('inv-ok', 'RE-2026-0001')]));

    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await expect(page.getByRole('button', { name: /Was tun\?/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Exportprofil öffnen' })).toHaveCount(0);
    const reasonsCell = page.getByRole('row', { name: /RE-2026-0001/ }).getByRole('cell').last();
    await reasonsCell.scrollIntoViewIfNeeded();
    await expect(reasonsCell).toHaveText('—');
    await testInfo.attach('what-to-do-nothing-blocked-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
