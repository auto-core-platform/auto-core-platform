import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';
import { createMockAccountingProfile, createMockLegalEntity } from './utils/mock-factories';

const IBAN_SECOND = 'AT022050302101023600';
const copy = DE_SETTINGS.legalEntities.bankAccounts;
const ibanLabel = DE_SETTINGS.legalEntities.seller.fields.iban;

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
});

async function mockSettings(page: Page, options: { conflict: boolean }) {
  const entity = createMockLegalEntity();
  const accounts: { id: string; iban: string; label: string | null }[] = [];
  const posts: unknown[] = [];

  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.request().method() === 'GET' ? route.fulfill(json([entity])) : route.continue(),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}`), (route) =>
    route.continue(),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/accounting-profile`), (route) =>
    route.fulfill(json(createMockAccountingProfile({ legal_entity_id: entity.id, tenant_id: entity.tenant_id }))),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/bank-accounts`), (route) => {
    if (route.request().method() === 'GET') return route.fulfill(json(accounts));
    posts.push(route.request().postDataJSON());
    if (options.conflict) {
      return route.fulfill(
        json({ code: 'LEGAL_ENTITY_IBAN_IN_USE', message: 'in use', field: 'iban' }, 409),
      );
    }
    const created = { id: 'acc-1', iban: IBAN_SECOND, label: 'Sparkasse' };
    accounts.push(created);
    return route.fulfill(json(created));
  });
  return { posts };
}

test.describe('Legal entity bank accounts (AUT-2922)', () => {
  test('WHEN a second account is added THEN it is listed next to the main IBAN field', async ({
    page,
  }, testInfo) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    const { posts } = await mockSettings(page, { conflict: false });
    await new AutoCorePage(page, 'Legal Entity').navigate('/settings/legal-entities');

    const section = page.getByTestId('legal-entity-bank-accounts');
    await expect(section.getByText(copy.empty)).toBeVisible();
    await expect(section.getByRole('button', { name: copy.add })).toBeDisabled();
    await expect(section.getByTestId('disabled-reason')).toHaveText(copy.reasonIban);

    await section.getByLabel(ibanLabel).fill(IBAN_SECOND);
    await section.getByLabel(copy.label).fill('Sparkasse');
    await section.getByRole('button', { name: copy.add }).click();

    await expect(section.getByText(IBAN_SECOND)).toBeVisible();
    await expect(section.getByText('Sparkasse')).toBeVisible();
    expect(posts).toEqual([{ iban: IBAN_SECOND, label: 'Sparkasse' }]);
    await section.scrollIntoViewIfNeeded();
    await testInfo.attach('legal-entity-second-account-added-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });

  test('WHEN the IBAN belongs to another legal entity THEN the conflict shows at save time', async ({
    page,
  }, testInfo) => {
    await mockSettings(page, { conflict: true });
    await new AutoCorePage(page, 'Legal Entity').navigate('/settings/legal-entities');

    const section = page.getByTestId('legal-entity-bank-accounts');
    await section.getByLabel(ibanLabel).fill(IBAN_SECOND);
    await section.getByRole('button', { name: copy.add }).click();

    await expect(section.getByRole('alert')).toContainText('Diese IBAN gehört bereits zu einem Rechtsträger');
    await expect(section.getByLabel(ibanLabel)).toHaveValue(IBAN_SECOND);

    await page.setViewportSize({ width: 375, height: 812 });
    await section.scrollIntoViewIfNeeded();
    const button = await section.getByRole('button', { name: copy.add }).boundingBox();
    expect(button?.height ?? 0).toBeGreaterThanOrEqual(44);
    await testInfo.attach('legal-entity-second-account-conflict-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
