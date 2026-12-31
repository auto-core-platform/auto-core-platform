import { expect, test, type Locator, type Page } from './fixtures/test';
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

/** The same three lines as a collective invoice of two counter deliveries (AUT-4541). */
const collectiveInvoice = {
  ...invoice,
  origin: 'COLLECTIVE_COUNTER',
  collective_deliveries: [1, 2].map((number) => ({
    id: `delivery-${number}`,
    number: `LS-2026-00000${number}`,
    date: invoice.date.slice(0, 10),
    sales_order_id: `so-${number}`,
    order_number: `SO-2026-100${number}`,
  })),
  items: invoice.items.map((item, index) => ({ ...item, delivery_id: index === 0 ? 'delivery-1' : 'delivery-2' })),
};

/** Opens the dialog on a three-line invoice with a reason and returns the collected console and network problems. */
async function openWithReason(page: Page, body: typeof invoice = invoice) {
  const context = createMockInvoiceCreditContext({ remainingLines });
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
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: body }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) => route.fulfill({ json: context }));

  await page.goto(`/sales/invoices/${INVOICE_ID}?action=invoice.createCreditNote`);
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(DE_FINANCE.columns.reason).fill('Kulanz');
  return { dialog, problems };
}

async function openDialog(page: Page, mode: string) {
  const { dialog, problems } = await openWithReason(page);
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
    for (const input of await card.getByRole('textbox').all()) await expect(input).toBeInViewport({ ratio: 1 });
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
    await expect(async () => {
      expect((await sum.boundingBox())!.y).toBeLessThan((await create.boundingBox())!.y);
    }).toPass();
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
      await dialog.getByRole('textbox', { name: 'Nachlass für Bremsbeläge' }).fill('20');

      await expectCardsFit(page, dialog);
      await expectSumPinned(dialog);
      await expect(dialog.getByTestId('credit-note-preview-gross')).toContainText('24,00');
      expect(problems).toEqual([]);
      await dialog.getByTestId('credit-line-card').nth(1).scrollIntoViewIfNeeded();
      await testInfo.attach(`aut-2953-credit-note-amount-cards-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }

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

test('WHEN a collective invoice is credited THEN the cause has to be chosen, and a billing error credits the whole rest (375px)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 844 });
  const { dialog, problems } = await openWithReason(page, collectiveInvoice);
  const cause = dialog.getByRole('combobox', { name: texts.cause.label });
  const create = dialog.getByRole('button', { name: DE_FINANCE.actions.createDraft });
  await expect(create).toBeDisabled();
  await expect(create).toHaveAccessibleDescription(texts.cause.missing);

  await cause.click();
  await page.getByRole('option', { name: texts.cause.billingError }).click();
  await expect(create).toBeEnabled();
  await expect(dialog.getByRole('combobox')).toHaveCount(1);
  await expect(dialog.getByText(texts.cause.effect)).toBeVisible();
  await expect(dialog.getByTestId('credit-note-preview-gross')).toContainText('882,00');
  expect(await elementsPastTheScreen(page)).toEqual([]);
  expect(problems).toEqual([]);
  await testInfo.attach('credit-note-cause-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
});
