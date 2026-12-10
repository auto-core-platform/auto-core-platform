import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_COMMON, DE_SETTINGS } from './helpers/de-settings';
import { mockCommonSettingsApi } from './utils/settings-api-mocks';
import { createMockAccountingProfile, createMockLegalEntity, createMockListResponse } from './utils/mock-factories';

const mappings = DE_SETTINGS.legalEntities.profile.mappings;

/** Console errors, page errors and failed legal-entity list and accounting-profile responses of the flow (unmocked branding/shell calls are not part of it). */
function trackFlowErrors(page: Page): string[] {
  const errors: string[] = [];
  const isFlowUrl = (url: string) => /\/api\/legal-entities(\/[^/]+\/accounting-profile)?$/.test(new URL(url).pathname);
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const isNoise = message.text().startsWith('Failed to load resource') && !isFlowUrl(message.location().url);
    if (!isNoise) errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && isFlowUrl(response.url())) errors.push(`${response.status()} ${response.url()}`);
  });
  return errors;
}

const category = (key: string, label: string, suggestedRevenueAccount: string | null) => ({
  key,
  label,
  taxMode: 'STANDARD' as const,
  taxRate: '20.00',
  suggestedRevenueAccount,
});

test.describe('Accounting profile revenue account suggestions', () => {
  test('WHEN suggestions are applied THEN empty fields are filled, saved and the missing rows are named', async ({
    page,
  }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Legal Entity');
    const entity = createMockLegalEntity();
    let profile = createMockAccountingProfile({
      legal_entity_id: entity.id,
      tenant_id: entity.tenant_id,
      required_source_categories: [
        category('revenue_group:1', 'Teile', '4000'),
        category('revenue_group:2', 'Reifen', '4099'),
        category('labor', 'Arbeit', null),
      ],
    });
    const errors = trackFlowErrors(page);
    const patches: Array<Record<string, unknown>> = [];

    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([entity]) });
        return;
      }
      await route.continue();
    });
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/accounting-profile`),
      async (route) => {
        if (route.request().method() === 'PATCH') {
          patches.push(route.request().postDataJSON() as Record<string, unknown>);
          profile = { ...profile, version: profile.version + 1 };
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(profile) });
      },
    );

    await mockCommonSettingsApi(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([])),
      }),
    );
    await corePage.navigate(`/settings/finance?legalEntityId=${entity.id}`);
    await page.getByRole('tab', { name: DE_SETTINGS.finance.subTabs.accountingExport }).click();

    await expect(page.getByText(/Ohne Erlöskonto \(3\): Teile, Reifen, Arbeit/)).toBeVisible();
    await expect(page.getByLabel(mappings.revenueAccount).first()).toBeVisible();
    await testInfo.attach('revenue-suggestions-missing-rows-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    await page.getByRole('button', { name: mappings.applySuggested }).click();
    await expect(page.getByLabel(mappings.revenueAccount).first()).toHaveValue('4000');
    await expect(page.getByLabel(mappings.revenueAccount).nth(1)).toHaveValue('4099');
    await expect(page.getByText(/Ohne Erlöskonto \(1\): Arbeit/)).toBeVisible();
    await expect(page.getByText(DE_COMMON.documentSave.saved)).toBeVisible({ timeout: 5000 });
    expect(JSON.stringify(patches.at(-1)?.mappingRules)).toContain('4099');
    await testInfo.attach('revenue-suggestions-applied-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    const applyButton = page.getByRole('button', { name: mappings.applySuggested });
    await applyButton.scrollIntoViewIfNeeded();
    await expect(applyButton).toBeDisabled();
    expect((await applyButton.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await testInfo.attach('revenue-suggestions-applied-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(errors).toEqual([]);
  });
});
