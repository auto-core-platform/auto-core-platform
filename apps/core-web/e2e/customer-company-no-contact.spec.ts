import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockCustomerDetailResponse } from './utils/mock-factories';
import { mockCursorList } from './utils/cursor-list-mock';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents';

/** AUT-2994: a company without a contact person is named once, and the record offers to add the person. */

const CUSTOMER_ID = 'cust-company-001';
const COMPANY = 'Taxi Muster KG';
const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
] as const;

async function mockCompany(page: Page) {
  const names = { type: 'COMPANY' as const, company_name: COMPANY, first_name: '', last_name: '' };
  let detail: Record<string, unknown> = { ...createMockCustomerDetailResponse({ id: CUSTOMER_ID }), ...names };
  const patches: Record<string, unknown>[] = [];
  await mockNoLegacyDocuments(page);
  await mockCursorList(page, { path: '/api/customers', rows: [createMockCustomer({ id: CUSTOMER_ID, ...names })] });
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      patches.push(body);
      detail = { ...detail, ...body };
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) });
  });
  return patches;
}

for (const viewport of VIEWPORTS) {
  test.describe(`Company without a contact person at ${viewport.name}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test('the list names the company exactly once', async ({ page }, testInfo) => {
      await mockCompany(page);
      await page.goto('/customers');

      const rows = page.locator('[data-table-row="true"]').filter({ visible: true });
      await expect(rows).toHaveCount(1);
      await expect(rows.getByText(COMPANY).filter({ visible: true })).toHaveCount(1);
      await expect(page.getByText(`${COMPANY} ${COMPANY}`)).toHaveCount(0);
      await testInfo.attach(`customer-list-company-no-contact-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('the record says there is no contact person and saves one that is added', async ({ page }, testInfo) => {
      const patches = await mockCompany(page);
      await page.goto(`/customers/${CUSTOMER_ID}`);

      await expect(page.getByRole('heading', { level: 1 })).toHaveText(COMPANY);
      const card = page.getByTestId('customer-contact-card');
      await expect(card.getByText(DE_CUSTOMERS.detail.noContactPerson)).toBeVisible();
      const add = card.getByRole('button', { name: DE_CUSTOMERS.detail.addContactPerson, exact: true });
      await expect.poll(async () => Math.round((await add.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
      await add.scrollIntoViewIfNeeded();
      await testInfo.attach(`customer-company-no-contact-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await add.click();
      await card.getByRole('button', { name: DE_CUSTOMERS.detail.empty.firstName }).click();
      const first = card.getByLabel(DE_CUSTOMERS.detail.aria.contactFirstName);
      await first.fill('Eva');
      await first.press('Enter');

      await expect(card.getByRole('button', { name: 'Eva', exact: true })).toBeVisible();
      expect(patches).toEqual([{ first_name: 'Eva' }]);
      await testInfo.attach(`customer-company-contact-added-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
