import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import { mockCursorList } from './utils/cursor-list-mock'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockCreditNote, createMockInvoiceCreditContext } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2549: invoices on a phone show lines as rows, and invoice and credit note numbers never break. */
const INVOICE_ID = 'inv-2549'
const INVOICE_NUMBER = 'RE-2026-0076'
const CREDIT_NUMBER = 'CN-2026-0004'

const customer = { id: 'cust-2549', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null }
const invoice = {
  id: INVOICE_ID,
  invoice_number: INVOICE_NUMBER,
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '154.00',
  total_tax: '29.80',
  total_gross: '183.80',
  tax_mode: 'STANDARD',
  allowed_tax_rates: [20, 13, 10, 0],
  customer_id: customer.id,
  customer,
  vehicle: { id: 'veh-2549', make: 'VW', model: 'Golf', year: 2019, plate: 'W-12345A' },
  workshop_order_id: null,
  sales_order_id: null,
  items: [
    { id: 'it-1', description: 'Bremsscheiben & Beläge vorne komplett', quantity: '2', unit_price: '80.00', line_discount_type: 'PERCENTAGE', line_discount_value: '10', tax_rate: 20 },
    { id: 'it-2', description: 'Reifenmontage', quantity: '1', unit_price: '10.00', tax_rate: 10 },
  ],
}

async function setup(page: Page, width: number) {
  await page.setViewportSize({ width, height: 812 })
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: invoice }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/settlement`), (route) =>
    route.fulfill({ json: { invoiceId: INVOICE_ID, invoiceStatus: 'FINALIZED', rksvMode: 'REQUIRED_EXTERNAL_KASSE', payment: null } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
    route.fulfill({
      json: createMockInvoiceCreditContext({
        // it-1 is uncredited (remaining = quantity), it-2 is partly credited.
        remainingLines: [
          { originalItemId: 'it-1', originalQuantity: '2.000', remainingQuantity: '2.000', remainingNet: '160.00', remainingTax: '32.00', remainingGross: '192.00' },
          { originalItemId: 'it-2', originalQuantity: '1.000', remainingQuantity: '0.500', remainingNet: '5.00', remainingTax: '0.50', remainingGross: '5.50' },
        ],
        creditNotes: [createMockCreditNote({ id: 'cn-2549', originalInvoiceId: INVOICE_ID, status: 'FINALIZED', creditNumber: CREDIT_NUMBER, reason: 'Falsche Menge verrechnet, Gutschrift nach Rücksprache mit dem Kunden' })],
      }),
    }),
  )
}

/** True when the text sits on a single line (its box is no taller than one line box). */
async function isOneLine(locator: ReturnType<Page['getByText']>) {
  // Measure only after web fonts are loaded, otherwise the line box widths still change.
  await locator.page().evaluate(() => document.fonts.ready)
  return locator.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    return range.getClientRects().length === 1
  })
}

for (const width of [375, 390]) {
  test(`WHEN the invoice detail opens at ${width}px THEN there is no horizontal scroll, every line shows its sum and the credit note number stays on one line`, async ({ page }, testInfo) => {
    await setup(page, width)
    await page.goto(`/sales/invoices/${INVOICE_ID}`)
    await expect(page.getByRole('heading', { level: 1, name: INVOICE_NUMBER })).toBeVisible()

    // Each line is a card; its values carry the column names.
    const lines = page.getByRole('table', { name: deSales.invoices.detail.lineItems }).getByRole('row').filter({ hasText: /€/ })
    const value = (line: number, name: string) => lines.nth(line).locator(`[data-label="${name}:"]`)
    const columns = deSales.invoices.detail.columns
    await expect(lines).toHaveCount(2)
    await expect(lines.first()).toContainText('Bremsscheiben & Beläge vorne komplett')
    await expect(lines.first()).toContainText(/2.*€\s80,00/)
    await expect(lines.first()).toContainText(/€\s144,00/)
    await expect(lines.nth(1)).toContainText(/€\s10,00/)
    // Rabatt appears only for the discounted line, USt only for the line off the standard rate.
    await expect(value(0, columns.discount)).toBeVisible()
    await expect(value(1, columns.discount)).toBeHidden()
    await expect(value(0, columns.tax)).toBeHidden()
    await expect(value(1, columns.tax)).toHaveText(/^10\s%$/)
    // Rest only for the partly credited line, never for an uncredited one.
    await expect(value(0, columns.remaining)).toBeHidden()
    await expect(value(1, columns.remaining)).toContainText('0,5')
    for (const index of [0, 1]) {
      const box = (await lines.nth(index).boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(width)
    }

    const creditLink = page.getByRole('link', { name: CREDIT_NUMBER })
    await creditLink.scrollIntoViewIfNeeded()
    expect(await isOneLine(creditLink)).toBe(true)
    await expect(page.getByText('Falsche Menge verrechnet')).toBeVisible()
    await expectNoPageScroll(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    await testInfo.attach(`invoice-detail-phone-lines-credit-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
}

test('WHEN the invoice list opens at 375px THEN each invoice number stays on one line', async ({ page }, testInfo) => {
  await setup(page, 375)
  await mockCursorList(page, {
    path: '/api/sales/invoices',
    rows: [invoice, { ...invoice, id: 'inv-2549-b', invoice_number: 'RE-2026-0077' }],
    unpaged: 'array',
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/credit-notes'), (route) => route.fulfill({ json: { data: [], meta: {} } }))
  await page.goto('/sales/invoices')
  const number = page.getByText(INVOICE_NUMBER, { exact: true })
  await expect(number).toBeVisible()
  await expect(page.getByText('RE-2026-0077', { exact: true })).toBeVisible()
  // Polled: the list rebuilds its cells while locale bundles still load, and a removed node has no line box at all.
  await expect.poll(() => isOneLine(number)).toBe(true)
  await expect.poll(() => isOneLine(page.getByText('RE-2026-0077', { exact: true }))).toBe(true)
  await expectNoPageScroll(page)
  await testInfo.attach('invoice-list-numbers-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

test('WHEN the invoice detail opens at 1280px THEN the Positionen table keeps all seven columns', async ({ page }, testInfo) => {
  await setup(page, 1280)
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: INVOICE_NUMBER })).toBeVisible()
  const table = page.getByRole('table')
  const { description, qty, remaining, unitPrice, discount, tax, total } = deSales.invoices.detail.columns
  for (const name of [description, qty, remaining, unitPrice, discount, tax, total]) {
    await expect(table.getByRole('columnheader', { name })).toBeVisible()
  }
  await expectNoPageScroll(page)
  await testInfo.attach('invoice-detail-table-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

for (const width of [375, 390]) {
  test(`WHEN a credit note draft opens at ${width}px THEN its lines are cards without horizontal scroll and the net amount is visible`, async ({ page }, testInfo) => {
    await setup(page, width)
    const note = createMockCreditNote({
      id: 'cn-2549-draft',
      originalInvoiceId: INVOICE_ID,
      status: 'DRAFT',
      creditNumber: null,
      originalInvoiceNumber: INVOICE_NUMBER,
      customerName: 'Jane Doe',
      totalNet: '85.00',
      totalTax: '16.50',
      totalGross: '101.50',
      items: [
        { id: 'ci-1', originalInvoiceItemId: 'it-1', quantity: '1.000', snapshot: { unit_price: '80.00', tax_rate: '20', net: '80.00' } },
        { id: 'ci-2', originalInvoiceItemId: 'it-2', quantity: '0.500', snapshot: { unit_price: '10.00', tax_rate: '10', net: '5.00' } },
      ],
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${note.id}`), (route) => route.fulfill({ json: note }))
    await page.goto(`/finance/credit-notes/${note.id}`)

    // Not the header row, which is only read out on a phone.
    const lines = page.getByRole('row').filter({ has: page.getByRole('cell') })
    await expect(lines).toHaveCount(2)
    await expect(lines.first()).toContainText('Bremsscheiben & Beläge vorne komplett')
    await expect(lines.first().getByRole('textbox')).toBeVisible()
    await lines.first().scrollIntoViewIfNeeded()
    const net = lines.first().getByRole('cell').filter({ hasText: /€\s80,00/ }).last()
    await expect(net).toBeInViewport({ ratio: 1 })
    await expectNoPageScroll(page)
    await testInfo.attach(`credit-note-draft-lines-phone-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
