import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };
import deErrors from '../../../locales/de/errors.json' with { type: 'json' };
import { createMockFinanceSettings } from './utils/mock-factories';

/** AUT-1652: invoice number circle on /settings/finance. */

const TOO_LOW = {
  statusCode: 409,
  code: 'INVOICE_NEXT_NUMBER_TOO_LOW',
  message: 'next_invoice_number (5) must be greater than the highest issued invoice number (10) for 2026.',
  highestIssued: '10',
};

const TAKEN = {
  statusCode: 409,
  code: 'INVOICE_NUMBER_ALREADY_USED',
  message: 'Invoice number RE-2026-0001 is already used. Free from 79.',
  takenNumber: 'RE-2026-0001',
  nextFreeNumber: '79',
};

/** Collects console/page errors, failed requests and 4xx/5xx responses, except the intended 409. */
function watchForErrors(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !/status of 409/.test(message.text())) problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && response.status() !== 409) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

/** The prefix and next-number inputs stay on one line when a field message appears. */
async function expectInputsAligned(page: Page) {
  const prefix = await page.getByLabel(DE_SETTINGS.finance.invoicing.prefix).boundingBox();
  const next = await page.getByLabel(DE_SETTINGS.finance.invoicing.nextNumber).boundingBox();
  expect(Math.abs((prefix?.y ?? 0) - (next?.y ?? 99))).toBeLessThan(1);
}

type OpenOptions = {
  now?: string;
  settings?: Parameters<typeof createMockFinanceSettings>[0];
  /** PATCH answer: the intended 409 unless a test needs the saved settings back. */
  patchOk?: boolean;
  /** Body of that 409. */
  patchError?: Record<string, unknown>;
};

async function openFinanceSettings(page: Page, patchPayloads: unknown[], options: OpenOptions = {}) {
  let settings = createMockFinanceSettings({
    invoice_prefix: 'RE-{YYYY}-',
    next_invoice_number: 11,
    ...options.settings,
  });
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
  }
  await page.clock.setFixedTime(new Date(options.now ?? '2026-12-06T10:00:00'));
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as {
        lock_date?: string;
        invoice_prefix?: string;
        next_invoice_number?: number;
      };
      patchPayloads.push(body);
      if (options.patchOk) {
        settings = { ...settings, ...body, ...(body.lock_date && { lock_date: `${body.lock_date}T00:00:00.000Z` }) };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(settings) });
        return;
      }
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify(options.patchError ?? TOO_LOW) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(settings) });
  });
  await new AutoCorePage(page, 'Settings').navigate('/settings/finance');
  await expect(page.getByLabel(DE_SETTINGS.finance.invoicing.prefix)).toHaveValue(settings.invoice_prefix);
}

for (const width of [1280, 375]) {
  test.describe(`Invoice number circle (AUT-1652) ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('too low next number shows the highest issued number at the field', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      const patchPayloads: unknown[] = [];
      await openFinanceSettings(page, patchPayloads);

      const nextNumber = page.getByLabel(DE_SETTINGS.finance.invoicing.nextNumber);
      await nextNumber.fill('5');
      await page.getByRole('button', { name: DE_SETTINGS.finance.saveChanges }).click();

      const fieldError = page.getByRole('alert').filter({ hasText: '(10)' });
      await expect(fieldError).toHaveText(deErrors.codes.INVOICE_NEXT_NUMBER_TOO_LOW.replace('{{highestIssued}}', '10'));
      await expect(nextNumber).toHaveAttribute('aria-invalid', 'true');
      expect(patchPayloads).toHaveLength(1);
      await expect(page.getByTestId('invoice-number-preview')).toBeHidden();
      await expectInputsAligned(page);
      await testInfo.attach(`finance-next-number-too-low-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      await nextNumber.fill('11');
      await expect(fieldError).toBeHidden();
      expect(problems).toEqual([]);
    });

    test('AUT-3468: a prefix hitting issued numbers is rejected and names the next free number', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      const patchPayloads: unknown[] = [];
      await openFinanceSettings(page, patchPayloads, { patchError: TAKEN });

      const prefix = page.getByLabel(DE_SETTINGS.finance.invoicing.prefix);
      const nextNumber = page.getByLabel(DE_SETTINGS.finance.invoicing.nextNumber);
      await prefix.fill('RE-2026-');
      await nextNumber.fill('1');
      await page.getByRole('button', { name: DE_SETTINGS.finance.saveChanges }).click();

      const fieldError = page.getByRole('alert').filter({ hasText: 'RE-2026-0001' });
      await expect(fieldError).toHaveText(
        deErrors.codes.INVOICE_NUMBER_ALREADY_USED.replace('{{takenNumber}}', 'RE-2026-0001').replace('{{nextFreeNumber}}', '79'),
      );
      await expect(nextNumber).toHaveAttribute('aria-invalid', 'true');
      expect(patchPayloads).toEqual([{ invoice_prefix: 'RE-2026-', next_invoice_number: 1 }]);
      await testInfo.attach(`finance-invoice-number-taken-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      // Editing the prefix drops the message, it belonged to the old series.
      await prefix.fill('RE-{YYYY}-');
      await expect(fieldError).toBeHidden();
      expect(problems).toEqual([]);
    });

    test('AUT-3468: changing only the prefix sends the shown free number and saves', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      const patchPayloads: unknown[] = [];
      await openFinanceSettings(page, patchPayloads, { settings: { next_invoice_number: 79 }, patchOk: true });

      const prefix = page.getByLabel(DE_SETTINGS.finance.invoicing.prefix);
      await prefix.fill('RE-2026-');
      await expect(page.getByTestId('invoice-number-preview')).toHaveText('Nächste Rechnung: RE-2026-0079');
      await page.getByRole('button', { name: DE_SETTINGS.finance.saveChanges }).click();

      await expect(page.getByText(deSettings.finance.toast.updated)).toBeVisible();
      expect(patchPayloads).toEqual([{ invoice_prefix: 'RE-2026-', next_invoice_number: 79 }]);
      await expect(prefix).toHaveValue('RE-2026-');
      await testInfo.attach(`finance-prefix-only-saved-de-${width}`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });

    test('empty prefix is rejected at the field and not saved', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      const patchPayloads: unknown[] = [];
      await openFinanceSettings(page, patchPayloads);

      await page.getByLabel(DE_SETTINGS.finance.invoicing.prefix).fill('');
      await page.getByRole('button', { name: DE_SETTINGS.finance.saveChanges }).click();

      await expect(page.getByRole('alert').filter({ hasText: DE_SETTINGS.finance.invoicing.prefixEmpty })).toBeVisible();
      await expect(page.getByTestId('invoice-number-preview')).toBeHidden();
      await expectInputsAligned(page);
      expect(patchPayloads).toHaveLength(0);
      await testInfo.attach(`finance-prefix-empty-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });

    test('preview shows the next invoice number and follows typing', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await openFinanceSettings(page, []);

      const preview = page.getByTestId('invoice-number-preview');
      await expect(preview).toHaveText('Nächste Rechnung: RE-2026-0011');
      await page.getByLabel(DE_SETTINGS.finance.invoicing.nextNumber).fill('42');
      await page.getByLabel(DE_SETTINGS.finance.invoicing.prefix).fill('AR-');
      await expect(preview).toHaveText('Nächste Rechnung: AR-0042');
      await testInfo.attach(`finance-invoice-preview-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });

    test('new year: preview starts at RE-2027-0001 although the old year ended at 77', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await openFinanceSettings(page, [], {
        now: '2027-01-05T10:00:00',
        settings: { next_invoice_number: 1, lock_date: null },
      });

      await expect(page.getByTestId('invoice-number-preview')).toHaveText('Nächste Rechnung: RE-2027-0001');
      await testInfo.attach(`finance-new-year-preview-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });

    test('new year: saving only the lock date sends nothing else and keeps RE-2027-0001', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      const patchPayloads: unknown[] = [];
      await openFinanceSettings(page, patchPayloads, {
        now: '2027-01-05T10:00:00',
        settings: { next_invoice_number: 1, lock_date: null },
        patchOk: true,
      });

      await page.getByRole('textbox', { name: DE_SETTINGS.finance.fiscal.lockDate }).fill('31.12.2026');
      await page.getByRole('button', { name: DE_SETTINGS.finance.saveChanges }).click();
      const dialog = page.getByRole('alertdialog');
      await dialog.getByRole('button', { name: DE_SETTINGS.finance.lockDialog.confirm }).click();
      await expect(dialog).toBeHidden();

      expect(patchPayloads).toEqual([{ lock_date: '2026-12-31' }]);
      await expect(page.getByTestId('invoice-number-preview')).toHaveText('Nächste Rechnung: RE-2027-0001');
      await testInfo.attach(`finance-lock-date-only-saved-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });

    test('jump over 100 numbers is confirmed with old and new number and can be taken back', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      const patchPayloads: unknown[] = [];
      await openFinanceSettings(page, patchPayloads, { settings: { next_invoice_number: 501 }, patchOk: true });

      const nextNumber = page.getByLabel(DE_SETTINGS.finance.invoicing.nextNumber);
      const save = page.getByRole('button', { name: DE_SETTINGS.finance.saveChanges });
      const dialog = page.getByRole('alertdialog');
      await nextNumber.fill('900501');
      await save.click();
      await expect(dialog).toContainText('900000 Nummern werden übersprungen.');
      await expect(dialog).toContainText('Nächste Nummer: 501 → 900501');
      for (const button of await dialog.getByRole('button').all()) {
        expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
      expect(patchPayloads).toHaveLength(0);
      await testInfo.attach(`finance-next-number-jump-confirm-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await dialog.getByRole('button', { name: DE_SETTINGS.finance.jumpDialog.confirm }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId('invoice-number-preview')).toHaveText('Nächste Rechnung: RE-2026-900501');

      await nextNumber.fill('501');
      await save.click();
      await expect(page.getByTestId('invoice-number-preview')).toHaveText('Nächste Rechnung: RE-2026-0501');
      await expect(dialog).toBeHidden();
      expect(patchPayloads).toEqual([
        { invoice_prefix: 'RE-{YYYY}-', next_invoice_number: 900501 },
        { invoice_prefix: 'RE-{YYYY}-', next_invoice_number: 501 },
      ]);
      await testInfo.attach(`finance-next-number-taken-back-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });

    test('next number above the limit is rejected at the field and not saved', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      const patchPayloads: unknown[] = [];
      await openFinanceSettings(page, patchPayloads);

      await page.getByLabel(DE_SETTINGS.finance.invoicing.nextNumber).fill('2147483647');
      await page.getByRole('button', { name: DE_SETTINGS.finance.saveChanges }).click();

      await expect(
        page.getByRole('alert').filter({ hasText: DE_SETTINGS.finance.invoicing.nextNumberTooHigh }),
      ).toBeVisible();
      await expect(page.getByRole('alertdialog')).toBeHidden();
      await expectInputsAligned(page);
      expect(patchPayloads).toHaveLength(0);
      await testInfo.attach(`finance-next-number-too-high-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });
  });
}
