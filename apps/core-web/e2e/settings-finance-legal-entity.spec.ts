import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';
import { createMockFinanceSettings, createMockLegalEntity } from './utils/mock-factories';

/** AUT-1651: number series and lock date per legal entity on /settings/finance. */

const SALES = createMockLegalEntity({ id: 'le-sales', name: 'Verkauf GmbH' });
const WORKSHOP = createMockLegalEntity({ id: 'le-workshop', name: 'Werkstatt GmbH' });

const SETTINGS_BY_ENTITY = {
  [SALES.id]: createMockFinanceSettings({
    legal_entity_id: SALES.id,
    invoice_prefix: 'RE-{YYYY}-',
    next_invoice_number: 11,
    lock_date: '2026-10-31T00:00:00.000Z',
  }),
  [WORKSHOP.id]: createMockFinanceSettings({
    legal_entity_id: WORKSHOP.id,
    invoice_prefix: 'RE2-{YYYY}-',
    next_invoice_number: 4,
    lock_date: null,
  }),
};

type Seen = { gets: Array<string | null>; patches: Array<{ entity: string | null; payload: unknown }> };

async function openFinanceSettings(page: Page, options: { prefixClash?: boolean; entities: Array<typeof SALES> }) {
  const seen: Seen = { gets: [], patches: [] };
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
  }
  await page.clock.setFixedTime(new Date('2026-12-06T10:00:00'));
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
    const entity = new URL(route.request().url()).searchParams.get('legal_entity_id');
    if (route.request().method() === 'PATCH') {
      seen.patches.push({ entity, payload: route.request().postDataJSON() });
      if (options.prefixClash) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 409,
            code: 'INVOICE_PREFIX_IN_USE',
            message: 'Another legal entity already uses this invoice prefix.',
          }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...SETTINGS_BY_ENTITY[entity ?? SALES.id], legal_entities: options.entities.map(({ id, name }) => ({ id, name })) }) });
      return;
    }
    seen.gets.push(entity);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...SETTINGS_BY_ENTITY[entity ?? SALES.id], legal_entities: options.entities.map(({ id, name }) => ({ id, name })) }),
    });
  });
  await new AutoCorePage(page, 'Settings').navigate('/settings/finance');
  await expect(page.getByLabel(DE_SETTINGS.finance.invoicing.prefix)).toBeVisible();
  return seen;
}

for (const width of [1280, 375]) {
  test.describe(`Finance settings per legal entity (AUT-1651) ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('two legal entities: each shows its own number series and lock date', async ({ page }, testInfo) => {
      const seen = await openFinanceSettings(page, { entities: [SALES, WORKSHOP] });

      const picker = page.getByTestId('finance-legal-entity-select');
      await expect(picker).toHaveText('Verkauf GmbH');
      await expect(page.getByLabel(DE_SETTINGS.finance.invoicing.prefix)).toHaveValue('RE-{YYYY}-');
      await expect(page.getByTestId('invoice-number-preview')).toHaveText('Nächste Rechnung: RE-2026-0011');
      const lockDate = page.getByRole('textbox', { name: DE_SETTINGS.finance.fiscal.lockDate });
      await expect(lockDate).toHaveValue('31.10.2026');
      await testInfo.attach(`finance-legal-entity-sales-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      await picker.click();
      await page.getByRole('option', { name: 'Werkstatt GmbH' }).click();

      await expect(picker).toHaveText('Werkstatt GmbH');
      await expect(page.getByLabel(DE_SETTINGS.finance.invoicing.prefix)).toHaveValue('RE2-{YYYY}-');
      await expect(page.getByTestId('invoice-number-preview')).toHaveText('Nächste Rechnung: RE2-2026-0004');
      await expect(lockDate).toHaveValue('');
      expect(seen.gets).toEqual([null, WORKSHOP.id]);
      await testInfo.attach(`finance-legal-entity-workshop-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    });

    test('saving sends the settings of the chosen legal entity only', async ({ page }) => {
      const seen = await openFinanceSettings(page, { entities: [SALES, WORKSHOP] });

      await page.getByTestId('finance-legal-entity-select').click();
      await page.getByRole('option', { name: 'Werkstatt GmbH' }).click();
      await expect(page.getByLabel(DE_SETTINGS.finance.invoicing.prefix)).toHaveValue('RE2-{YYYY}-');
      await page.getByLabel(DE_SETTINGS.finance.invoicing.nextNumber).fill('9');
      await page.getByRole('button', { name: DE_SETTINGS.finance.saveChanges }).click();

      await expect.poll(() => seen.patches.length).toBe(1);
      expect(seen.patches[0]).toEqual({
        entity: WORKSHOP.id,
        payload: { invoice_prefix: 'RE2-{YYYY}-', next_invoice_number: 9 },
      });
    });

    test('a prefix already used by the other legal entity is rejected at the field', async ({ page }, testInfo) => {
      await openFinanceSettings(page, { entities: [SALES, WORKSHOP], prefixClash: true });

      await page.getByLabel(DE_SETTINGS.finance.invoicing.prefix).fill('RE2-{YYYY}-');
      await page.getByRole('button', { name: DE_SETTINGS.finance.saveChanges }).click();

      const fieldError = page.getByRole('alert').filter({ hasText: 'nutzt bereits ein anderer Rechtsträger' });
      await expect(fieldError).toBeVisible();
      await expect(page.getByLabel(DE_SETTINGS.finance.invoicing.prefix)).toHaveAttribute('aria-invalid', 'true');
      await testInfo.attach(`finance-prefix-in-use-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    });

    test('one legal entity: no picker and the series as before', async ({ page }, testInfo) => {
      await openFinanceSettings(page, { entities: [SALES] });

      await expect(page.getByTestId('finance-legal-entity-select')).toBeHidden();
      await expect(page.getByLabel(DE_SETTINGS.finance.invoicing.prefix)).toHaveValue('RE-{YYYY}-');
      await expect(page.getByTestId('invoice-number-preview')).toHaveText('Nächste Rechnung: RE-2026-0011');
      await testInfo.attach(`finance-single-legal-entity-no-picker-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    });
  });
}
