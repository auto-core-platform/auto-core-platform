import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };
import deErrors from '../../../locales/de/errors.json' with { type: 'json' };
import { createMockFinanceSettings, createMockLegalEntity } from './utils/mock-factories';

/** AUT-2948: credit note number series per legal entity on /settings/finance. */

const SOUTH = createMockLegalEntity({ id: 'le-south', name: 'Autohaus Süd GmbH' });
const LABEL = deSettings.finance.invoicing.creditNotePrefix;
const PREVIEW = 'credit-note-number-preview';

/** Collects console/page errors and 4xx/5xx responses, except the intended 409. */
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

async function openFinanceSettings(page: Page, options: { rejectWith?: string } = {}) {
  let settings = {
    ...createMockFinanceSettings({
      legal_entity_id: SOUTH.id,
      invoice_prefix: 'AS-{YYYY}-',
      next_invoice_number: 2,
      credit_note_prefix: 'CN2-{YYYY}-',
      next_credit_note_number: 1,
      next_credit_note_number_without_year: 1,
    }),
    legal_entities: [{ id: SOUTH.id, name: SOUTH.name }],
  };
  const patches: unknown[] = [];
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
  }
  await page.clock.setFixedTime(new Date('2026-12-06T10:00:00'));
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { credit_note_prefix?: string };
      patches.push(body);
      if (options.rejectWith) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 409, code: options.rejectWith, message: 'rejected' }),
        });
        return;
      }
      settings = { ...settings, ...body };
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(settings) });
  });
  await new AutoCorePage(page, 'Settings').navigate('/settings/finance');
  await expect(page.getByLabel(LABEL)).toHaveValue('CN2-{YYYY}-');
  return patches;
}

for (const width of [1280, 375]) {
  test.describe(`Credit note series settings (AUT-2948) ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('WHEN a prefix is typed THEN the next number is previewed and saving sends only that prefix', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      const patches = await openFinanceSettings(page);
      await expect(page.getByTestId(PREVIEW)).toHaveText('Nächste Gutschrift: CN2-2026-0001');

      await page.getByLabel(LABEL).fill('GS-{YYYY}-');
      await expect(page.getByTestId(PREVIEW)).toHaveText('Nächste Gutschrift: GS-2026-0001');
      await expect.poll(async () => Math.round((await page.getByLabel(LABEL).boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
      await page.getByRole('button', { name: deSettings.finance.saveChanges }).click();

      await expect(page.getByText(deSettings.finance.toast.updated)).toBeVisible();
      expect(patches).toEqual([{ credit_note_prefix: 'GS-{YYYY}-' }]);
      expect(problems).toEqual([]);
      await testInfo.attach(`credit-note-series-saved-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    });

    test('WHEN the prefix is already in use THEN the field says so', async ({ page }, testInfo) => {
      await openFinanceSettings(page, { rejectWith: 'CREDIT_NOTE_PREFIX_IN_USE' });

      await page.getByLabel(LABEL).fill('CN-{YYYY}-');
      await page.getByRole('button', { name: deSettings.finance.saveChanges }).click();

      await expect(page.getByRole('alert').filter({ hasText: deErrors.codes.CREDIT_NOTE_PREFIX_IN_USE })).toBeVisible();
      await expect(page.getByLabel(LABEL)).toHaveAttribute('aria-invalid', 'true');
      await testInfo.attach(`credit-note-series-in-use-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    });

    test('WHEN the prefix is empty THEN nothing is saved and there is no preview', async ({ page }, testInfo) => {
      const patches = await openFinanceSettings(page);

      await page.getByLabel(LABEL).fill('');
      await page.getByRole('button', { name: deSettings.finance.saveChanges }).click();

      await expect(page.getByRole('alert').filter({ hasText: deSettings.finance.invoicing.prefixEmpty })).toBeVisible();
      await expect(page.getByTestId(PREVIEW)).toBeHidden();
      expect(patches).toEqual([]);
      await testInfo.attach(`credit-note-series-empty-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    });
  });
}
