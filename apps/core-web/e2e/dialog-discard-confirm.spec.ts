import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse, createMockListResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { DE_VEHICLES } from './helpers/de-vehicles';
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents';
import commonDe from '../../../locales/de/common.json' with { type: 'json' };

/** AUT-2835: the customer and vehicle dialogs ask before typed input is lost. */

const CUSTOMER_ID = 'cust-discard-001';
const D = commonDe.discardChanges;

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

type Scenario = {
  name: string;
  dialogName: string;
  /** The field typed into and its typed value. */
  field: string;
  value: string;
  open: (page: Page) => Promise<void>;
};

const SCENARIOS: Scenario[] = [
  {
    name: 'customer',
    dialogName: DE_CUSTOMERS.dialog.addTitle,
    field: DE_CUSTOMERS.dialog.firstName,
    value: 'Anna',
    open: async (page) => {
      await mockJson(page, '/api/me/sites', []);
      await mockJson(page, '/api/saved-views', []);
      await mockJson(page, '/api/labor/price-groups', { data: [] });
      await mockJson(page, '/api/parts-price-groups', []);
      await mockJson(page, '/api/customers/capped-count', { count: 0, isCapped: false });
      await mockJson(page, '/api/customers', createMockListResponse([]));
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();
    },
  },
  {
    name: 'vehicle',
    dialogName: DE_VEHICLES.dialog.addTitle,
    field: DE_VEHICLES.dialog.make,
    value: 'Skoda',
    open: async (page) => {
      await mockNoLegacyDocuments(page);
      await mockJson(page, /\/api\/tyre-sets\/by-customer\/.*/, []);
      await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/activity`), {
        data: [],
        meta: { nextCursor: null, hasNextPage: false, limit: 25 },
      });
      await mockJson(page, `/api/customers/${CUSTOMER_ID}`, createMockCustomerDetailResponse({
        id: CUSTOMER_ID,
        first_name: 'Petra',
        last_name: 'Pendler',
        sales_orders: [],
        workshop_orders: [],
        invoices: [],
        vehicles: [],
      }));
      await page.goto(`/customers/${CUSTOMER_ID}`);
      await page.getByRole('button', { name: DE_CUSTOMERS.detail.startService }).click();
    },
  },
];

const CLOSE_PATHS: Record<string, (page: Page, dialog: Locator) => Promise<void>> = {
  escape: (page) => page.keyboard.press('Escape'),
  outside: (page) => page.mouse.click(5, 5),
  close: (_page, dialog) => dialog.getByRole('button', { name: commonDe.actions.close }).click(),
  cancel: (_page, dialog) => dialog.getByRole('button', { name: commonDe.actions.cancel, exact: true }).click(),
};

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

async function openForm(page: Page, scenario: Scenario) {
  await scenario.open(page);
  const dialog = page.getByRole('dialog', { name: scenario.dialogName });
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const scenario of SCENARIOS) {
  test.describe(`Discard confirmation of the ${scenario.name} dialog (AUT-2835)`, () => {
    for (const [path, close] of Object.entries(CLOSE_PATHS)) {
      test(`WHEN an untouched dialog is closed by ${path} THEN it closes without asking`, async ({ page }, testInfo) => {
        const dialog = await openForm(page, scenario);
        await close(page, dialog);
        await expect(dialog).toBeHidden();
        await expect(page.getByRole('alertdialog')).toBeHidden();
        await shot(page, testInfo, `aut2835-${scenario.name}-untouched-${path}-closed-de-1280`);
      });

      test(`WHEN a filled dialog is closed by ${path} THEN it asks and keeps the input`, async ({ page }, testInfo) => {
        const dialog = await openForm(page, scenario);
        const field = dialog.getByLabel(scenario.field);
        await field.fill(scenario.value);
        await close(page, dialog);

        const confirm = page.getByRole('alertdialog', { name: D.title });
        await expect(confirm).toBeVisible();
        await expect(confirm.getByRole('button', { name: D.keep })).toBeFocused();
        await shot(page, testInfo, `aut2835-${scenario.name}-filled-${path}-question-de-1280`);

        await page.keyboard.press('Escape');
        await expect(confirm).toBeHidden();
        await expect(field).toHaveValue(scenario.value);
        await expect.poll(() => dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
        if (path === 'escape') await expect(field).toBeFocused();
        await shot(page, testInfo, `aut2835-${scenario.name}-filled-${path}-kept-de-1280`);
      });
    }

    test('WHEN the input is discarded THEN the dialog closes and reopens empty', async ({ page }, testInfo) => {
      const dialog = await openForm(page, scenario);
      await dialog.getByLabel(scenario.field).fill(scenario.value);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: D.confirm, exact: true }).click();
      await expect(dialog).toBeHidden();

      // The same page reopens the dialog, so a kept value would show.
      if (scenario.name === 'customer') {
        await page.getByRole('button', { name: DE_CUSTOMERS.list.addCustomer }).first().click();
      } else {
        await page.getByRole('button', { name: DE_CUSTOMERS.detail.startService }).click();
      }
      await expect(dialog.getByLabel(scenario.field)).toHaveValue('');
      await shot(page, testInfo, `aut2835-${scenario.name}-discarded-reopened-empty-de-1280`);
    });

    test('WHEN a typed value is removed again THEN Escape closes without asking', async ({ page }, testInfo) => {
      const dialog = await openForm(page, scenario);
      const field = dialog.getByLabel(scenario.field);
      await field.fill(scenario.value);
      await field.fill('');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await shot(page, testInfo, `aut2835-${scenario.name}-reverted-closed-de-1280`);
    });

    test.describe('phone', () => {
      test.use({ viewport: { width: 375, height: 812 } });

      test('WHEN a filled dialog is closed at 375px THEN the question fits with 44px buttons', async ({ page }, testInfo) => {
        const dialog = await openForm(page, scenario);
        await dialog.getByLabel(scenario.field).fill(scenario.value);
        await CLOSE_PATHS.close(page, dialog);
        const confirm = page.getByRole('alertdialog', { name: D.title });
        for (const name of [D.keep, D.confirm]) {
          const button = confirm.getByRole('button', { name, exact: true });
          await expect(button).toBeInViewport({ ratio: 1 });
          await expect.poll(async () => (await button.boundingBox())!.height).toBeGreaterThanOrEqual(43.9);
        }
        await shot(page, testInfo, `aut2835-${scenario.name}-discard-question-de-375`);
      });
    });
  });
}
