import { test, expect, type Locator, type Page } from '@playwright/test';
import { mockScopeContextHandshake } from './utils/scope-context-handshake';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_FINANCE } from './helpers/de-finance';
import { controlsShorterThan44, elementsPastTheScreen, pageOverflow, PHONE_WIDTHS } from './utils/phone-layout';
import { createMockInvoiceCreditContext } from './utils/mock-factories';

const INVOICE_ID = 'invoice-cn-phone';
const texts = DE_FINANCE.creditNotes.createDialog;

const lines = [
  { id: 'item-1', description: 'Bremsscheiben vorne inklusive Montagematerial', quantity: '1', price: '480', net: '480.00', tax: '96.00', gross: '576.00' },
  { id: 'item-2', description: 'Bremsbeläge', quantity: '2', price: '60', net: '120.00', tax: '24.00', gross: '144.00' },
  { id: 'item-3', description: 'Arbeitszeit Bremsenservice', quantity: '1.5', price: '90', net: '135.00', tax: '27.00', gross: '162.00' },
];

const invoice = {
  id: INVOICE_ID,
  invoice_number: 'RE-2026-0043',
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '735.00',
  total_tax: '147.00',
  total_gross: '882.00',
  tax_mode: 'STANDARD',
  customer_id: 'customer-1',
  workshop_order_id: null,
  customer: { id: 'customer-1', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
  items: lines.map((line) => ({
    id: line.id,
    description: line.description,
    quantity: line.quantity,
    unit_price: line.price,
    tax_rate: '20',
    line_discount_type: null,
    line_discount_value: null,
    line_total: line.net,
    revenue_group_name: 'Parts',
  })),
};

const remainingLines = lines.map((line) => ({
  originalItemId: line.id,
  originalQuantity: line.quantity,
  originalNet: line.net,
  originalTax: line.tax,
  remainingQuantity: line.quantity,
  remainingNet: line.net,
  remainingTax: line.tax,
  remainingGross: line.gross,
}));

/** Opens the dialog on a three-line invoice and returns the collected console and network problems. */
async function openDialog(page: Page, mode: string, context = createMockInvoiceCreditContext({ remainingLines })) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
  });
  await mockScopeContextHandshake(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/settlement`), (route) =>
    route.fulfill({
      json: { invoiceId: INVOICE_ID, invoiceStatus: 'ISSUED', rksvMode: 'REQUIRED_EXTERNAL_KASSE', outstanding: '882.00', payment: null },
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: invoice }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) => route.fulfill({ json: context }));

  await page.goto(`/sales/invoices/${INVOICE_ID}?action=invoice.createCreditNote`);
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(DE_FINANCE.columns.reason).fill('Kulanz');
  await dialog.getByRole('combobox').first().click();
  await page.getByRole('option', { name: mode }).click();
  return { dialog, problems };
}

/** Input and gross amount of every card lie completely on screen, and nothing scrolls sideways. */
async function expectCardsFit(page: Page, dialog: Locator) {
  const cards = dialog.getByTestId('credit-line-card');
  await expect(cards).toHaveCount(3);
  await expect(dialog.getByRole('table')).toHaveCount(0);
  for (const card of await cards.all()) {
    await card.scrollIntoViewIfNeeded();
    await expect(card.getByRole('textbox')).toBeInViewport({ ratio: 1 });
    await expect(card.getByTestId('credit-line-gross')).toBeInViewport({ ratio: 1 });
  }
  expect(await elementsPastTheScreen(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  expect(await dialog.locator('.dialog-body').evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  expect(await controlsShorterThan44(dialog)).toEqual([]);
}

/** The sum is on screen above the buttons, whatever the body's scroll position. */
async function expectSumPinned(dialog: Locator) {
  const sum = dialog.getByTestId('credit-note-preview-gross');
  const create = dialog.getByRole('button', { name: DE_FINANCE.actions.createDraft });
  for (const top of [0, 100_000]) {
    await dialog.locator('.dialog-body').evaluate((node, value) => (node.scrollTop = value), top);
    await expect(sum).toBeInViewport({ ratio: 1 });
    await expect(create).toBeInViewport({ ratio: 1 });
    expect((await sum.boundingBox())!.y).toBeLessThan((await create.boundingBox())!.y);
  }
}

test.describe('Credit note dialog on the phone (AUT-2953)', () => {
  for (const width of PHONE_WIDTHS) {
    test(`WHEN a partial credit is typed at ${width}px THEN each line is a card with input, gross and a pinned sum`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      const { dialog, problems } = await openDialog(page, texts.modePartial);
      await dialog.getByRole('textbox', { name: /Bremsbeläge/ }).fill('1');

      await expectCardsFit(page, dialog);
      await expectSumPinned(dialog);
      await expect(dialog.getByTestId('credit-note-preview-gross')).toContainText('72,00');
      expect(problems).toEqual([]);
      await dialog.locator('.dialog-body').evaluate((node) => (node.scrollTop = 0));
      await dialog.getByTestId('credit-line-card').nth(1).scrollIntoViewIfNeeded();
      await testInfo.attach(`aut-2953-credit-note-partial-cards-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test(`WHEN a price reduction is typed at ${width}px THEN each line is a card with input, gross and a pinned sum`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      const { dialog, problems } = await openDialog(page, texts.modeAmount);
      await dialog.getByRole('textbox', { name: /Bremsbeläge/ }).fill('20');

      await expectCardsFit(page, dialog);
      await expectSumPinned(dialog);
      await expect(dialog.getByTestId('credit-note-preview-gross')).toContainText('24,00');
      expect(problems).toEqual([]);
      await dialog.getByTestId('credit-line-card').nth(1).scrollIntoViewIfNeeded();
      await testInfo.attach(`aut-2953-credit-note-amount-cards-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }

  test('WHEN too many units are typed at 375px THEN the card shows the error without sideways scrolling', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 844 });
    const { dialog, problems } = await openDialog(page, texts.modePartial);
    await dialog.getByRole('textbox', { name: /Bremsbeläge/ }).fill('9');

    const card = dialog.getByTestId('credit-line-card').nth(1);
    await expect(card.getByRole('alert')).toBeVisible();
    await card.scrollIntoViewIfNeeded();
    await expectCardsFit(page, dialog);
    expect(problems).toEqual([]);
    await card.scrollIntoViewIfNeeded();
    await testInfo.attach('aut-2953-credit-note-card-error-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN no quantity is left at 375px THEN the empty state shows instead of cards', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 844 });
    const { dialog, problems } = await openDialog(page, texts.modePartial, createMockInvoiceCreditContext({ remainingLines: [] }));

    await expect(dialog.getByText(texts.noPartialLines)).toBeInViewport();
    await expect(dialog.getByTestId('credit-line-card')).toHaveCount(0);
    expect(problems).toEqual([]);
    await testInfo.attach('aut-2953-credit-note-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  for (const viewport of [{ width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
    test(`WHEN the dialog is opened at ${viewport.width}px THEN the table with gross column and the sum show`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const { dialog, problems } = await openDialog(page, texts.modePartial);
      await dialog.getByRole('textbox', { name: /Bremsbeläge/ }).fill('1');

      await expect(dialog.getByTestId('credit-line-card')).toHaveCount(0);
      await expect(dialog.getByRole('columnheader', { name: texts.lineGross })).toBeInViewport({ ratio: 1 });
      await expectSumPinned(dialog);
      expect(await elementsPastTheScreen(page)).toEqual([]);
      expect(problems).toEqual([]);
      await testInfo.attach(`aut-2953-credit-note-table-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }
});
