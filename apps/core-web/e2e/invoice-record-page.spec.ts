import { expect, test, type Page } from './fixtures/test'
import { InvoicePaymentPOM } from './pom/InvoicePaymentPOM'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { createMockCreditNote, createMockInvoiceCreditContext, createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll, expectWorkStartsHigh } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

/** AUT-4759: the invoice on the page kit. The bar at the end holds the amounts and the one step that comes next. */
const INVOICE_ID = 'inv-page'
const euro = (amount: string) => new RegExp(`(?<![\\d.])€\\s${amount.replace('.', '\\.')}(?!\\d)`)
const DAY = 86_400_000
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY).toISOString()

const customer = { id: 'cust-page', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: 'jane@example.com', phone: '+43 660 1234567' }
const line = (id: string, description: string, quantity: string, unit_price: string, tax_rate: number) => ({ id, description, quantity, unit_price, tax_rate })

const base = {
  id: INVOICE_ID,
  status: 'ISSUED',
  invoice_number: 'RE-2026-0120',
  date: daysFromNow(-3),
  due_date: daysFromNow(11),
  payment_terms: { days: 14, text: 'Zahlbar innerhalb von 14 Tagen ohne Abzug.' },
  tax_mode: 'STANDARD',
  allowed_tax_rates: [20, 13, 10, 0],
  customer_id: customer.id,
  customer,
  vehicle_id: 'veh-page',
  vehicle: { id: 'veh-page', make: 'VW', model: 'Golf', year: 2019, plate: 'W-12345A' },
  workshop_order_id: null,
  sales_order_id: null,
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_breakdown: [{ rate: '20.00', net: '100.00', tax: '20.00', gross: '120.00' }],
  credited_amount: '0.00',
  paid_amount: '0.00',
  outstanding_amount: '120.00',
  customer_credit_amount: '0.00',
  items: [line('l1', 'Ölwechsel mit Filter', '1', '100.00', 20)],
}

/** 30.00 off 256.30 at 20 % and 73.05 at 10 %: the discount is shared in proportion, VAT rounded per rate. */
const twoRates = {
  ...base,
  total_net: '299.35',
  total_tax: '53.23',
  total_gross: '352.58',
  outstanding_amount: '352.58',
  invoice_discount: { subtotal: '329.35', amount: '30.00', rates: [{ rate: '20.00', amount: '23.34' }, { rate: '10.00', amount: '6.66' }] },
  tax_breakdown: [
    { rate: '20.00', net: '232.96', tax: '46.59', gross: '279.55' },
    { rate: '10.00', net: '66.39', tax: '6.64', gross: '73.03' },
  ],
  items: [
    line('l1', 'Bremsscheiben und Beläge vorne', '2', '80.00', 20),
    line('l2', 'Arbeitszeit Bremse', '1.5', '64.20', 20),
    line('l3', 'Fachbuch Fahrzeugpflege', '1', '73.05', 10),
  ],
}

type Scenario = { width?: number; dark?: boolean; settlement?: object; creditContext?: object }

type Invoice = Omit<typeof base, 'workshop_order_id'> & Record<string, unknown>

async function mockInvoice(page: Page, invoice: Invoice, { width = 1440, dark = true, settlement = {}, creditContext }: Scenario = {}) {
  await page.setViewportSize({ width, height: width < 768 ? 844 : 900 })
  await page.addInitScript((theme) => window.localStorage.setItem('acp-theme', theme), dark ? 'dark' : 'light')
  await mockScopeContextHandshake(page)
  const json = (path: string, body: unknown) => page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }))
  await json('/api/me/sites', [])
  await json('/api/saved-views', [])
  await json(`/api/sales/invoices/${INVOICE_ID}`, invoice)
  await json(`/api/invoices/${INVOICE_ID}/settlement`, {
    invoiceId: INVOICE_ID, invoiceStatus: invoice.status, rksvMode: 'REQUIRED_EXTERNAL_KASSE',
    outstanding: invoice.outstanding_amount, payment: null, bankPayments: [], ...settlement,
  })
  await json(`/api/invoices/${INVOICE_ID}/credit-notes`, creditContext ?? createMockInvoiceCreditContext({ remainingLines: [] }))
  await json(`/api/invoices/${INVOICE_ID}/deliveries`, {
    deliveries: [], draft: { recipientEmail: customer.email, message: '', attachmentName: 'RE-2026-0120.pdf', eInvoice: false },
  })
}

async function openInvoice(page: Page, invoice: Invoice, scenario: Scenario = {}) {
  const { dark = true } = scenario
  await mockInvoice(page, invoice, scenario)
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0120' })).toBeVisible()
  await expect(page.locator('html')).toHaveClass(dark ? /\bdark\b/ : /^(?!.*\bdark\b)/)
}

const picture = async (page: Page) => ({ body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png' })
const transfer = (amount: string) => ({ id: 'bank-1', method: 'BANK_TRANSFER', status: 'SETTLED', amount, currency: 'EUR', bookingDate: '2026-12-21', reference: 'BNK-REF-120' })
const partlyCredited = createMockInvoiceCreditContext({
  coverageStatus: 'PARTIALLY_CREDITED',
  remainingLines: [],
  creditNotes: [
    createMockCreditNote({
      id: 'cn-page', originalInvoiceId: INVOICE_ID, status: 'FINALIZED', creditNumber: 'GS-2026-0007', reason: 'Filter nicht verbaut', totalNet: '33.33', totalTax: '6.67', totalGross: '40.00',
    }),
  ],
})
const mainStep = (page: Page) => new RecordPagePOM(page).mainAction

for (const { width, dark } of [{ width: 1440, dark: true }, { width: 390, dark: true }, { width: 1440, dark: false }, { width: 390, dark: false }]) {
  const look = `${dark ? 'dark-' : ''}de-${width}`
  test(`WHEN an invoice with two VAT rates and a discount opens THEN every amount is the one of the server (${look})`, async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await openInvoice(page, twoRates, { width, dark })
    const money = new InvoicePaymentPOM(page)
    await expect(money.amount('Rabatt auf die Rechnung')).toContainText(/-€\s30,00$/)
    await expect(money.amount('davon auf 20 % USt')).toContainText(/-€\s23,34$/)
    await expect(money.amount('davon auf 10 % USt')).toContainText(/-€\s6,66$/)
    await expect(money.amount('Netto')).toContainText(euro('299,35'))
    await expect(money.amount(/^USt 20\s%/)).toHaveText(/\(Netto €\s232,96\)\s*€\s46,59$/)
    await expect(money.amount(/^USt 10\s%/)).toHaveText(/\(Netto €\s66,39\)\s*€\s6,64$/)
    await expect(money.amount('Brutto')).toContainText(euro('352,58'))
    await expect(mainStep(page)).toHaveAttribute('data-action-id', 'invoice.send')
    await expectNoPageScroll(page)
    if (width === 390) await expectWorkStartsHigh(page, page.getByRole('table'))
    expect(problems).toEqual([])
    await testInfo.attach(`invoice-page-two-rates-discount-${look}`, await picture(page))
  })
}

for (const { width, dark } of [{ width: 1440, dark: true }, { width: 1280, dark: false }, { width: 375, dark: true }]) {
  const look = `${dark ? 'dark-' : ''}de-${width}`
  test(`WHEN 40,00 of 120,00 was credited and 80,00 paid THEN the bar adds up to 0,00 (AUT-4453, ${look})`, async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await openInvoice(
      page,
      { ...base, status: 'PAID', credited_amount: '40.00', paid_amount: '80.00', outstanding_amount: '0.00' },
      {
        width, dark, settlement: { bankPayments: [transfer('80.00')] },
        creditContext: partlyCredited,
      },
    )
    const money = new InvoicePaymentPOM(page)
    await expect(money.amount('Brutto')).toContainText(euro('120,00'))
    await expect(money.amount('Gutgeschrieben')).toContainText(/-€\s40,00$/)
    await expect(money.amount('Bezahlt')).toContainText(euro('80,00'))
    await expect(money.amount('Offen')).toContainText(euro('0,00'))
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach(`invoice-page-partial-credit-${look}`, await picture(page))
  })
}

test('WHEN too much was paid THEN the notice names the credit and no wrong open amount shows', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await openInvoice(
    page,
    { ...base, status: 'PAID', credited_amount: '40.00', paid_amount: '120.00', outstanding_amount: '0.00', customer_credit_amount: '40.00' },
    { settlement: { bankPayments: [transfer('120.00')], invoiceCredit: '40.00' }, creditContext: partlyCredited },
  )
  const money = new InvoicePaymentPOM(page)
  await expect(page.getByTestId('customer-credit-notice')).toContainText(euro('40,00'))
  await expect(money.amount('Offen')).toHaveCount(0)
  await expect(money.step('invoice.payoutCredit')).toBeVisible()
  await expectNoPageScroll(page)
  expect(problems).toEqual([])
  await testInfo.attach('invoice-page-credit-balance-dark-de-1440', await picture(page))
})

test('WHEN the rest is overdue THEN recording the transfer is the main step, also with Ctrl+Enter', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await openInvoice(
    page,
    { ...base, due_date: daysFromNow(-14), paid_amount: '50.00', outstanding_amount: '70.00' },
    { width: 390, settlement: { bankPayments: [transfer('50.00')] } },
  )
  await expect(page.getByText('Überfällig · 14 Tage')).toBeVisible()
  await expect(new InvoicePaymentPOM(page).amount('Offen')).toContainText(euro('70,00'))
  await expect(mainStep(page)).toHaveAttribute('data-action-id', 'invoice.recordTransfer')
  await expectNoPageScroll(page)
  await testInfo.attach('invoice-page-overdue-rest-dark-de-390', await picture(page))
  await page.keyboard.press('Control+Enter')
  await expect(page.getByRole('dialog').getByLabel('Betrag (EUR)')).toHaveValue('70,00')
  expect(problems).toEqual([])
})

test('WHEN the invoice is paid and the car is still here THEN handing it over is the main step', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  const order = createMockWorkshopOrder({ id: 'wo-page', order_number: 'WO-2026-0033', status: 'INVOICED' })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-page'), (route) => route.fulfill({ json: order }))
  await openInvoice(
    page,
    { ...base, status: 'PAID', workshop_order_id: 'wo-page', paid_amount: '120.00', outstanding_amount: '0.00' },
    { settlement: { bankPayments: [transfer('120.00')] } },
  )
  await expect(mainStep(page)).toHaveAttribute('data-action-id', 'workOrder.vehicleHandover')
  await expect(page.getByRole('link', { name: 'WO-2026-0033' })).toBeVisible()
  await expectNoPageScroll(page)
  expect(problems).toEqual([])
  await testInfo.attach('invoice-page-paid-handover-dark-de-1440', await picture(page))
})

test('WHEN the invoice does not load THEN the page says so, and the second try shows it', async ({ page }, testInfo) => {
  let failing = true
  await mockInvoice(page, base, { width: 390 })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
    failing ? route.fulfill({ status: 500, json: { statusCode: 500, code: 'HTTP_500', message: 'boom' } }) : route.fulfill({ json: base }),
  )
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  const retry = page.getByRole('main').getByRole('button', { name: 'Erneut versuchen' })
  await expect(retry).toBeVisible()
  await expect(page.getByText('Rechnung konnte nicht geladen werden.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Zurück zu Verkaufsrechnungen' })).toHaveAttribute('href', '/sales/invoices')
  await testInfo.attach('invoice-page-load-failed-dark-de-390', await picture(page))
  failing = false
  await retry.click()
  await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0120' })).toBeVisible()
})
