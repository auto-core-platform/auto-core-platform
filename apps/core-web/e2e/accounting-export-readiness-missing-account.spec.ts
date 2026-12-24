import { test, expect, type Locator, type Page } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';

const READINESS_URL = '/finance/accounting-export-readiness';
const WHAT_TO_DO = 'Ohne Konto: Position 2 „Sonderleistung“. „Konto nachtragen“ wählen, Konto prüfen und speichern.';

type Options = { suggestion?: string | null; saveStatus?: number; lines?: boolean; locale?: 'de' | 'en' };

/** Readiness with one invoice whose second line has no account, plus the backfill endpoints. */
async function openMissingAccount(page: Page, url = READINESS_URL, options: Options = {}) {
  const { suggestion = '8400', saveStatus = 200, lines = true, locale } = options;
  const errors = await mockAccountingReadinessPage(page, [], locale ? { session: { role: 'ACCOUNTING', locale } } : {});
  const saved: unknown[] = [];
  const line = { itemId: 'item-2', lineNumber: 2, description: 'Sonderleistung' };

  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/accounting-export-readiness(\?.*)?$/), (route) => {
    const blocked = saved.length === 0;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        legalEntityId: 'le-1',
        dateFrom: '2026-12-01',
        dateTo: '2026-12-31',
        periodClosed: true,
        lockDate: null,
        fiscalYearStartMonth: 1,
        exportProfile: { configured: true, canGenerate: true, gaps: [] },
        summary: {
          documentCount: 1,
          exportableCount: blocked ? 0 : 1,
          blockedCount: blocked ? 1 : 0,
          exportableGross: '0.00',
          blockedGross: '0.00',
          documentKinds: [],
          reasons: blocked ? [{ code: 'ACCOUNTING_MAPPING_INCOMPLETE', documentCount: 1 }] : [],
        },
        tenantWideBlockers: [],
        data: [
          {
            id: 'inv-77',
            kind: 'INVOICE',
            number: 'RE-2026-0077',
            date: '2026-12-02',
            site: null,
            partyName: null,
            grossTotal: '114.00',
            status: blocked ? 'BLOCKED' : 'EXPORTABLE',
            blockers: blocked ? [{ code: 'ACCOUNTING_MAPPING_INCOMPLETE', message: 'x', lines: [line] }] : [],
            href: '/sales/invoices/inv-77',
          },
        ],
        meta: { total: 1, page: 1, limit: 25, pageCount: 1 },
      }),
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher(/\/missing-allocations$/), (route, request) => {
    const missing = {
      debtorAccountConfigured: true,
      lines: lines ? [{ ...line, taxRate: '20.00', suggestedRevenueAccount: suggestion }] : [],
    };
    if (request.method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(saved.length ? { ...missing, lines: [] } : missing) });
    }
    if (saveStatus !== 200) {
      return route.fulfill({
        status: saveStatus,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'ACCOUNTING_ALLOCATION_NOT_MISSING', message: 'A line already has an account.' }),
      });
    }
    saved.push(request.postDataJSON());
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...missing, lines: [] }) });
  });

  await page.goto(url);
  return { ...errors, saved };
}

const row = (page: Page) => page.getByRole('row', { name: /RE-2026-0077/ });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Konto nachtragen: RE-2026-0077' });

test.describe('Accounting export readiness: add a missing account (AUT-2899)', () => {
  test('WHEN an invoice line has no account THEN the text names the position and adding the suggestion unblocks it', async ({ page }, testInfo) => {
    const { saved, consoleErrors, failedResponses } = await openMissingAccount(page);

    await row(page).getByText('Was tun?').click();
    await expect(row(page).getByText(WHAT_TO_DO)).toBeVisible();
    await row(page).getByRole('button', { name: 'Konto nachtragen' }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await testInfo.attach('missing-account-what-to-do-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await row(page).getByRole('button', { name: 'Konto nachtragen' }).click();
    await expect(dialog(page).getByLabel('Erlöskonto')).toHaveValue('8400');
    await expect(dialog(page).getByText('Position 2 „Sonderleistung“')).toBeVisible();
    await expect(page).toHaveURL(/accounting-export-readiness/);
    await testInfo.attach('missing-account-dialog-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await dialog(page).getByRole('button', { name: 'Konto nachtragen' }).click();
    await expect(page.getByText('Konto nachgetragen')).toBeVisible();
    await expect(row(page).getByText('Was tun?')).toHaveCount(0);
    expect(saved).toEqual([{ lines: [{ itemId: 'item-2', revenueAccount: '8400' }] }]);
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
    await testInfo.attach('missing-account-saved-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the profile suggests nothing and saving is refused THEN the reason and the error show', async ({ page }, testInfo) => {
    await openMissingAccount(page, READINESS_URL, { suggestion: null, saveStatus: 409 });
    await row(page).getByRole('button', { name: 'Konto nachtragen' }).click();

    const submit = dialog(page).getByRole('button', { name: 'Konto nachtragen' });
    await expect(submit).toBeDisabled();
    await expect(dialog(page).getByText('Erlöskonto je Position eingeben (1–9 Ziffern)')).toBeVisible();
    await testInfo.attach('missing-account-no-suggestion-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await dialog(page).getByLabel('Erlöskonto').fill('8401');
    await submit.click();
    await expect(dialog(page).getByRole('alert')).toContainText('Diese Position hat bereits ein Konto.');
    await testInfo.attach('missing-account-refused-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN no line is missing an account any more THEN the dialog says so', async ({ page }, testInfo) => {
    await openMissingAccount(page, READINESS_URL, { lines: false });
    await row(page).getByRole('button', { name: 'Konto nachtragen' }).click();
    await expect(dialog(page).getByText('Alle Positionen haben bereits ein Konto.')).toBeVisible();
    await testInfo.attach('missing-account-empty-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN opened from the Cmd+K link THEN the dialog of the first such invoice opens', async ({ page }, testInfo) => {
    await openMissingAccount(page, `${READINESS_URL}?action=accountingExportReadiness.backfillAccount`);
    await expect(dialog(page)).toBeVisible();
    await expect(page).not.toHaveURL(/action=/);
    await testInfo.attach('missing-account-from-link-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the UI is English THEN the text names the item in English', async ({ page }, testInfo) => {
    await openMissingAccount(page, READINESS_URL, { locale: 'en' });
    await row(page).getByText('What to do?').click();
    await expect(
      row(page).getByText('No account: item 2 “Sonderleistung”. Choose “Add account”, check the account and save.'),
    ).toBeVisible();
    await row(page).getByRole('button', { name: 'Add account' }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await testInfo.attach('missing-account-what-to-do-en-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test.describe('phone', () => {
    test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

    test('WHEN opened at 375px THEN button and dialog fit with 44px targets', async ({ page }, testInfo) => {
      await openMissingAccount(page);
      const heightOf = (target: Locator) => async () => Math.round((await target.boundingBox())?.height ?? 0);
      const open = page.getByRole('button', { name: 'Konto nachtragen' });
      await expect.poll(heightOf(open)).toBeGreaterThanOrEqual(44);
      await open.tap();

      const input = dialog(page).getByLabel('Erlöskonto');
      const submit = dialog(page).getByRole('button', { name: 'Konto nachtragen' });
      for (const target of [input, submit, dialog(page).getByRole('button', { name: 'Abbrechen' })]) {
        await expect.poll(heightOf(target)).toBeGreaterThanOrEqual(44);
      }
      await expect
        .poll(async () => {
          const box = await dialog(page).boundingBox();
          return box !== null && box.x >= 0 && box.x + box.width <= 375;
        })
        .toBe(true);
      await testInfo.attach('missing-account-dialog-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
});
