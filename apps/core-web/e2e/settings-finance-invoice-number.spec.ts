import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';
import deErrors from '../../../locales/de/errors.json' with { type: 'json' };
import { createMockFinanceSettings } from './utils/mock-factories';

/** AUT-1652: invoice number circle on /settings/finance. */

const TOO_LOW = {
  statusCode: 409,
  code: 'INVOICE_NEXT_NUMBER_TOO_LOW',
  message: 'next_invoice_number (5) must be greater than the highest issued invoice number (10) for 2026.',
  highestIssued: '10',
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

async function openFinanceSettings(page: Page, patchPayloads: unknown[]) {
  const settings = createMockFinanceSettings({ invoice_prefix: 'RE-{YYYY}-', next_invoice_number: 11 });
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
  }
  await page.clock.setFixedTime(new Date('2026-12-06T10:00:00'));
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
    if (route.request().method() === 'PATCH') {
      patchPayloads.push(route.request().postDataJSON());
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify(TOO_LOW) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(settings) });
  });
  await new AutoCorePage(page, 'Settings').navigate('/settings/finance');
  await expect(page.getByLabel(DE_SETTINGS.finance.invoicing.prefix)).toHaveValue('RE-{YYYY}-');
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
  });
}
