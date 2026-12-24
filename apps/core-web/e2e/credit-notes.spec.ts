import { expectNoCriticalA11yViolations } from "./utils/a11y";
import { test, expect, type Page } from '@playwright/test';
import { mockScopeContextHandshake } from './utils/scope-context-handshake';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockCursorList } from './utils/cursor-list-mock';
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants';
import { formatLocalDateInZone } from '../src/lib/format/timezone';
import enSales from '../../../locales/en/sales.json' with { type: 'json' };
import enFinance from '../../../locales/en/finance.json' with { type: 'json' };
import { DE_COMMON } from './helpers/de-common';
import { DE_SALES } from './helpers/de-sales';
import { DE_FINANCE } from './helpers/de-finance';
import { deErrorCode } from './helpers/de-errors';
import { DE_STATUS } from './helpers/de-enums';
import { trackErrors } from './utils/track-errors';
import { createMockInventoryItem } from './utils/mock-factories';
import { inventoryHistoryPage } from './helpers/inventory-history-page';
import { DE_INVENTORY } from './helpers/de-inventory';
import { pageOverflow } from './utils/phone-layout';
import {
  createMockCreditNote,
  createMockInvoiceCreditContext,
  createMockListResponse,
} from './utils/mock-factories';

const INVOICE_ID = 'invoice-cn-1';
const CREDIT_NOTE_ID = 'credit-note-draft-1';
const INVOICE_ITEM_ID = 'invoice-item-1';

const finalizedInvoice = {
  id: INVOICE_ID,
  invoice_number: 'RE-2026-0042',
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  customer_id: 'customer-1',
  workshop_order_id: null,
  customer: {
    id: 'customer-1',
    type: 'PRIVATE',
    first_name: 'Jane',
    last_name: 'Doe',
    company_name: null,
    email: 'jane@example.com',
    phone: null,
  },
  items: [
    {
      id: INVOICE_ITEM_ID,
      description: 'Oil Filter',
      quantity: '2',
      unit_price: '50',
      tax_rate: '20',
      line_discount_type: null,
      line_discount_value: null,
      line_total: '100',
      revenue_group_name: 'Parts',
    },
  ],
};

/** Mocks the app-shell requests so the error collector only sees problems of the credit-note flow. */
async function mockShellApis(page: Page) {
  await mockScopeContextHandshake(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/settlement`), (route) =>
    route.fulfill({
      json: {
        invoiceId: INVOICE_ID,
        invoiceStatus: 'ISSUED',
        rksvMode: 'REQUIRED_EXTERNAL_KASSE',
        outstanding: '120.00',
        payment: null,
      },
    }),
  );
}

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
function watchForErrors(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

test.describe('Credit notes UI', () => {
  test('AUT-705 opens the existing credit-note form from the current invoice', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: finalizedInvoice }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
      route.fulfill({ json: createMockInvoiceCreditContext() }),
    );
    await page.goto(`/sales/invoices/${INVOICE_ID}`);
    await expect(page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote })).toBeVisible();

    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByText('Aktueller Datensatz')).toBeVisible();
    await page.getByRole('option').and(page.locator('[data-action-id="invoice.createCreditNote"]')).click();

    await expect(page).toHaveURL(/[?&]action=invoice\.createCreditNote/);
    await expect(page.getByRole('dialog').getByLabel(DE_FINANCE.columns.reason)).toBeVisible();
    await testInfo.attach('invoice-credit-note-from-palette', { body: await page.screenshot(), contentType: 'image/png' });
  });

  for (const status of ['DRAFT'] as const) {
    test(`AUT-1338 ${status} credit note shows quantities as 0,25 / 0,75`, async ({ page }, testInfo) => {
      await mockShellApis(page);
      const problems = watchForErrors(page);
      const note = createMockCreditNote({
        id: CREDIT_NOTE_ID,
        originalInvoiceId: INVOICE_ID,
        status,
        creditNumber: null,
        items: [
          { id: 'credit-item-1', originalInvoiceItemId: INVOICE_ITEM_ID, quantity: '0.250', snapshot: null },
        ],
        remainingLines: [
          {
            originalItemId: INVOICE_ITEM_ID,
            remainingQuantity: '0.750',
            remainingNet: '1.00',
            remainingTax: '0.20',
            remainingGross: '1.20',
          },
        ],
      });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
        route.fulfill({ json: note }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
        route.fulfill({ json: finalizedInvoice }),
      );
      await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);

      const main = page.getByRole('main');
      const row = main.getByRole('row').filter({ hasText: '0,75' });
      await expect(row).toBeVisible();
      await expect(main.locator(`#credit-line-quantity-${INVOICE_ITEM_ID}`)).toHaveValue('0,25');
      await expect(main).not.toContainText('0.250');
      await expect(main).not.toContainText('0.750');
      expect(problems).toEqual([]);
      await testInfo.attach(`credit-note-${status.toLowerCase()}-quantities-de-AT`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('AUT-1343 WHEN a draft detail opens THEN heading and browser title name invoice and customer', async ({ page }, testInfo) => {
    await mockShellApis(page);
    const problems = watchForErrors(page);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
      route.fulfill({
        json: createMockCreditNote({ id: CREDIT_NOTE_ID, originalInvoiceId: INVOICE_ID, status: 'DRAFT', creditNumber: null }),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: finalizedInvoice }),
    );
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);

    const expected = 'Entwurf zu RE-2026-0042 · Jane Doe';
    await expect(page.getByRole('heading', { level: 1 })).toContainText(expected);
    await expect(page).toHaveTitle(new RegExp(expected));
    await expect(page.getByRole('main')).not.toContainText(CREDIT_NOTE_ID.slice(0, 8));
    expect(problems).toEqual([]);
    await testInfo.attach('credit-note-draft-title-detail-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  for (const width of [1280, 375]) {
    test(`AUT-2533 WHEN the credit note dialog opens (${width}px) THEN focus is on the required reason`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await mockShellApis(page);
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
        route.fulfill({ json: finalizedInvoice }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
        route.fulfill({ json: createMockInvoiceCreditContext() }),
      );
      await page.goto(`/sales/invoices/${INVOICE_ID}`);
      await page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote }).click();

      const dialog = page.getByRole('dialog');
      await expect(dialog.getByLabel(DE_FINANCE.creditNotes.createDialog.creditDate)).not.toHaveValue('');
      await expect(dialog.getByLabel(DE_FINANCE.columns.reason)).toBeFocused();
      await expect(dialog.getByText(/^Korrektur zu /)).toHaveCount(1);
      await expect(dialog.getByText('Kein Lager-Rücklauf')).toHaveCount(0);
      await testInfo.attach(`aut-2533-credit-note-dialog-focus-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await dialog.getByTestId('credit-note-dialog-hint').click();
      await expect(page.getByText(DE_FINANCE.creditNotes.createDialog.infoText).last()).toBeVisible();
      await testInfo.attach(`aut-2548-credit-note-dialog-one-line-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test(`AUT-2548 WHEN the UI is English and the credit note dialog opens (${width}px) THEN one subtitle line shows and the hint explains`, async ({ page }, testInfo) => {
      await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY);
      await page.setViewportSize({ width, height: 900 });
      await mockShellApis(page);
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
        route.fulfill({ json: finalizedInvoice }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
        route.fulfill({ json: createMockInvoiceCreditContext() }),
      );
      await page.goto(`/sales/invoices/${INVOICE_ID}`);
      await page.getByRole('button', { name: enSales.invoices.detail.creditNote }).click();

      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText(/^Correction for /)).toHaveCount(1);
      await expect(dialog.getByText('No stock return')).toHaveCount(0);
      await dialog.getByTestId('credit-note-dialog-hint').click();
      await expect(page.getByText(enFinance.creditNotes.createDialog.infoText).last()).toBeVisible();
      await testInfo.attach(`aut-2548-credit-note-dialog-one-line-en-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('AUT-1347 dialog: a partial quantity shows the expected gross credit before creating', async ({ page }, testInfo) => {
    await mockShellApis(page);
    const problems = watchForErrors(page);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: finalizedInvoice }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
      route.fulfill({ json: createMockInvoiceCreditContext() }),
    );

    await page.goto(`/sales/invoices/${INVOICE_ID}`);
    await page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote }).click();
    await page.getByRole('combobox').click();
    await page.getByRole('option', { name: DE_FINANCE.creditNotes.createDialog.modePartial }).click();
    await page.locator('table input').fill('0,25');

    // 0,25 of 2 remaining at 120,00 gross -> 15,00
    await expect(page.getByTestId('credit-note-preview-gross')).toContainText('15,00');
    await expect(page.getByRole('dialog').getByRole('columnheader', { name: DE_FINANCE.columns.unitPrice })).toBeVisible();
    expect(problems).toEqual([]);
    await testInfo.attach('credit-note-dialog-preview-gross-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-1347 detail: lines show unit price, VAT and line amount and the customer links', async ({ page }, testInfo) => {
    await mockShellApis(page);
    const problems = watchForErrors(page);
    const draft = createMockCreditNote({
      id: CREDIT_NOTE_ID,
      originalInvoiceId: INVOICE_ID,
      status: 'FINALIZED',
      items: [
        {
          id: 'credit-item-1',
          originalInvoiceItemId: INVOICE_ITEM_ID,
          quantity: '0.25',
          snapshot: { unit_price: '890.00', tax_rate: '20.00', net: '222.50' },
        },
      ],
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
      route.fulfill({ json: draft }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: finalizedInvoice }),
    );
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);

    // AUT-2549: at 375px the credited lines are a row list, not a table.
    const row = page.getByTestId('credit-note-phone-line').filter({ hasText: 'Oil Filter' });
    await expect(row).toContainText('890,00');
    await expect(row).toContainText(/20\s%/);
    await expect(row).toContainText('222,50');
    await expect(page.getByRole('link', { name: 'Jane Doe' })).toHaveAttribute('href', '/customers/customer-1');
    expect(problems).toEqual([]);
    await testInfo.attach('credit-note-detail-lines-amounts-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    // The six-column table scrolls inside its wrapper at 375px: capture the credited line scrolled to both ends.
    await row.scrollIntoViewIfNeeded();
    const scrollWrapper = (end: boolean) =>
      row.evaluate((el, toEnd) => {
        for (let node: HTMLElement | null = el as HTMLElement; node; node = node.parentElement) {
          if (node.scrollWidth > node.clientWidth && getComputedStyle(node).overflowX !== 'visible') {
            node.scrollLeft = toEnd ? node.scrollWidth : 0;
            return;
          }
        }
      }, end);
    await scrollWrapper(false);
    await testInfo.attach('credit-note-detail-lines-table-start-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await scrollWrapper(true);
    await expect(row.getByText('222,50')).toBeInViewport();
    await testInfo.attach('credit-note-detail-lines-table-amount-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-705 opens the shared void confirmation from the current credit note', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    const draft = createMockCreditNote({ id: CREDIT_NOTE_ID, originalInvoiceId: INVOICE_ID, status: 'DRAFT' });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
      route.fulfill({ json: draft }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: finalizedInvoice }),
    );
    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
    await expect(page.locator('[data-action-id="creditNote.void"]')).toBeVisible();

    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByText('Aktueller Datensatz')).toBeVisible();
    await page.getByRole('option').and(page.locator('[data-action-id="creditNote.void"]')).click();

    await expect(page.getByRole('alertdialog')).toHaveAccessibleName(DE_FINANCE.creditNotes.detail.voidDialog.title);
    await testInfo.attach('credit-note-void-from-palette', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('happy path: create draft from invoice detail and autosave on credit note detail', { tag: ['@golden-invoice'] }, async ({
    page,
  }) => {
    await mockShellApis(page);
    const problems = watchForErrors(page);
    const draftCredit = createMockCreditNote({
      id: CREDIT_NOTE_ID,
      originalInvoiceId: INVOICE_ID,
      status: 'DRAFT',
      version: 1,
    });

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(finalizedInvoice),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`),
      async (route) => {
        if (route.request().method() === 'POST') {
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify(draftCredit),
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockInvoiceCreditContext()),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`),
      async (route) => {
        if (route.request().method() === 'PATCH') {
          await new Promise((resolve) => setTimeout(resolve, 150));
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ...draftCredit,
              reason: 'Updated correction reason',
              version: 2,
            }),
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(draftCredit),
        });
      },
    );

    await page.goto(`/sales/invoices/${INVOICE_ID}`);
    await expect(page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote })).toBeVisible();
    await expectNoCriticalA11yViolations(page);
    await page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote }).click();
    await page.getByLabel(DE_FINANCE.columns.reason).fill('Wrong quantity billed');
    await page.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click();

    await expect(page).toHaveURL(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
    const reason = page.getByRole('main').getByLabel(DE_FINANCE.columns.reason);
    await expect(reason).toHaveValue(draftCredit.reason);
    const corePage = new AutoCorePage(page, 'Credit Note');
    const autoSavePromise = corePage.waitForAutoSave('/api/credit-notes');
    await reason.fill('Updated correction reason');
    await autoSavePromise;
    expect(problems).toEqual([]);
  });

  test('AUT-1338 dialog: remaining quantity and over-credit error show de-AT numbers', async ({ page }, testInfo) => {
    await mockShellApis(page);
    const problems = watchForErrors(page);
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
      (route) => route.fulfill({ json: finalizedInvoice }),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`),
      (route) =>
        route.fulfill({
          json: createMockInvoiceCreditContext({
            remainingLines: [
              {
                originalItemId: INVOICE_ITEM_ID,
                remainingQuantity: '0.750',
                remainingNet: '1.00',
                remainingTax: '0.20',
                remainingGross: '1.20',
              },
            ],
          }),
        }),
    );

    await page.goto(`/sales/invoices/${INVOICE_ID}`);
    await page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote }).click();
    await page.getByRole('combobox').click();
    await page
      .getByRole('option', { name: DE_FINANCE.creditNotes.createDialog.modePartial })
      .click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('cell', { name: '0,75', exact: true })).toBeVisible();
    await expect(dialog).not.toContainText('0.750');
    await page.locator('table input').fill('1');
    await expect(dialog).toContainText('(0,75)');
    await expect(dialog).not.toContainText('0.750');
    expect(problems).toEqual([]);
    await testInfo.attach('credit-note-dialog-remaining-quantity-de-AT', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  for (const [typed, sent] of [
    ['0,25', '0.25'],
    ['0.25', '0.25'],
  ]) {
    test(`WHEN quantity ${typed} is typed in the draft THEN autosave PATCHes ${sent} and shows no error`, async ({
      page,
    }, testInfo) => {
      await mockShellApis(page);
      const problems = watchForErrors(page);
      const patchBodies: Array<{ lines?: Array<{ originalItemId: string; quantity: string }> }> = [];
      const draftCredit = createMockCreditNote({
        id: CREDIT_NOTE_ID,
        originalInvoiceId: INVOICE_ID,
        status: 'DRAFT',
        version: 1,
      });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
        route.fulfill({ json: finalizedInvoice }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), async (route) => {
        if (route.request().method() === 'PATCH') {
          patchBodies.push(route.request().postDataJSON());
          await route.fulfill({ json: { ...draftCredit, version: 2 } });
          return;
        }
        await route.fulfill({ json: draftCredit });
      });

      await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
      const quantity = page.locator(`#credit-line-quantity-${INVOICE_ITEM_ID}`);
      await expect(quantity).toBeVisible();
      const corePage = new AutoCorePage(page, 'Credit Note');
      const autoSavePromise = corePage.waitForAutoSave('/api/credit-notes');
      await quantity.fill(typed);
      await autoSavePromise;

      expect(patchBodies.at(-1)?.lines).toEqual([{ originalItemId: INVOICE_ITEM_ID, quantity: sent }]);
      await expect(page.getByText(/Speichern fehlgeschlagen/)).toHaveCount(0);
      expect(problems).toEqual([]);
      await testInfo.attach(`credit-note-draft-quantity-${typed.includes(',') ? 'comma' : 'dot'}-autosaved`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('blocked: draft original invoice hides credit note action', { tag: ['@golden-invoice'] }, async ({ page }) => {
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...finalizedInvoice, status: 'DRAFT' }),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockInvoiceCreditContext()),
        });
      },
    );

    await page.goto(`/sales/invoices/${INVOICE_ID}`);
    await expect(page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote })).toHaveCount(0);
  });

  for (const scenario of [
    { role: 'ACCOUNTING', visible: true },
    { role: 'SALES', visible: false },
  ]) {
    test(`AUT-1352 ${scenario.role} ${scenario.visible ? 'sees' : 'does not see'} the credit note action on a finalized invoice`, async ({ page }, testInfo) => {
      await page.addInitScript((role) => {
        window.localStorage.setItem('e2e-active-role', role);
      }, scenario.role);
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
        route.fulfill({ json: finalizedInvoice }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
        route.fulfill({ json: createMockInvoiceCreditContext() }),
      );

      await page.goto(`/sales/invoices/${INVOICE_ID}`);
      const action = page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote, exact: true });
      if (scenario.visible) {
        await expect(action).toBeVisible();
      } else {
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(action).toHaveCount(0);
      }
      await testInfo.attach(`invoice-credit-note-action-${scenario.role.toLowerCase()}-de`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('blocked: locked fiscal date returns actionable error on create', async ({ page }) => {
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(finalizedInvoice),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`),
      async (route) => {
        if (route.request().method() === 'POST') {
          await route.fulfill({
            status: 422,
            contentType: 'application/json',
            body: JSON.stringify({
              code: 'FISCAL_PERIOD_LOCKED',
              message: 'Fiscal period is locked for the selected date.',
            }),
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockInvoiceCreditContext()),
        });
      },
    );

    await page.goto(`/sales/invoices/${INVOICE_ID}`);
    await page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote }).click();
    await page.getByLabel(DE_FINANCE.columns.reason).fill('Locked period attempt');
    await page.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click();
    await expect(page.getByText(deErrorCode('FISCAL_PERIOD_LOCKED'))).toBeVisible();
  });

  for (const width of [1280, 375]) {
    test(`AUT-2944 WHEN an old invoice gets a credit note and the period is locked THEN the date is today and the field names the lock day (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await mockShellApis(page);
      const errors = trackErrors(page, { status: 422, urlSuffix: `/api/invoices/${INVOICE_ID}/credit-notes` });
      const [year, month, day] = formatLocalDateInZone(new Date(), 'Europe/Vienna').split('-');
      const today = `${day}.${month}.${year}`;
      const lockDay = `${year}-${month}-${day}`;
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
        route.fulfill({ json: finalizedInvoice }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), async (route) => {
        if (route.request().method() === 'POST') {
          await route.fulfill({
            status: 422,
            json: { code: 'FISCAL_PERIOD_LOCKED', message: 'locked', lockDay },
          });
          return;
        }
        await route.fulfill({ json: createMockInvoiceCreditContext() });
      });
      await page.goto(`/sales/invoices/${INVOICE_ID}`);
      await page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote }).click();

      const dialog = page.getByRole('dialog');
      const dateInput = dialog.getByLabel(DE_FINANCE.creditNotes.createDialog.creditDate);
      await expect(dateInput).toHaveValue(today);
      await testInfo.attach(`aut-2944-credit-date-prefilled-today-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await dialog.getByLabel(DE_FINANCE.columns.reason).fill('Mangel');
      await dialog.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click();
      await expect(dateInput).toHaveAttribute('aria-invalid', 'true');
      await expect(
        dialog.getByText(DE_FINANCE.creditNotes.createDialog.lockedDateHint.replace('{{date}}', today)),
      ).toBeVisible();
      await testInfo.attach(`aut-2944-credit-date-locked-hint-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(errors).toEqual([]);
    });
  }

  test('AUT-2944 WHEN the invoice is dated today THEN the credit date stays valid', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await mockShellApis(page);
    const errors = trackErrors(page);
    const siteToday = formatLocalDateInZone(new Date(), 'Europe/Vienna');
    const [year, month, day] = siteToday.split('-');
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: { ...finalizedInvoice, date: `${siteToday}T00:00:00.000Z` } }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
      route.fulfill({ json: createMockInvoiceCreditContext() }),
    );
    await page.goto(`/sales/invoices/${INVOICE_ID}`);
    await page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote }).click();

    const dateInput = page.getByRole('dialog').getByLabel(DE_FINANCE.creditNotes.createDialog.creditDate);
    await expect(dateInput).toHaveValue(`${day}.${month}.${year}`);
    await expect(dateInput).not.toHaveAttribute('aria-invalid', 'true');
    await testInfo.attach('aut-2944-credit-date-invoice-today-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(errors).toEqual([]);
  });

  for (const width of [1280, 375]) {
    test(`AUT-2944 WHEN a draft date is changed into a locked period THEN the field names the lock day (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await mockShellApis(page);
      const errors = trackErrors(page, { status: 422, urlSuffix: `/api/credit-notes/${CREDIT_NOTE_ID}` });
      const draftCredit = createMockCreditNote({
        id: CREDIT_NOTE_ID,
        originalInvoiceId: INVOICE_ID,
        status: 'DRAFT',
        version: 1,
      });
      // The mock draft is dated 22 Sep; the new date lies after the invoice date but before the lock day.
      const newDate = '2026-09-25';
      const lockDay = '2026-09-30';
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
        route.fulfill({ json: finalizedInvoice }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), async (route) => {
        if (route.request().method() === 'PATCH') {
          await route.fulfill({ status: 422, json: { code: 'FISCAL_PERIOD_LOCKED', message: 'locked', lockDay } });
          return;
        }
        await route.fulfill({ json: draftCredit });
      });

      await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
      const dateInput = page.getByLabel(DE_FINANCE.columns.date);
      await expect(dateInput).toBeVisible();
      const [y, m, d] = newDate.split('-');
      await dateInput.fill(`${d}.${m}.${y}`);

      await expect(dateInput).toHaveAttribute('aria-invalid', 'true');
      await expect(
        page.getByText(DE_FINANCE.creditNotes.createDialog.lockedDateHint.replace('{{date}}', '30.09.2026')),
      ).toBeVisible();
      await testInfo.attach(`aut-2944-draft-date-locked-hint-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(errors).toEqual([]);
    });
  }

  test('blocked: over-credit finalize conflict surfaces error', { tag: ['@golden-invoice'] }, async ({ page }) => {
    const staleDraft = createMockCreditNote({
      id: CREDIT_NOTE_ID,
      originalInvoiceId: INVOICE_ID,
      status: 'DRAFT',
      version: 2,
    });

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(staleDraft),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(finalizedInvoice),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}/finalize`),
      async (route) => {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 'CREDIT_LIMIT_EXCEEDED',
            message: 'Credit quantity exceeds remaining balance.',
          }),
        });
      },
    );

    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
    await page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.finalize }).click();
    await page
      .getByRole('button', { name: DE_FINANCE.creditNotes.detail.finalizeDialog.confirm })
      .click();
    await expect(page.getByText(deErrorCode('CREDIT_LIMIT_EXCEEDED'))).toBeVisible();
  });

  test('margin invoice offers full credit and price reduction, no quantity split', { tag: ['@golden-vehicle'] }, async ({ page }) => {
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ...finalizedInvoice,
            tax_mode: 'MARGIN_SCHEME',
          }),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockInvoiceCreditContext()),
        });
      },
    );

    await page.goto(`/sales/invoices/${INVOICE_ID}`);
    await page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote }).click();
    await expect(
      page.getByText(DE_FINANCE.creditNotes.createDialog.marginSchemeHint),
    ).toBeVisible();
    await page.getByRole('dialog').getByRole('combobox').click();
    await expect(page.getByRole('option', { name: DE_FINANCE.creditNotes.createDialog.modeAmount })).toBeVisible();
    await expect(page.getByRole('option', { name: DE_FINANCE.creditNotes.createDialog.modePartial })).toHaveCount(0);
  });

  for (const [typed, sent] of [
    ['1', '1'],
    ['0,5', '0.5'],
    ['0.5', '0.5'],
    ['1,25', '1.25'],
  ]) {
    test(`partial create sends credited line quantities: ${typed} -> ${sent}`, { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
      await mockShellApis(page);
      const problems = watchForErrors(page);
      const draftCredit = createMockCreditNote({
        id: CREDIT_NOTE_ID,
        originalInvoiceId: INVOICE_ID,
        status: 'DRAFT',
        version: 1,
        items: [
          {
            id: 'credit-item-1',
            originalInvoiceItemId: INVOICE_ITEM_ID,
            quantity: sent,
            snapshot: null,
          },
        ],
        remainingLines: [
          {
            originalItemId: INVOICE_ITEM_ID,
            remainingQuantity: '2.000',
            remainingNet: '100.00',
            remainingTax: '20.00',
            remainingGross: '120.00',
          },
        ],
      });

      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
        async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(finalizedInvoice),
          });
        },
      );

      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`),
        async (route) => {
          if (route.request().method() === 'POST') {
            const payload = route.request().postDataJSON() as {
              mode: string;
              lines?: Array<{ originalItemId: string; quantity: string }>;
            };
            expect(payload.mode).toBe('PARTIAL');
            expect(payload.lines).toEqual([
              { originalItemId: INVOICE_ITEM_ID, quantity: sent },
            ]);
            await route.fulfill({
              status: 201,
              contentType: 'application/json',
              body: JSON.stringify(draftCredit),
            });
            return;
          }

          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(createMockInvoiceCreditContext()),
          });
        },
      );

      await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
        route.fulfill({ json: draftCredit }),
      );

      await page.goto(`/sales/invoices/${INVOICE_ID}`);
      await page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote }).click();
      await page.getByRole('combobox').click();
      await page
        .getByRole('option', { name: DE_FINANCE.creditNotes.createDialog.modePartial })
        .click();
      await page.locator('table input').fill(typed);
      await page.getByLabel(DE_FINANCE.columns.reason).fill('Partial correction');
      await page.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click();
      await expect(page).toHaveURL(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(page.getByRole('main').locator(`#credit-line-quantity-${INVOICE_ITEM_ID}`)).toHaveValue(sent.replace('.', ','));
      await expect(page.getByRole('main').locator(`#credit-line-quantity-${INVOICE_ITEM_ID}`)).not.toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByText(/Restbestand/)).toHaveCount(0);
      expect(problems).toEqual([]);
      await testInfo.attach(`credit-note-partial-create-${typed.replace(/[,.]/g, (c) => (c === ',' ? 'comma' : 'dot'))}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('finalize success downloads credit note PDF', { tag: ['@golden-invoice'] }, async ({ page }) => {
    const draftCredit = createMockCreditNote({
      id: CREDIT_NOTE_ID,
      originalInvoiceId: INVOICE_ID,
      status: 'DRAFT',
      version: 2,
    });
    const finalizedCredit = createMockCreditNote({
      id: CREDIT_NOTE_ID,
      originalInvoiceId: INVOICE_ID,
      status: 'FINALIZED',
      creditNumber: 'CN-2026-0001',
      version: 3,
    });
    let currentCredit = draftCredit;

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`),
      async (route) => {
        if (route.request().method() === 'PATCH') {
          currentCredit = { ...draftCredit, version: 3 };
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(currentCredit),
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(currentCredit),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(finalizedInvoice),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}/finalize`),
      async (route) => {
        currentCredit = finalizedCredit;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(finalizedCredit),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}/pdf`),
      async (route) => {
        if (route.request().method() === 'POST') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              mode: 'generated',
              creditNoteId: CREDIT_NOTE_ID,
            }),
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/pdf',
          body: Buffer.from('%PDF-1.4 credit-note'),
        });
      },
    );

    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
    await page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.finalize }).click();
    await page
      .getByRole('button', { name: DE_FINANCE.creditNotes.detail.finalizeDialog.confirm })
      .click();
    await expect(
      page.getByText(DE_FINANCE.creditNotes.detail.toast.finalized),
    ).toBeVisible();

    await expect(page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.downloadPdf })).toBeVisible();
    await page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.downloadPdf }).click();
    await expect(
      page.getByText(DE_FINANCE.creditNotes.detail.toast.pdfSuccess),
    ).toBeVisible();
    await expect(
      page.getByText(DE_FINANCE.creditNotes.detail.finalizedHint),
    ).toHaveCount(0);
  });

  for (const scenario of [
    { name: 'ready', role: 'SALES', pdfGeneratedAt: '2026-09-21T10:00:00.000Z', pdfGenerationError: null },
    { name: 'failed', role: 'SALES', pdfGeneratedAt: null, pdfGenerationError: 'render boom' },
    { name: 'failed-admin', role: 'OWNER', pdfGeneratedAt: null, pdfGenerationError: 'render boom' },
    { name: 'failed-accounting', role: 'ACCOUNTING', pdfGeneratedAt: null, pdfGenerationError: 'render boom' },
  ]) {
    test(`AUT-1351 ${scenario.role} opens a finalized credit note with PDF ${scenario.name}`, async ({ page }, testInfo) => {
      await page.addInitScript((role) => {
        window.localStorage.setItem('e2e-active-role', role);
      }, scenario.role);
      await mockShellApis(page);
      const problems = watchForErrors(page);
      const finalizedCredit = createMockCreditNote({
        id: CREDIT_NOTE_ID,
        originalInvoiceId: INVOICE_ID,
        status: 'FINALIZED',
        creditNumber: 'CN-2026-0002',
        version: 3,
      });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
        route.fulfill({
          json: {
            ...finalizedCredit,
            pdfGeneratedAt: scenario.pdfGeneratedAt,
            pdfGenerationError: scenario.pdfGenerationError,
          },
        }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
        route.fulfill({ json: finalizedInvoice }),
      );

      await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
      const print = page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.downloadPdf });
      if (scenario.pdfGeneratedAt) {
        await expect(print).toBeVisible();
      } else if (scenario.role === 'SALES') {
        await expect(page.getByText(DE_FINANCE.creditNotes.detail.pdfFailedReadOnlyHint)).toBeVisible();
        await expect(print).toHaveCount(0);
      } else {
        await expect(page.getByText(DE_FINANCE.creditNotes.detail.pdfFailedHint)).toBeVisible();
        await expect(print).toBeVisible();
      }
      await testInfo.attach(`credit-note-${scenario.role.toLowerCase()}-pdf-${scenario.name}-de`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });
  }

  test('print polls after enqueued PDF generation', async ({ page }) => {
    const finalizedCredit = createMockCreditNote({
      id: CREDIT_NOTE_ID,
      originalInvoiceId: INVOICE_ID,
      status: 'FINALIZED',
      creditNumber: 'CN-2026-0001',
      version: 3,
    });
    let pdfGetAttempts = 0;

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ...finalizedCredit,
            pdfGenerationError: null,
          }),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(finalizedInvoice),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}/pdf`),
      async (route) => {
        if (route.request().method() === 'POST') {
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              mode: 'enqueued',
              creditNoteId: CREDIT_NOTE_ID,
              generatedAt: null,
            }),
          });
          return;
        }

        pdfGetAttempts += 1;
        if (pdfGetAttempts < 2) {
          await route.fulfill({
            status: 404,
            contentType: 'application/json',
            body: JSON.stringify({
              message: 'Credit note PDF is not generated yet',
            }),
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/pdf',
          body: Buffer.from('%PDF-1.4 credit-note'),
        });
      },
    );

    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
    await page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.downloadPdf }).click();
    await expect(
      page.getByText(DE_FINANCE.creditNotes.detail.toast.pdfSuccess),
    ).toBeVisible({
      timeout: 15_000,
    });
  });

  test('AUT-330 regression: print waits for POST before GET and recovers from initial 404', { tag: ['@golden-invoice'] }, async ({
    page,
  }) => {
    const finalizedCredit = createMockCreditNote({
      id: CREDIT_NOTE_ID,
      originalInvoiceId: INVOICE_ID,
      status: 'FINALIZED',
      creditNumber: 'CN-2026-0001',
      version: 3,
    });
    let postResolved = false;
    let postResolvedWhenFirstGetArrived: boolean | null = null;
    let pdfGetAttempts = 0;

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ...finalizedCredit,
            pdfGenerationError: null,
          }),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(finalizedInvoice),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}/pdf`),
      async (route) => {
        if (route.request().method() === 'POST') {
          // Delay POST resolution slightly to verify GET does not start concurrently
          await new Promise((resolve) => setTimeout(resolve, 150));
          postResolved = true;
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              mode: 'enqueued',
              creditNoteId: CREDIT_NOTE_ID,
              generatedAt: null,
            }),
          });
          return;
        }

        if (route.request().method() === 'GET') {
          pdfGetAttempts += 1;
          if (pdfGetAttempts === 1) {
            postResolvedWhenFirstGetArrived = postResolved;
            expect(postResolved).toBe(true);
            await route.fulfill({
              status: 404,
              contentType: 'application/json',
              body: JSON.stringify({
                message: 'Credit note PDF is not generated yet',
              }),
            });
            return;
          }

          await route.fulfill({
            status: 200,
            contentType: 'application/pdf',
            body: Buffer.from('%PDF-1.4 credit-note'),
          });
          return;
        }

        await route.continue();
      },
    );

    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);

    const printButton = page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.downloadPdf });
    await expect(printButton).toBeVisible();
    await expect(printButton).toBeEnabled();

    await printButton.click();

    // 5. Button is disabled with loading spinner while in flight
    const generatingButton = page.getByRole('button', {
      name: DE_FINANCE.shared.generating,
    });
    await expect(generatingButton).toBeVisible();
    await expect(generatingButton).toBeDisabled();
    await expect(generatingButton.locator('.animate-spin')).toBeVisible();

    // 4. UI displays success toast `Credit note PDF downloaded successfully`
    await expect(
      page.getByText(DE_FINANCE.creditNotes.detail.toast.pdfSuccess),
    ).toBeVisible({
      timeout: 15_000,
    });

    // 1. postResolved is true when the first GET arrives (proves POST resolves before GET starts)
    expect(postResolvedWhenFirstGetArrived).toBe(true);

    // 2. Initial GET returned 404 and 3. subsequent polling GET returned 200
    expect(pdfGetAttempts).toBe(2);

    // Button reverts to normal enabled state after generation completes
    await expect(printButton).toBeVisible();
    await expect(printButton).toBeEnabled();
  });

  test('autosave failure keeps finalize clickable and reports the reason (AUT-2641)', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    const staleDraft = createMockCreditNote({
      id: CREDIT_NOTE_ID,
      originalInvoiceId: INVOICE_ID,
      status: 'DRAFT',
      version: 1,
    });

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`),
      async (route) => {
        if (route.request().method() === 'PATCH') {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ message: 'Autosave failed' }),
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(staleDraft),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(finalizedInvoice),
        });
      },
    );

    let finalizeRequests = 0;
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}/finalize`),
      async (route) => {
        finalizeRequests += 1;
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(staleDraft) });
      },
    );

    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
    await page.getByLabel(DE_FINANCE.columns.reason).fill('Trigger autosave failure');
    await expect(
      page.locator('[data-sonner-toast]').filter({ hasText: DE_COMMON.documentSave.error }).first(),
    ).toBeVisible();
    const finalizeButton = page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.finalize });
    await expect(finalizeButton).toBeEnabled();
    await finalizeButton.click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: DE_FINANCE.creditNotes.detail.finalizeDialog.confirm })
      .click();
    await expect(page.getByText(DE_FINANCE.creditNotes.detail.toast.resolveAutosave)).toBeVisible();
    expect(finalizeRequests).toBe(0);
    await testInfo.attach('credit-note-finalize-save-failed-toast-de-1280', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  });

  for (const width of [1280, 375]) {
    test(`AUT-2641 WHEN a field is changed and Finalize is clicked during the PATCH THEN the confirmation opens at the first click and a double-click confirm finalizes once (${width}px)`, { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await mockShellApis(page);
      const note = createMockCreditNote({ id: CREDIT_NOTE_ID, originalInvoiceId: INVOICE_ID, status: 'DRAFT', version: 1 });
      const patches: Array<{ reason: string; expectedVersion: number }> = [];
      const finalizes: unknown[] = [];
      await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), async (route) => {
        if (route.request().method() !== 'PATCH') return route.fulfill({ json: note });
        const payload = route.request().postDataJSON() as { reason: string; expectedVersion: number };
        patches.push(payload);
        await new Promise((resolve) => setTimeout(resolve, 1500));
        note.reason = payload.reason;
        note.version = payload.expectedVersion + 1;
        return route.fulfill({ json: note });
      });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}/finalize`), async (route) => {
        finalizes.push(route.request().postDataJSON());
        await new Promise((resolve) => setTimeout(resolve, 400));
        return route.fulfill({ json: { ...note, status: 'FINALIZED', creditNumber: 'CN-2026-0005' } });
      });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: finalizedInvoice }));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
        route.fulfill({ json: createMockInvoiceCreditContext({}) }),
      );
      await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
      const finalize = page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.finalize });

      await page.locator('#credit-note-reason').fill('Falsche Menge berechnet');
      await expect.poll(() => patches.length).toBe(1); // the autosave PATCH is running
      // Checked at once, not auto-waited: a button that is only enabled after the save would hide the lost click.
      expect(await finalize.isEnabled()).toBe(true);
      await finalize.click({ timeout: 500 });

      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toBeVisible({ timeout: 1000 });
      await testInfo.attach(`credit-note-finalize-dialog-while-saving-de-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });

      await dialog.getByRole('button', { name: DE_FINANCE.creditNotes.detail.finalizeDialog.confirm }).dblclick();
      await expect(page.getByText(DE_FINANCE.creditNotes.detail.toast.finalized)).toBeVisible();
      await expect.poll(() => finalizes.length).toBe(1);
      expect(patches).toHaveLength(1); // the running save was waited for, neither repeated nor dropped
      expect(patches[0].reason).toBe('Falsche Menge berechnet');
      await testInfo.attach(`credit-note-double-click-finalized-once-de-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    });
  }

  test('non-admin users cannot create credit notes from invoice detail', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-active-role', 'SALES');
    });

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(finalizedInvoice),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockInvoiceCreditContext()),
        });
      },
    );

    await page.goto(`/sales/invoices/${INVOICE_ID}`);
    await expect(page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote })).toHaveCount(0);
    await expect(page.getByText(DE_SALES.invoices.detail.creditNoteGuidance)).toBeVisible();
  });

  test('non-admin users see read-only draft credit note detail', async ({ page }) => {
    const draftCredit = createMockCreditNote({
      id: CREDIT_NOTE_ID,
      originalInvoiceId: INVOICE_ID,
      status: 'DRAFT',
      version: 1,
    });
    let patchRequestCount = 0;

    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-active-role', 'SALES');
    });

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`),
      async (route) => {
        if (route.request().method() === 'PATCH') {
          patchRequestCount += 1;
          await route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({ message: 'Forbidden' }),
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(draftCredit),
        });
      },
    );

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(finalizedInvoice),
        });
      },
    );

    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
    await expect(
      page.getByText(DE_FINANCE.creditNotes.detail.draftEditHint),
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.finalize }),
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.void })).toHaveCount(0);
    await expect(page.getByLabel(DE_FINANCE.columns.reason)).toHaveCount(0);
    await page.getByText('Wrong quantity billed').click();
    await page.waitForTimeout(1000);
    expect(patchRequestCount).toBe(0);
  });

  test('credit notes list page follows golden rules', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Credit Note');
    const creditNote = createMockCreditNote({
      creditNumber: 'CN-2026-0001',
      status: 'FINALIZED',
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/credit-notes'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([creditNote])),
      });
    });

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/credit-notes/${creditNote.id}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(creditNote),
        });
      },
    );

    await corePage.navigate('/finance/credit-notes');
    await expect(
      page.getByRole('heading', { name: DE_FINANCE.creditNotes.list.title, exact: true }),
    ).toBeVisible();
    await corePage.openRowDetails('CN-2026-0001');
    await expect(page).toHaveURL(`/finance/credit-notes/${creditNote.id}`);
  });

  const stockInvoice = (catalogItemId: string | null) => ({
    ...finalizedInvoice,
    items: finalizedInvoice.items.map((item) => ({ ...item, catalog_item_id: catalogItemId })),
  });

  type StockReturnState = { booked: string; remaining: string; lastBookedAt: string | null };
  const NOTHING_BOOKED: StockReturnState = { booked: '0', remaining: '1', lastBookedAt: null };
  // Booked "now": the date on screen only has to match the fixture, never the calendar.
  const BOOKED_AT = new Date().toISOString();
  const BOOKED_ON = formatLocalDateInZone(new Date(BOOKED_AT), 'Europe/Vienna').split('-').reverse().join('.');
  const STOCK_ITEM_ID = 'f27d5b23-a9cc-52de-9e68-8c2cf0e14a3c';
  const STOCK_LINK = `/inventory/${STOCK_ITEM_ID}/ledger?receive=1&quantity=1&creditNote=${CREDIT_NOTE_ID}`;

  function mockStockReturns(page: Page, state: () => StockReturnState) {
    return page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}/stock-returns`), (route) => {
      const { booked, remaining, lastBookedAt } = state();
      return route.fulfill({
        json: {
          creditNumber: 'CN-2026-0001',
          lines: [{ itemId: STOCK_ITEM_ID, creditedQuantity: String(Number(booked) + Number(remaining)), bookedQuantity: booked, remainingQuantity: remaining, lastBookedAt }],
        },
      });
    });
  }

  async function mockFinalizedCreditNote(page: Page, catalogItemId: string | null) {
    const problems = watchForErrors(page);
    await mockShellApis(page);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
      route.fulfill({
        json: createMockCreditNote({
          id: CREDIT_NOTE_ID,
          originalInvoiceId: INVOICE_ID,
          status: 'FINALIZED',
          creditNumber: 'CN-2026-0001',
          pdfGeneratedAt: '2026-09-22T00:00:00.000Z',
          version: 3,
        }),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: stockInvoice(catalogItemId) }),
    );
    await mockStockReturns(page, () => NOTHING_BOOKED);
    return problems;
  }

  async function openFinalizedCreditNote(page: Page, catalogItemId: string | null) {
    const problems = await mockFinalizedCreditNote(page, catalogItemId);
    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
    await expect(page.getByRole('heading', { name: /CN-2026-0001/ })).toBeVisible();
    return problems;
  }

  for (const viewport of [
    { name: 'desktop', width: 1280, height: 800 },
    { name: '375', width: 375, height: 800 },
  ]) {
    test(`AUT-1350 WHEN a finalized credit note credits a stock item THEN a link to the prefilled stock booking is shown (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const problems = await openFinalizedCreditNote(page, 'f27d5b23-a9cc-52de-9e68-8c2cf0e14a3c');

      const hint = page.getByTestId('credit-note-stock-return-hint');
      await expect(hint).toContainText(DE_FINANCE.creditNotes.detail.stockReturn.title);
      const link = hint.getByRole('link', { name: DE_FINANCE.creditNotes.detail.stockReturn.action });
      await expect(link).toHaveAttribute('href', STOCK_LINK);
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await testInfo.attach(`credit-note-stock-return-hint-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });
  }

  async function mockStockItemLedger(page: Page) {
    const item = createMockInventoryItem({ id: 'f27d5b23-a9cc-52de-9e68-8c2cf0e14a3c', sku: 'OF-1454', name: 'Oil Filter' });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/f27d5b23-a9cc-52de-9e68-8c2cf0e14a3c'), (route) => route.fulfill({ json: item }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/f27d5b23-a9cc-52de-9e68-8c2cf0e14a3c/history'), (route) =>
      route.fulfill({ json: inventoryHistoryPage([]) }),
    );
    for (const path of ['/api/inventory/f27d5b23-a9cc-52de-9e68-8c2cf0e14a3c/stock-by-location', '/api/inventory/f27d5b23-a9cc-52de-9e68-8c2cf0e14a3c/stock-other-sites', '/api/inventory/locations']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
    }
  }

  const receiveQuantity = (page: Page) => page.getByRole('dialog').getByLabel(DE_INVENTORY.dialogs.receiveStock.quantity);

  test('AUT-2293 WHEN the stock hint link is clicked in the app THEN the receive dialog opens prefilled with the credited quantity', async ({ page }, testInfo) => {
    const problems = await openFinalizedCreditNote(page, 'f27d5b23-a9cc-52de-9e68-8c2cf0e14a3c');
    await mockStockItemLedger(page);

    await page.getByTestId('credit-note-stock-return-hint').getByRole('link').click();

    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(receiveQuantity(page)).toHaveValue('1');
    await testInfo.attach('credit-note-receive-dialog-prefilled-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });

  test('AUT-2293 WHEN the prefilled ledger URL is loaded directly THEN the receive dialog opens with the quantity', async ({ page }, testInfo) => {
    // First page load of the test: leaving another page that still loads would cancel its requests.
    const problems = await mockFinalizedCreditNote(page, 'f27d5b23-a9cc-52de-9e68-8c2cf0e14a3c');
    await mockStockItemLedger(page);

    await page.goto('/inventory/f27d5b23-a9cc-52de-9e68-8c2cf0e14a3c/ledger?receive=1&quantity=1');

    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(receiveQuantity(page)).toHaveValue('1');
    await testInfo.attach('ledger-direct-url-receive-dialog-prefilled-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });

  test('AUT-2293 WHEN the receive dialog was closed THEN going back and forward does not reopen it', async ({ page }, testInfo) => {
    const problems = await openFinalizedCreditNote(page, 'f27d5b23-a9cc-52de-9e68-8c2cf0e14a3c');
    await mockStockItemLedger(page);
    await page.getByTestId('credit-note-stock-return-hint').getByRole('link').click();
    await expect(page.getByRole('dialog')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).not.toHaveURL(/receive=|quantity=/);

    await page.goBack();
    await expect(page.getByRole('heading', { name: /CN-2026-0001/ })).toBeVisible();
    await page.goForward();

    await expect(page).toHaveURL(/\/inventory\/f27d5b23-a9cc-52de-9e68-8c2cf0e14a3c\/ledger/);
    await expect(page.getByText('OF-1454').first()).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).not.toHaveURL(/receive=|quantity=/);
    await testInfo.attach('credit-note-receive-dialog-closed-back-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });

  test('AUT-1350 WHEN the credited lines are labour or goodwill THEN no stock hint is shown', async ({ page }, testInfo) => {
    const problems = await openFinalizedCreditNote(page, null);

    await expect(page.getByText('Oil Filter')).toBeVisible();
    await expect(page.getByTestId('credit-note-stock-return-hint')).toHaveCount(0);
    await testInfo.attach('credit-note-no-stock-hint-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });

  for (const viewport of [
    { name: 'desktop', width: 1280, height: 800 },
    { name: '375', width: 375, height: 800 },
  ]) {
    test(`AUT-2949 WHEN part of the quantity is booked THEN the hint shows it and links the rest (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const problems = await mockFinalizedCreditNote(page, STOCK_ITEM_ID);
      await mockStockReturns(page, () => ({ booked: '1', remaining: '1', lastBookedAt: BOOKED_AT }));
      await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);

      const hint = page.getByTestId('credit-note-stock-return-hint');
      await expect(hint).toContainText(`1 × Oil Filter eingebucht am ${BOOKED_ON}`);
      await expect(hint).toContainText('Noch offen: 1 × Oil Filter');
      await expect(hint.getByRole('link')).toHaveAttribute('href', STOCK_LINK);
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      await hint.scrollIntoViewIfNeeded();
      await testInfo.attach(`credit-note-stock-partial-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(problems).toEqual([]);
    });
  }

  for (const role of ['ADMIN', 'ACCOUNTING'] as const) {
    test(`AUT-2949 WHEN everything is booked THEN ${role} sees it done without a booking link`, async ({ page }, testInfo) => {
      await page.addInitScript((activeRole) => {
        window.localStorage.setItem('e2e-active-role', activeRole);
      }, role);
      const problems = await mockFinalizedCreditNote(page, STOCK_ITEM_ID);
      await mockStockReturns(page, () => ({ booked: '1', remaining: '0', lastBookedAt: BOOKED_AT }));
      await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);

      const hint = page.getByTestId('credit-note-stock-return-hint');
      await expect(hint).toContainText(DE_FINANCE.creditNotes.detail.stockReturn.doneTitle);
      await expect(hint).toContainText(`1 × Oil Filter eingebucht am ${BOOKED_ON}`);
      await expect(hint.getByRole('link')).toHaveCount(0);
      await testInfo.attach(`credit-note-stock-booked-${role.toLowerCase()}-de-desktop`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(problems).toEqual([]);
    });
  }

  test('AUT-2949 WHEN the return is booked THEN the receipt carries the credit note and the hint shows it as booked', async ({ page }, testInfo) => {
    let state = NOTHING_BOOKED;
    const sent: unknown[] = [];
    const problems = await mockFinalizedCreditNote(page, STOCK_ITEM_ID);
    await mockStockReturns(page, () => state);
    await mockStockItemLedger(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ json: [{ id: 'bin-1', name: 'Fach 1', code: 'F1', type: 'bin' }] }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${STOCK_ITEM_ID}/adjustment-valuation`), (route) =>
      route.fulfill({ json: { unitCost: '35', valueSource: 'AVG', canOverrideValue: false } }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${STOCK_ITEM_ID}/receive`), (route) => {
      sent.push(route.request().postDataJSON());
      state = { booked: '1', remaining: '0', lastBookedAt: BOOKED_AT };
      return route.fulfill({ status: 204 });
    });
    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
    await page.getByTestId('credit-note-stock-return-hint').getByRole('link').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: DE_INVENTORY.dialogs.receiveStock.returnTitle })).toBeVisible();
    await expect(dialog.getByLabel(DE_INVENTORY.dialogs.receiveStock.reference)).toHaveValue('CN-2026-0001');
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: 'F1 — Fach 1' }).click();
    await testInfo.attach('credit-note-return-dialog-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
    await dialog.getByRole('button', { name: DE_INVENTORY.dialogs.receiveStock.submit }).dblclick();
    await expect(dialog).toHaveCount(0);
    expect(sent).toEqual([{ locationId: 'bin-1', quantity: 1, creditNoteId: CREDIT_NOTE_ID }]);

    await page.goBack();
    await expect(page.getByTestId('credit-note-stock-return-hint')).toContainText(DE_FINANCE.creditNotes.detail.stockReturn.doneTitle);
    await testInfo.attach('credit-note-return-booked-after-receive-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
    expect(problems).toEqual([]);
  });

  test('AUT-2949 WHEN more than the open quantity is typed THEN booking is disabled with a reason', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const problems = await openFinalizedCreditNote(page, STOCK_ITEM_ID);
    await mockStockItemLedger(page);
    await page.getByTestId('credit-note-stock-return-hint').getByRole('link').click();

    await receiveQuantity(page).fill('2');

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Höchstens 1 offen')).toBeVisible();
    await expect(dialog.getByRole('button', { name: DE_INVENTORY.dialogs.receiveStock.submit })).toBeDisabled();
    await dialog.getByText('Höchstens 1 offen').scrollIntoViewIfNeeded();
    await testInfo.attach('credit-note-return-dialog-over-limit-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    expect(problems).toEqual([]);
  });

  test('AUT-2949 WHEN the server refuses a second booking THEN the German reason is shown', async ({ page }, testInfo) => {
    await openFinalizedCreditNote(page, STOCK_ITEM_ID);
    await mockStockItemLedger(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ json: [{ id: 'bin-1', name: 'Fach 1', code: 'F1', type: 'bin' }] }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${STOCK_ITEM_ID}/adjustment-valuation`), (route) =>
      route.fulfill({ json: { unitCost: '35', valueSource: 'AVG', canOverrideValue: false } }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${STOCK_ITEM_ID}/receive`), (route) =>
      route.fulfill({ status: 409, json: { statusCode: 409, code: 'CREDIT_NOTE_STOCK_RETURN_EXCEEDED', remaining: '0', message: 'refused' } }),
    );
    await page.getByTestId('credit-note-stock-return-hint').getByRole('link').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: 'F1 — Fach 1' }).click();

    await dialog.getByRole('button', { name: DE_INVENTORY.dialogs.receiveStock.submit }).click();

    const toast = page.locator('[data-sonner-toast]').filter({ hasText: deErrorCode('CREDIT_NOTE_STOCK_RETURN_EXCEEDED').replace('{{remaining}}', '0') });
    await expect(toast).toBeInViewport({ ratio: 1 });
    await expect(toast).toHaveCSS('opacity', '1');
    await testInfo.attach('credit-note-return-refused-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-2949 WHEN the booked state cannot be loaded THEN no booking is offered and reload works', async ({ page }, testInfo) => {
    let fail = true;
    await mockFinalizedCreditNote(page, STOCK_ITEM_ID);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}/stock-returns`), (route) =>
      fail
        ? route.fulfill({ status: 403, json: { statusCode: 403, message: 'refused' } })
        : route.fulfill({ json: { creditNumber: 'CN-2026-0001', lines: [{ itemId: STOCK_ITEM_ID, creditedQuantity: '1', bookedQuantity: '0', remainingQuantity: '1', lastBookedAt: null }] } }),
    );
    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);

    const hint = page.getByTestId('credit-note-stock-return-hint');
    await expect(hint).toContainText(DE_FINANCE.creditNotes.detail.stockReturn.loadError);
    await expect(hint.getByRole('link')).toHaveCount(0);
    await testInfo.attach('credit-note-stock-state-error-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
    fail = false;
    await hint.getByRole('button', { name: DE_FINANCE.creditNotes.detail.stockReturn.retry }).click();
    await expect(hint.getByRole('link')).toBeVisible();
  });

  test('AUT-2949 WHEN the ledger shows a customer return THEN it names and links the credit note', async ({ page }, testInfo) => {
    const problems = await mockFinalizedCreditNote(page, STOCK_ITEM_ID);
    await mockStockItemLedger(page);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${STOCK_ITEM_ID}/history`), (route) =>
      route.fulfill({
        json: inventoryHistoryPage([
          { id: 'tx-return', quantity: '1', type: 'PURCHASE_RECEIPT', reference_id: 'CN-2026-0001', reference: { kind: 'CREDIT_NOTE', number: 'CN-2026-0001', document_id: CREDIT_NOTE_ID }, cost_basis: '35', extended_value: '35', createdAt: BOOKED_AT, item: { sku: 'OF-1454', name: 'Oil Filter', unit: 'pcs' }, location: null },
        ]),
      }),
    );
    await page.goto(`/inventory/${STOCK_ITEM_ID}/ledger`);

    const link = page.getByRole('link', { name: 'Kundenretoure CN-2026-0001' }).filter({ visible: true });
    await expect(link).toHaveAttribute('href', `/finance/credit-notes/${CREDIT_NOTE_ID}`);
    await link.scrollIntoViewIfNeeded();
    await testInfo.attach('ledger-customer-return-reference-de-desktop', { body: await page.screenshot(), contentType: 'image/png' });
    expect(problems).toEqual([]);
  });

  for (const role of ['ACCOUNTING', 'SALES'] as const) {
    test(`AUT-2295 WHEN a ${role} user opens a finalized stock credit note THEN the hint is shown without a booking link`, async ({ page }, testInfo) => {
      await page.addInitScript((activeRole) => {
        window.localStorage.setItem('e2e-active-role', activeRole);
      }, role);
      const problems = await openFinalizedCreditNote(page, 'f27d5b23-a9cc-52de-9e68-8c2cf0e14a3c');

      const hint = page.getByTestId('credit-note-stock-return-hint');
      await expect(hint).toContainText(DE_FINANCE.creditNotes.detail.stockReturn.readOnlyTitle);
      await expect(hint).toContainText('1 × Oil Filter');
      await expect(hint.getByRole('link')).toHaveCount(0);
      await testInfo.attach(`credit-note-stock-hint-readonly-${role.toLowerCase()}-de-desktop`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });
  }

  test.describe('phone cards (AUT-1345)', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

    async function mockList(page: Page, notes: ReturnType<typeof createMockCreditNote>[]) {
      await mockShellApis(page);
      await page.route(AutoCorePage.apiRouteMatcher('/api/credit-notes/capped-count'), (route) =>
        route.fulfill({ json: { count: notes.length, isCapped: false } }),
      );
      await page.route(AutoCorePage.apiRouteMatcher('/api/credit-notes'), (route) =>
        route.fulfill({
          json: {
            ...createMockListResponse(notes),
            meta: { nextCursor: null, hasNextPage: false },
          },
        }),
      );
    }

    test('WHEN /finance/credit-notes is opened at 390px THEN each card shows number, status, amount and reason without overflow', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockList(page, [
        createMockCreditNote({ id: 'cn-final', status: 'FINALIZED', creditNumber: 'CN-2026-0002', totalGross: '60.00', reason: 'Falsche Menge verrechnet' }),
        createMockCreditNote({ id: 'cn-draft', status: 'DRAFT', creditNumber: null, totalGross: '120.00', reason: 'Kulanz', originalInvoiceNumber: 'RE-2026-0007', customerName: 'Leitner Bau GmbH' }),
      ]);
      await page.goto('/finance/credit-notes');

      const finalized = page.locator('[data-table-row="true"]').filter({ hasText: 'CN-2026-0002' });
      await expect(finalized).toBeVisible();
      await expect(finalized).toContainText('Falsche Menge verrechnet');
      await expect(finalized).toContainText('60,00');
      await expect(finalized.getByText(DE_STATUS.FINALIZED, { exact: true })).toBeVisible();

      const draft = page.locator('[data-table-row="true"]').filter({ hasText: 'Kulanz' });
      await expect(draft).toContainText('120,00');
      await expect(draft).toContainText('Entwurf zu RE-2026-0007 · Leitner Bau GmbH');
      await expect(draft.getByText(DE_STATUS.DRAFT, { exact: true })).toBeVisible();

      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      expect(errors).toEqual([]);
      await testInfo.attach('credit-notes-phone-cards-de-390', { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
});

const FULLY_CREDITED_ID = 'invoice-cn-full';

/** Lists for the AUT-1344 flow: one open and one fully credited invoice, no credit notes yet. */
async function mockCreateFromListApis(page: Page, rows: unknown[] = [finalizedInvoice, { ...finalizedInvoice, id: FULLY_CREDITED_ID, invoice_number: 'RE-2026-0043', credited_amount: '120.00' }]) {
  await mockShellApis(page);
  await mockCursorList(page, { path: '/api/credit-notes', rows: [] });
  await mockCursorList(page, {
    path: '/api/sales/invoices',
    rows: rows as typeof finalizedInvoice[],
    unpaged: 'array',
    filterRows: (all, params) => {
      const needle = params.get('search')?.toLowerCase();
      return needle ? all.filter((row) => JSON.stringify(row).toLowerCase().includes(needle)) : all;
    },
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
    route.fulfill({ json: finalizedInvoice }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
    route.fulfill({ json: createMockInvoiceCreditContext() }),
  );
}

test.describe('Create credit note from the list (AUT-1344)', () => {
  test('WHEN OWNER picks an invoice in the list dialog THEN the draft is created in at most 5 clicks without page change', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    await mockCreateFromListApis(page);
    const problems = watchForErrors(page);
    const draft = createMockCreditNote({ id: CREDIT_NOTE_ID, originalInvoiceId: INVOICE_ID, status: 'DRAFT' });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 201, json: draft })
        : route.fulfill({ json: createMockInvoiceCreditContext() }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
      route.fulfill({ json: draft }),
    );
    await page.goto('/finance/credit-notes');

    let clicks = 0;
    await page.getByRole('button', { name: DE_FINANCE.creditNotes.list.create }).click();
    clicks += 1;
    await expect(page.getByRole('dialog', { name: DE_FINANCE.creditNotes.picker.title })).toBeVisible();
    await expect(page).toHaveURL(/\/finance\/credit-notes/);
    await testInfo.attach('credit-note-list-picker-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await page.getByRole('button', { name: /RE-2026-0042/ }).click();
    clicks += 1;
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(DE_FINANCE.columns.reason).fill('Wrong quantity billed');
    await dialog.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click();
    clicks += 1;

    await expect(page).toHaveURL(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
    expect(clicks).toBeLessThanOrEqual(5);
    await expect(page.locator(`#credit-line-quantity-${INVOICE_ITEM_ID}`)).toBeVisible();
    await expect(page.getByRole('main').getByLabel(DE_FINANCE.columns.reason)).toHaveValue(draft.reason);
    expect(problems).toEqual([]);
    await testInfo.attach('credit-note-list-created-draft-de', { body: await page.screenshot(), contentType: 'image/png' });
  });

  for (const [term, expectedNumber, hiddenNumber] of [
    ['0042', 'RE-2026-0042', 'RE-2026-0043'],
    ['Doe', 'RE-2026-0042', null],
  ] as const) {
    test(`WHEN "${term}" is typed THEN the search reaches the API with the creditable statuses and narrows the rows`, async ({ page }, testInfo) => {
      await mockCreateFromListApis(page);
      const requests: URL[] = [];
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.pathname === '/api/sales/invoices') requests.push(url);
      });
      await page.goto('/finance/credit-notes');
      await page.getByRole('button', { name: DE_FINANCE.creditNotes.list.create }).click();
      await page.getByLabel(DE_FINANCE.creditNotes.picker.searchLabel).fill(term);

      await expect.poll(() => requests.some((url) => url.searchParams.get('search') === term)).toBe(true);
      const searched = requests.find((url) => url.searchParams.get('search') === term);
      expect(searched?.searchParams.get('status')).toBe('FINALIZED,ISSUED,PAID');
      expect(searched?.searchParams.get('limit')).toBe('8');
      await expect(page.getByRole('button', { name: new RegExp(expectedNumber) })).toBeVisible();
      if (hiddenNumber) await expect(page.getByRole('button', { name: new RegExp(hiddenNumber) })).toHaveCount(0);
      await testInfo.attach(`credit-note-list-picker-search-${term}-de`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }

  test('WHEN an invoice is fully credited THEN the picker marks it and cannot pick it', async ({ page }, testInfo) => {
    await mockCreateFromListApis(page);
    await page.goto('/finance/credit-notes');
    await page.getByRole('button', { name: DE_FINANCE.creditNotes.list.create }).click();

    const fullRow = page.getByRole('button', { name: /RE-2026-0043/ });
    await expect(fullRow).toBeDisabled();
    await expect(fullRow.getByText(DE_FINANCE.creditNotes.picker.fullyCredited)).toBeVisible();
    await testInfo.attach('credit-note-list-picker-fully-credited-de', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN no invoice exists THEN the picker shows the empty state at 375px', async ({ page }, testInfo) => {
    await mockCreateFromListApis(page, []);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/finance/credit-notes');
    await page.getByRole('button', { name: DE_FINANCE.creditNotes.list.create }).click();

    await expect(page.getByText(DE_FINANCE.creditNotes.picker.empty)).toBeVisible();
    await testInfo.attach('credit-note-list-picker-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the invoice list fails THEN the picker shows the error state', async ({ page }, testInfo) => {
    await mockCreateFromListApis(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices'), (route) =>
      route.fulfill({ status: 500, json: { message: 'boom' } }),
    );
    await page.goto('/finance/credit-notes');
    await page.getByRole('button', { name: DE_FINANCE.creditNotes.list.create }).click();

    await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(DE_FINANCE.creditNotes.picker.error);
    await testInfo.attach('credit-note-list-picker-error-de', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN Cmd+K runs the create action THEN the picker opens on the list', async ({ page }, testInfo) => {
    await mockCreateFromListApis(page);
    await page.goto('/finance/credit-notes');
    await expect(page.getByRole('button', { name: DE_FINANCE.creditNotes.list.create })).toBeVisible();

    await page.keyboard.press('ControlOrMeta+k');
    await page.getByRole('option').and(page.locator('[data-action-id="creditNote.create"]')).click();

    await expect(page.getByRole('dialog', { name: DE_FINANCE.creditNotes.picker.title })).toBeVisible();
    await testInfo.attach('credit-note-list-picker-from-palette-de', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN a SALES user opens the list THEN there is no create button (role matrix)', async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-active-role', 'SALES');
    });
    await mockCreateFromListApis(page);
    await page.goto('/finance/credit-notes');

    await expect(page.getByRole('heading', { name: DE_FINANCE.creditNotes.list.title })).toBeVisible();
    await expect(page.getByRole('button', { name: DE_FINANCE.creditNotes.list.create })).toHaveCount(0);
    await testInfo.attach('credit-note-list-no-create-sales-de', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

// The API dates invoices in the site time zone (Europe/Vienna). A browser in UTC is one day behind between 23:00 and
// 24:00 UTC: the invoice date must still count as "not in the future" there (full-stack PR gate, #1883 regression).
test.describe('Credit note date when the browser day lags behind the site day', () => {
  test.use({ timezoneId: 'UTC' });

  const BROWSER_NOW = new Date('2026-12-09T23:30:00Z');
  const siteDayInvoice = { ...finalizedInvoice, date: '2026-12-10T00:00:00.000Z' };

  test('WHEN the credit-note dialog opens at 23:30 UTC on an invoice dated the next site day THEN the invoice date is valid and Create is enabled', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(BROWSER_NOW);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: siteDayInvoice }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
      route.fulfill({ json: createMockInvoiceCreditContext() }),
    );
    await page.goto(`/sales/invoices/${INVOICE_ID}`);
    await page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote }).click();

    const dialog = page.getByRole('dialog');
    const dateInput = dialog.getByLabel(DE_FINANCE.creditNotes.createDialog.creditDate);
    await dialog.getByLabel(DE_FINANCE.columns.reason).fill('Kaufmännische Korrektur');

    await expect(dateInput).toHaveValue('10.12.2026');
    await expect(dateInput).not.toHaveAttribute('aria-invalid', 'true');
    await expect(dialog.getByText(DE_FINANCE.creditNotes.createDialog.futureDateHint)).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: DE_FINANCE.actions.createDraft })).toBeEnabled();
    await testInfo.attach('credit-note-dialog-site-day-invoice-date-valid-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN a draft dated the next site day is opened at 23:30 UTC THEN no future-date hint is shown', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(BROWSER_NOW);
    const draft = createMockCreditNote({
      id: CREDIT_NOTE_ID,
      originalInvoiceId: INVOICE_ID,
      status: 'DRAFT',
      date: '2026-12-10',
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
      route.fulfill({ json: draft }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: siteDayInvoice }),
    );
    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);

    const dateInput = page.getByRole('main').getByLabel(DE_FINANCE.columns.date);
    await expect(dateInput).toHaveValue('10.12.2026');
    await expect(dateInput).not.toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText(DE_FINANCE.creditNotes.createDialog.futureDateHint)).toHaveCount(0);
    await testInfo.attach('credit-note-draft-site-day-date-valid-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

test.describe('Credit note required reason (AUT-1346)', () => {
  test('WHEN the dialog is submitted without a reason THEN the field shows an error, is aria-invalid and has focus', async ({ page }, testInfo) => {
    await mockShellApis(page);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: finalizedInvoice }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
      route.fulfill({ json: createMockInvoiceCreditContext() }),
    );
    const problems = watchForErrors(page);
    await page.goto(`/sales/invoices/${INVOICE_ID}`);
    await page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote }).click();

    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click();

    const reason = dialog.getByLabel(DE_FINANCE.columns.reason);
    await expect(dialog.getByRole('alert')).toHaveText(DE_FINANCE.creditNotes.createDialog.toast.reasonRequired);
    await expect(reason).toHaveAttribute('aria-invalid', 'true');
    await expect(reason).toBeFocused();
    expect(problems).toEqual([]);
    await testInfo.attach('credit-note-dialog-reason-required-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the draft reason is cleared THEN a field error shows and Finalize is disabled so no confirmation opens', async ({ page }, testInfo) => {
    await mockShellApis(page);
    const draft = createMockCreditNote({ id: CREDIT_NOTE_ID, originalInvoiceId: INVOICE_ID, status: 'DRAFT' });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
      route.fulfill({ json: draft }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: finalizedInvoice }),
    );
    const problems = watchForErrors(page);
    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);

    const reason = page.getByRole('main').getByLabel(DE_FINANCE.columns.reason);
    await reason.fill('');

    await expect(reason).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('alert').filter({ hasText: DE_FINANCE.creditNotes.detail.toast.reasonRequired })).toBeVisible();
    await expect(page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.finalize })).toBeDisabled();
    expect(problems).toEqual([]);
    await testInfo.attach('credit-note-draft-reason-empty-finalize-disabled-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN a draft quantity exceeds the remaining quantity THEN a field error shows and Finalize is disabled', async ({ page }, testInfo) => {
    await mockShellApis(page);
    const draft = createMockCreditNote({ id: CREDIT_NOTE_ID, originalInvoiceId: INVOICE_ID, status: 'DRAFT' });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
      route.fulfill({ json: draft }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: finalizedInvoice }),
    );
    const problems = watchForErrors(page);
    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);

    const quantity = page.locator(`#credit-line-quantity-${INVOICE_ITEM_ID}`);
    await quantity.fill('9999');

    await expect(quantity).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('alert').filter({ hasText: DE_FINANCE.creditNotes.validation.exceedsRemaining.split('{{')[0].trim() })).toBeVisible();
    await expect(page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.finalize })).toBeDisabled();
    expect(problems).toEqual([]);
    await testInfo.attach('credit-note-draft-quantity-invalid-finalize-disabled-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN a partial credit is submitted without a quantity THEN an inline alert gets focus instead of a toast', async ({ page }, testInfo) => {
    await mockShellApis(page);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: finalizedInvoice }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
      route.fulfill({ json: createMockInvoiceCreditContext() }),
    );
    const problems = watchForErrors(page);
    await page.goto(`/sales/invoices/${INVOICE_ID}`);
    await page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote }).click();

    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(DE_FINANCE.columns.reason).fill('Kulanz');
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: DE_FINANCE.creditNotes.createDialog.modePartial }).click();
    await dialog.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click();

    const alert = dialog.getByRole('alert').filter({ hasText: DE_FINANCE.creditNotes.createDialog.toast.partialRequired });
    await expect(alert).toBeVisible();
    await expect(alert).toBeFocused();
    expect(problems).toEqual([]);
    await testInfo.attach('credit-note-dialog-partial-quantity-required-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Credit notes amount credit (AUT-1348)', () => {
  const amountSnapshot = {
    description: 'Preisnachlass: Oil Filter',
    quantity: '1.000',
    unit_price: '20.00',
    tax_rate: '20',
    net: '20.00',
    tax: '4.00',
    gross: '24.00',
    credit_amount_net: '20.00',
  };

  async function mockInvoice(page: Page) {
    await mockShellApis(page);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: finalizedInvoice }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill({ status: 201, json: createMockCreditNote({ id: CREDIT_NOTE_ID, originalInvoiceId: INVOICE_ID }) });
        return;
      }
      await route.fulfill({ json: createMockInvoiceCreditContext() });
    });
  }

  async function openAmountMode(page: Page) {
    await page.goto(`/sales/invoices/${INVOICE_ID}`);
    await page.getByRole('button', { name: DE_SALES.invoices.detail.creditNote }).click();
    await page.getByLabel(DE_FINANCE.columns.reason).fill('Kulanz wegen verspäteter Montage');
    await page.getByRole('combobox').first().click();
    await page.getByRole('option', { name: DE_FINANCE.creditNotes.createDialog.modeAmount }).click();
    return page.getByRole('dialog').locator(`#credit-line-amount-${INVOICE_ITEM_ID}`);
  }

  test('WHEN 20 EUR net is typed THEN the preview shows the gross and the draft is created with netAmount', async ({ page }, testInfo) => {
    const problems = watchForErrors(page);
    await mockInvoice(page);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
      route.fulfill({ json: createMockCreditNote({ id: CREDIT_NOTE_ID, originalInvoiceId: INVOICE_ID }) }),
    );
    const input = await openAmountMode(page);
    await input.fill('20');

    // 20,00 net at 20 % VAT -> 24,00 gross
    await expect(page.getByTestId('credit-note-preview-gross')).toContainText('24,00');
    await testInfo.attach('credit-note-amount-preview-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    const posted = page.waitForRequest(
      (request) => request.method() === 'POST' && request.url().includes(`/api/invoices/${INVOICE_ID}/credit-notes`),
    );
    await page.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click();
    const body = (await posted).postDataJSON();
    expect(body.mode).toBe('PARTIAL');
    expect(body.lines).toEqual([{ originalItemId: INVOICE_ITEM_ID, netAmount: '20.00' }]);
    await expect(page).toHaveURL(`/finance/credit-notes/${CREDIT_NOTE_ID}`);
    expect(problems).toEqual([]);
  });

  test('WHEN an amount above the remaining net is typed at 375px THEN the error shows and Create sends nothing', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockInvoice(page);
    let posts = 0;
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/credit-notes')) posts += 1;
    });
    const input = await openAmountMode(page);
    await input.fill('150');

    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('100,00');
    await page.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click();
    await expect(page.getByText(DE_FINANCE.creditNotes.createDialog.toast.fixAmounts)).toBeVisible();
    expect(posts).toBe(0);
    expect(await pageOverflow(page)).toBeFalsy();
    await testInfo.attach('credit-note-amount-exceeds-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  /** Answers the discount proposal the way the API does for the one-line invoice (net 100, 20 % VAT). */
  async function mockProposal(page: Page) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes/distribution`), async (route) => {
      const { unit, value } = route.request().postDataJSON() as { unit: string; value: string };
      if (Number(value) > (unit === 'GROSS' ? 120 : 100)) {
        await route.fulfill({ status: 409, json: { code: 'CREDIT_LIMIT_EXCEEDED', message: 'limit' } });
        return;
      }
      const net = unit === 'GROSS' ? (Number(value) / 1.2).toFixed(2) : Number(value).toFixed(2);
      const gross = unit === 'GROSS' ? value : (Number(net) * 1.2).toFixed(2);
      await route.fulfill({
        json: {
          lines: [{ originalItemId: INVOICE_ITEM_ID, netAmount: net }],
          discountNet: net,
          discountGross: gross,
          eligibleNet: '100.00',
          totalGross: gross,
        },
      });
    });
  }

  const createDialog = DE_FINANCE.creditNotes.createDialog;

  for (const width of [375, 1280]) {
    test(`AUT-2950 WHEN 100 euro gross is entered at ${width}px THEN the line is filled and the preview is exactly 100,00`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 });
      const problems = watchForErrors(page);
      await mockInvoice(page);
      await mockProposal(page);
      await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
        route.fulfill({ json: createMockCreditNote({ id: CREDIT_NOTE_ID, originalInvoiceId: INVOICE_ID }) }),
      );
      const line = await openAmountMode(page);
      await page.getByLabel(createDialog.totalDiscount, { exact: true }).fill('100');

      await expect(line).toHaveValue('83,33');
      await expect(page.getByTestId('credit-note-preview-gross')).toContainText('100,00');
      expect(await pageOverflow(page)).toBeFalsy();
      await testInfo.attach(`credit-note-total-gross-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });

      const posted = page.waitForRequest(
        (request) => request.method() === 'POST' && request.url().endsWith(`/api/invoices/${INVOICE_ID}/credit-notes`),
      );
      await page.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click();
      expect((await posted).postDataJSON().lines).toEqual([{ originalItemId: INVOICE_ITEM_ID, netAmount: '83.33' }]);
      expect(problems).toEqual([]);
    });
  }

  /** The one-line invoice plus a wiper blade (net 100) at the given VAT rate. */
  async function mockTwoLineInvoice(page: Page, secondRate: '10' | '20') {
    await mockShellApis(page);
    const second = { ...finalizedInvoice.items[0], id: 'invoice-item-2', description: 'Wiper blade', tax_rate: secondRate };
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: { ...finalizedInvoice, items: [...finalizedInvoice.items, second] } }),
    );
    const context = createMockInvoiceCreditContext();
    const secondRemaining = {
      ...context.remainingLines[0],
      originalItemId: second.id,
      originalTax: `${secondRate}.00`,
      remainingTax: `${secondRate}.00`,
      remainingGross: `1${secondRate}.00`,
    };
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill({ status: 201, json: createMockCreditNote({ id: CREDIT_NOTE_ID, originalInvoiceId: INVOICE_ID }) });
        return;
      }
      await route.fulfill({ json: { ...context, remainingLines: [...context.remainingLines, secondRemaining] } });
    });
    return second;
  }

  test('AUT-2950 WHEN 10 percent is entered and the unit switched THEN lines are filled and the total is converted', async ({ page }, testInfo) => {
    const problems = watchForErrors(page);
    const second = await mockTwoLineInvoice(page, '10');
    // 10 % of 100,00 net on each line: 12,00 gross at 20 % VAT plus 11,00 gross at 10 % VAT.
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes/distribution`), (route) =>
      route.fulfill({
        json: {
          lines: [INVOICE_ITEM_ID, second.id].map((originalItemId) => ({ originalItemId, netAmount: '10.00' })),
          discountNet: '20.00',
          discountGross: '23.00',
          eligibleNet: '200.00',
          totalGross: '23.00',
        },
      }),
    );
    const line = await openAmountMode(page);
    const secondLine = page.getByRole('dialog').locator(`#credit-line-amount-${second.id}`);
    const total = page.getByLabel(createDialog.totalDiscount, { exact: true });
    await page.getByRole('radio', { name: createDialog.unitPercent, exact: true }).click();
    await total.fill('10');
    await expect(line).toHaveValue('10,00');
    await expect(secondLine).toHaveValue('10,00');
    await expect(page.getByTestId('credit-note-preview-gross')).toContainText('23,00');
    await testInfo.attach('credit-note-total-percent-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    const gross = page.getByRole('radio', { name: createDialog.unitGross });
    await gross.click();
    await expect(gross).toBeChecked();
    await expect(total).toHaveValue('23,00');
    await expect(line).toHaveValue('10,00');
    await expect(secondLine).toHaveValue('10,00');
    await testInfo.attach('credit-note-total-converted-de-1280', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });

  test('AUT-2950 WHEN the total exceeds the remaining THEN the error shows and Create names the fix', async ({ page }, testInfo) => {
    await mockInvoice(page);
    await mockProposal(page);
    await openAmountMode(page);
    await page.getByLabel(createDialog.totalDiscount, { exact: true }).fill('500');

    await expect(page.getByRole('dialog').getByRole('alert')).toContainText(deErrorCode('CREDIT_LIMIT_EXCEEDED'));
    await expect(page.getByTestId('disabled-reason')).toHaveText(createDialog.discountBlocked);
    await expect(page.getByRole('button', { name: DE_FINANCE.actions.createDraft })).toBeDisabled();
    await testInfo.attach('credit-note-total-exceeds-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('AUT-2950 WHEN one item is returned by quantity and another line reduced THEN one draft carries both', async ({ page }, testInfo) => {
    const second = await mockTwoLineInvoice(page, '20');
    await openAmountMode(page);
    const dialog = page.getByRole('dialog');
    await dialog.locator(`#credit-line-quantity-${INVOICE_ITEM_ID}`).fill('1');
    await dialog.locator(`#credit-line-amount-${second.id}`).fill('20');
    // 1 of 2 oil filters (60,00) plus 20,00 net off the wiper blade (24,00)
    await expect(page.getByTestId('credit-note-preview-gross')).toContainText('84,00');
    await testInfo.attach('credit-note-quantity-and-amount-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    const posted = page.waitForRequest((request) => request.method() === 'POST' && request.url().includes('/credit-notes'));
    await page.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click();
    expect((await posted).postDataJSON().lines).toEqual([
      { originalItemId: INVOICE_ITEM_ID, quantity: '1' },
      { originalItemId: second.id, netAmount: '20.00' },
    ]);
  });

  test('WHEN a draft has an amount line THEN it reads as price reduction and autosave keeps netAmount', async ({ page }, testInfo) => {
    await mockShellApis(page);
    const problems = watchForErrors(page);
    const note = createMockCreditNote({
      id: CREDIT_NOTE_ID,
      originalInvoiceId: INVOICE_ID,
      totalNet: '20.00',
      totalTax: '4.00',
      totalGross: '24.00',
      items: [{ id: 'credit-item-1', originalInvoiceItemId: INVOICE_ITEM_ID, quantity: '0.000', snapshot: amountSnapshot }],
      remainingLines: [
        { originalItemId: INVOICE_ITEM_ID, remainingQuantity: '2.000', remainingNet: '100.00', remainingTax: '20.00', remainingGross: '120.00' },
      ],
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), async (route) => {
      if (route.request().method() === 'PATCH') {
        await route.fulfill({ json: { ...note, reason: 'Neuer Grund', version: 2 } });
        return;
      }
      await route.fulfill({ json: note });
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ json: finalizedInvoice }),
    );
    await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`);

    const main = page.getByRole('main');
    await expect(main.getByRole('cell', { name: 'Preisnachlass: Oil Filter' })).toBeVisible();
    await expect(main.locator(`#credit-line-quantity-${INVOICE_ITEM_ID}`)).toHaveCount(0);
    // AUT-2643: the remaining quantity of the original line (2) does not belong to a price reduction: Menge and Rest read "—".
    const reductionRow = main.getByRole('row').filter({ hasText: 'Preisnachlass: Oil Filter' });
    await expect(reductionRow.getByRole('cell').nth(1)).toHaveText('—');
    await expect(reductionRow.getByRole('cell').nth(2)).toHaveText('—');
    await testInfo.attach('aut-2643-credit-note-price-reduction-rest-dash-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    const patched = page.waitForRequest((request) => request.method() === 'PATCH');
    await main.getByLabel(DE_FINANCE.columns.reason).fill('Neuer Grund');
    expect((await patched).postDataJSON().lines).toEqual([{ originalItemId: INVOICE_ITEM_ID, netAmount: '20.00' }]);
    expect(problems).toEqual([]);
    await testInfo.attach('credit-note-amount-draft-detail-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
