import { expect, test } from '@playwright/test';
import { DE_COMMON } from './helpers/de-common';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { AutoCorePage } from './pom/AutoCorePage';
import { expectNoCriticalA11yViolations } from './utils/a11y';
import { createMockCustomer, createMockListResponse } from './utils/mock-factories';
const ADD_NAME = DE_COMMON.dashboard.addToDashboard;
const ADD_TOOLTIP = DE_COMMON.dashboard.addToDashboardHint;

test.describe('List view actions: labels and tooltips (AUT-488)', () => {
  test.beforeEach(async ({ page }) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([
            createMockCustomer({
              id: 'cust-klaus',
              first_name: 'Klaus',
              last_name: 'Kombi',
              email: 'klaus@logistik.at',
            }),
          ]),
        ),
      });
    });
  });

  test('list toolbar passes the critical accessibility scan with a tooltip open', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
    await corePage.navigate('/customers?search=klaus');

    await page.getByRole('button', { name: ADD_NAME, exact: true }).focus();
    await expect(page.getByRole('tooltip')).toHaveText(ADD_TOOLTIP);

    await expectNoCriticalA11yViolations(page);
  });
});
