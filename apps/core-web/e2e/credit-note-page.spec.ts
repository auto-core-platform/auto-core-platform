import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { createMockCreditNote } from './utils/mock-factories'
import { expectWorkStartsHigh, pageOverflow } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

/** The credit note page as a whole: a draft to edit and an issued note with parts that have to come back. */
const INVOICE_ID = 'inv-cn-page'
const NOTE_ID = 'cn-page'
const PADS = { id: 'line-pads', description: 'Bremsbeläge vorne', price: '45.00', rate: '20.00' }
const BOOK = { id: 'line-book', description: 'Betriebsanleitung', price: '14.50', rate: '10.00' }

const customer = { id: 'cust-cn-page', type: 'PRIVATE', first_name: 'Jana', last_name: 'Muster', company_name: null, email: 'jana.muster@example.com', phone: null }

/** 2 x 45.00 at 20 % and 14.50 at 10 %: VAT 18.00 + 1.45. */
const invoice = {
  id: INVOICE_ID,
  invoice_number: 'RE-2026-0142',
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '104.50',
  total_tax: '19.45',
  total_gross: '123.95',
  tax_mode: 'STANDARD',
  customer_id: customer.id,
  customer,
  workshop_order_id: null,
  sales_order_id: null,
  items: [PADS, BOOK].map(({ id, description, price, rate }) => ({
    id, description, quantity: id === PADS.id ? '2' : '1', unit_price: price, tax_rate: rate, line_discount_type: null, line_discount_value: null,
    line_total: id === PADS.id ? '90.00' : price, catalog_item_id: id === PADS.id ? 'item-pads' : null, revenue_group_name: 'Teile',
  })),
}

const creditLine = ({ id, price, rate }: typeof PADS, tax: string) => ({
  id: `credit-${id}`, originalInvoiceItemId: id, quantity: '1.000', snapshot: { unit_price: price, tax_rate: rate, net: price, tax },
})

/** One pair of pads and the manual: 59.50 net, VAT 9.00 + 1.45. */
const note = (issued: boolean) =>
  createMockCreditNote({
    id: NOTE_ID,
    originalInvoiceId: INVOICE_ID,
    originalInvoiceNumber: 'RE-2026-0142',
    customerName: 'Jana Muster',
    status: issued ? 'FINALIZED' : 'DRAFT',
    creditNumber: issued ? 'GS-2026-0031' : null,
    pdfGeneratedAt: issued ? '2026-09-22T10:00:00.000Z' : null,
    reason: 'Falsches Teil geliefert',
    totalNet: '59.50',
    totalTax: '10.45',
    totalGross: '69.95',
    items: [creditLine(PADS, '9.00'), creditLine(BOOK, '1.45')],
    remainingLines: [
      { originalItemId: PADS.id, remainingQuantity: '2.000', remainingNet: '90.00', remainingTax: '18.00', remainingGross: '108.00' },
      { originalItemId: BOOK.id, remainingQuantity: '1.000', remainingNet: '14.50', remainingTax: '1.45', remainingGross: '15.95' },
    ],
  })

type View = { issued: boolean; width: number; height: number; dark: boolean }

async function open(page: Page, { issued, width, height, dark }: View, changed: Record<string, unknown> = {}) {
  const errors = trackErrors(page)
  await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' })
  await page.setViewportSize({ width, height })
  await mockScopeContextHandshake(page)
  const answers: Record<string, unknown> = {
    '/api/me/sites': [],
    '/api/saved-views': [],
    [`/api/sales/invoices/${INVOICE_ID}`]: invoice,
    [`/api/credit-notes/${NOTE_ID}`]: note(issued),
    [`/api/credit-notes/${NOTE_ID}/reversal`]: { blockedCode: null, paidOutAmount: '0.00', earlierMonth: false },
    [`/api/credit-notes/${NOTE_ID}/stock-returns`]: {
      creditNumber: 'GS-2026-0031',
      lines: [{ itemId: 'item-pads', creditedQuantity: '1', bookedQuantity: '0', remainingQuantity: '1', lastBookedAt: null }],
    },
    ...changed,
  }
  for (const [path, body] of Object.entries(answers)) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }))
  }
  await page.goto(`/finance/credit-notes/${NOTE_ID}`)
  await expect(page.locator('html')).toHaveClass(dark ? /dark/ : /^(?!.*dark)/)
  return errors
}

async function expectTotals(page: Page) {
  await expect(page.getByTestId('credit-note-total-net')).toContainText('59,50')
  await expect(page.getByTestId('credit-note-total-gross')).toContainText('69,95')
  await expect(page.getByTestId('credit-note-back-to-invoice')).toHaveText('RE-2026-0142')
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
}

const text = deFinance.creditNotes

for (const { name, ...view } of [
  { name: 'dark-1440', width: 1440, height: 900, dark: true },
  { name: '1440', width: 1440, height: 900, dark: false },
  { name: '390', width: 390, height: 844, dark: false },
]) {
  test(`WHEN a credit note draft is opened THEN reason, date and lines can be edited and finalizing is the main button (de-${name})`, async ({ page }, testInfo) => {
    const errors = await open(page, { ...view, issued: false })

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(text.title.draftPlain)
    await expect(new RecordPagePOM(page).mainAction).toHaveText(text.detail.actions.finalize)
    await expect(page.locator('#credit-note-reason')).toHaveValue('Falsches Teil geliefert')
    await expect(page.locator('#credit-note-date')).toHaveValue('22.09.2026')
    await expect(page.locator(`#credit-line-quantity-${PADS.id}`)).toHaveValue('1')
    await expectTotals(page)
    if (view.width === 390) await expectWorkStartsHigh(page, page.locator(`#credit-line-quantity-${PADS.id}`))
    expect(errors).toEqual([])
    await testInfo.attach(`credit-note-page-draft-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' })
  })

  test(`WHEN an issued credit note has parts to bring back THEN the booking is the main button and PDF and reversal stay in the title line (de-${name})`, async ({ page }, testInfo) => {
    const errors = await open(page, { ...view, issued: true })
    const record = new RecordPagePOM(page)

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('GS-2026-0031')
    await expect(page.getByTestId('credit-note-stock-return-hint')).toContainText(`1 × ${PADS.description}`)
    await expect(page.getByTestId('page-main-action').getByRole('link')).toHaveText(text.detail.stockReturn.action)
    await record.expectOnlyOffered(['creditNote.print', 'creditNote.reverse', 'inventoryItem.receive'])
    await expect(page.getByRole('textbox')).toHaveCount(0)
    await expectTotals(page)
    await testInfo.attach(`credit-note-page-issued-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' })
    if (view.width === 390) {
      await expectWorkStartsHigh(page, page.getByText(PADS.description))
      await expect(record.facts.getByRole('term')).toHaveText([text.detail.customer, text.detail.originalInvoice])
      await record.showAllFacts()
      await expect(record.facts.getByRole('term')).toHaveText([text.detail.customer, text.detail.originalInvoice, deFinance.columns.date, deFinance.columns.reason])
    }
    expect(errors).toEqual([])
  })
}

/** AUT-4541: the goods of a collective invoice stayed with the customer; one delivery is still open, one is billed again. */
const released = (number: number, invoiceNumber: string | null) => ({
  id: `delivery-${number}`,
  deliveryNumber: `LS-2026-00000${number}`,
  deliveryDate: invoice.date.slice(0, 10),
  salesOrderId: `so-${number}`,
  orderNumber: `SO-2026-100${number}`,
  openNet: invoiceNumber ? '0.00' : '45.00',
  recipient: { id: 'cust-wrong', name: 'Muster GmbH' },
  billable: invoiceNumber === null,
  invoice: invoiceNumber ? { id: 'inv-new', invoiceNumber } : null,
})

test('WHEN a billing error is issued THEN its deliveries are listed to be billed again and can get another recipient (de-375)', async ({ page }, testInfo) => {
  const errors = await open(page, { issued: true, width: 375, height: 844, dark: false }, {
    [`/api/sales/invoices/${INVOICE_ID}`]: { ...invoice, site_id: 'site-1' },
    [`/api/credit-notes/${NOTE_ID}`]: { ...note(true), billingError: true, releasedDeliveries: [released(1, null), released(2, 'RE-2026-0150')] },
    '/api/customers': { data: [{ id: 'cust-right', type: 'COMPANY', company_name: 'Probe KG' }], meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 } },
  })
  const changes: unknown[] = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/collective-invoices/recipient'), async (route) => {
    changes.push(route.request().postDataJSON())
    await route.fulfill({ status: 204 })
  })

  const card = page.getByTestId('credit-note-released-deliveries')
  await expect(card).toContainText('LS-2026-000001')
  await expect(card.getByRole('link', { name: 'RE-2026-0150' })).toBeVisible()
  await expect(card.getByRole('link', { name: text.detail.releasedDeliveries.toCollective })).toBeVisible()
  await expect(page.getByTestId('credit-note-stock-return-hint')).toHaveCount(0)
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  await testInfo.attach('credit-note-billing-error-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

  await new RecordPagePOM(page).run('creditNote.changeRecipient')
  const dialog = page.getByRole('dialog', { name: text.detail.changeRecipient.action })
  const submit = dialog.getByRole('button', { name: text.detail.changeRecipient.submit })
  await expect(submit).toBeDisabled()
  await testInfo.attach('credit-note-recipient-dialog-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

  await dialog.getByRole('combobox', { name: text.detail.changeRecipient.label }).click()
  await page.getByRole('option', { name: 'Probe KG' }).click()
  await submit.click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(() => changes).toEqual([{ creditNoteId: NOTE_ID, recipientCustomerId: 'cust-right' }])
  expect(errors).toEqual([])
})
