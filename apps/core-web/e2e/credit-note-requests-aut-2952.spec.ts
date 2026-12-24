import { expect, test, type Page, type TestInfo } from './fixtures/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockCreditNote, createMockInvoiceCreditContext } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'

/** AUT-2952: the service advisor requests a credit note at the counter; accounting takes it over or rejects it. */
const INVOICE_ID = 'inv-2952'
const DRAFT_ID = 'cn-2952'

const invoice = {
  id: INVOICE_ID,
  invoice_number: 'RE-2026-0042',
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  customer_id: 'cust-2952',
  customer_credit_amount: '0.00',
  workshop_order_id: null,
  sales_order_id: null,
  customer: { id: 'cust-2952', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
  items: [
    { id: 'invoice-item-1', description: 'Oil Filter', quantity: '2', unit_price: '50', tax_rate: '20', line_discount_type: null, line_discount_value: null, line_total: '100', revenue_group_name: 'Parts' },
  ],
}

const openRequest = {
  id: 'req-1',
  invoiceId: INVOICE_ID,
  invoiceNumber: 'RE-2026-0042',
  customerName: 'Jane Doe',
  status: 'OPEN',
  mode: 'PARTIAL',
  reason: 'Filter returned',
  lines: [{ description: 'Oil Filter', quantity: '1.000', netAmount: null }],
  totalGross: '60.00',
  requestedByName: 'Sam Seller',
  requestedAt: '2026-09-22T09:00:00.000Z',
  rejectionReason: null,
  creditNoteId: null,
  creditNoteStatus: null,
  creditNumber: null,
}

const LOCALES = {
  de: { sales: deSales, finance: deFinance },
  en: { sales: enSales, finance: enFinance },
} as const
type Lang = keyof typeof LOCALES

async function setup(page: Page, role: 'SALES' | 'ACCOUNTING', lang: Lang, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await page.addInitScript(
    ([key, value, activeRole]) => {
      localStorage.setItem(key, value)
      localStorage.setItem('e2e-active-role', activeRole)
    },
    [UI_LANGUAGE_STORAGE_KEY, lang, role] as const,
  )
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockInvoice(page: Page, requests: () => object[]) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: invoice }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
    route.fulfill({ json: { ...createMockInvoiceCreditContext(), requests: requests() } }),
  )
}

async function mockQueue(page: Page, requests: () => object[]) {
  await mockCursorList(page, { path: '/api/credit-notes', rows: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/credit-note-requests'), (route) =>
    route.fulfill({ json: { data: requests(), total: requests().length } }),
  )
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const [lang, width] of [['de', 375], ['en', 1280]] as const) {
  const { sales, finance } = LOCALES[lang]
  const texts = finance.creditNotes.requests

  test(`WHEN SALES requests a position with a reason (${lang}, ${width}px) THEN the invoice shows it as requested`, async ({ page }, testInfo) => {
    const problems = await setup(page, 'SALES', lang, width)
    let requests: object[] = []
    let body: unknown
    await mockInvoice(page, () => requests)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-note-requests`), (route) => {
      body = route.request().postDataJSON()
      requests = [openRequest]
      return route.fulfill({ status: 201, json: openRequest })
    })
    await page.goto(`/sales/invoices/${INVOICE_ID}`)

    // SALES may ask but not create.
    await expect(page.getByRole('button', { name: sales.invoices.detail.creditNote, exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: sales.invoices.detail.requestCreditNote })).toBeVisible()
    await page.getByRole('button', { name: sales.invoices.detail.requestCreditNote }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(finance.columns.reason).fill('Filter returned')
    await dialog.getByRole('combobox').click()
    await page.getByRole('option', { name: finance.creditNotes.createDialog.modePartial }).click()
    await dialog.getByRole('textbox', { name: /Oil Filter/ }).fill('1')
    await attach(page, testInfo, `credit-note-request-dialog-${lang}-${width}`)
    await dialog.getByRole('button', { name: texts.dialog.submit }).click()

    await expect(dialog).toHaveCount(0)
    expect(body).toEqual({ mode: 'PARTIAL', reason: 'Filter returned', lines: [{ originalItemId: 'invoice-item-1', quantity: '1' }] })
    const card = page.getByTestId('invoice-credit-note-requests')
    await expect(card.getByText(texts.status.open, { exact: true })).toBeVisible()
    await expect(card).toContainText('Sam Seller')
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(problems).toEqual([])
    await card.scrollIntoViewIfNeeded()
    await attach(page, testInfo, `invoice-credit-note-requested-${lang}-${width}`)
  })

  test(`WHEN accounting takes over a request (${lang}, ${width}px) THEN the draft opens`, async ({ page }, testInfo) => {
    const problems = await setup(page, 'ACCOUNTING', lang, width)
    let requests: object[] = [openRequest]
    let conversions = 0
    await mockQueue(page, () => requests)
    const draft = createMockCreditNote({ id: DRAFT_ID, originalInvoiceId: INVOICE_ID, status: 'DRAFT', creditNumber: null, reason: 'Filter returned' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/credit-note-requests/req-1/convert'), (route) => {
      conversions += 1
      requests = []
      return route.fulfill({ status: 201, json: draft })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${DRAFT_ID}`), (route) => route.fulfill({ json: draft }))
    await mockInvoice(page, () => [])
    await page.goto('/finance/credit-notes')

    await expect(page.getByRole('heading', { name: texts.queueTitle.replace('{{total}}', '1') })).toBeVisible()
    await expect(page.getByText(/Sam Seller · .*22/)).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await attach(page, testInfo, `credit-note-request-queue-${lang}-${width}`)
    await page.getByRole('button', { name: texts.convert }).click()

    await expect(page).toHaveURL(new RegExp(`/finance/credit-notes/${DRAFT_ID}$`))
    expect(conversions).toBe(1)
    // A tall viewport, so the screenshot holds the loaded draft down to its position.
    await page.setViewportSize({ width, height: 1600 })
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('main').getByLabel(finance.columns.reason)).toHaveValue('Filter returned')
    await expect(page.getByRole('main').getByText('Oil Filter').filter({ visible: true }).first()).toBeInViewport()
    expect(problems).toEqual([])
    await attach(page, testInfo, `credit-note-request-converted-draft-${lang}-${width}`)
  })
}

test('WHEN SALES picks the request in Strg+K THEN the request dialog opens (de)', async ({ page }, testInfo) => {
  await setup(page, 'SALES', 'de', 1280)
  await mockInvoice(page, () => [])
  // The palette reads the workshop resources when it opens.
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill({ json: { mechanics: [], bays: [] } }))
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await expect(page.getByRole('button', { name: deSales.invoices.detail.requestCreditNote })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('option').and(page.locator('[data-action-id="invoice.requestCreditNote"]')).click()

  await expect(page.getByRole('dialog').getByLabel(deFinance.columns.reason)).toBeVisible()
  await attach(page, testInfo, 'credit-note-request-from-palette-de')
})

test('WHEN accounting rejects with a reason THEN the request leaves the queue (de, 375px)', async ({ page }, testInfo) => {
  const texts = deFinance.creditNotes.requests
  const problems = await setup(page, 'ACCOUNTING', 'de', 375)
  let requests: object[] = [openRequest]
  let body: unknown
  await mockQueue(page, () => requests)
  await page.route(AutoCorePage.apiRouteMatcher('/api/credit-note-requests/req-1/reject'), (route) => {
    body = route.request().postDataJSON()
    requests = []
    return route.fulfill({ status: 201, json: { ...openRequest, status: 'REJECTED' } })
  })
  await page.goto('/finance/credit-notes')
  await page.getByRole('button', { name: texts.reject }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: texts.reject })).toBeDisabled()
  await expect(dialog.getByText(texts.rejectDialog.reasonMissing)).toBeVisible()
  await attach(page, testInfo, 'credit-note-request-reject-dialog-de-375')
  await dialog.getByLabel(deFinance.columns.reason).fill('Schon verrechnet')
  await dialog.getByRole('button', { name: texts.reject }).click()

  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Filter returned')).toHaveCount(0)
  expect(body).toEqual({ reason: 'Schon verrechnet' })
  expect(problems).toEqual([])
  await attach(page, testInfo, 'credit-note-request-queue-empty-de-375')
})

test('WHEN a request was rejected or issued THEN SALES sees reason and number on the invoice (de, 375px)', async ({ page }, testInfo) => {
  const texts = deFinance.creditNotes.requests
  const problems = await setup(page, 'SALES', 'de', 375)
  await mockInvoice(page, () => [
    { ...openRequest, status: 'REJECTED', rejectionReason: 'Schon verrechnet' },
    { ...openRequest, id: 'req-2', status: 'CONVERTED', creditNoteId: DRAFT_ID, creditNoteStatus: 'FINALIZED', creditNumber: 'GS-2026-0004' },
  ])
  await page.goto(`/sales/invoices/${INVOICE_ID}`)

  const card = page.getByTestId('invoice-credit-note-requests')
  await expect(card).toContainText('Abgelehnt: Schon verrechnet')
  await expect(card.getByText(texts.status.issued, { exact: true })).toBeVisible()
  await expect(card.getByRole('link', { name: 'GS-2026-0004' })).toBeVisible()
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  expect(problems).toEqual([])
  await card.scrollIntoViewIfNeeded()
  await attach(page, testInfo, 'invoice-credit-note-request-states-de-375')
})

test('WHEN SALES opens the draft THEN neither save nor issue is offered (de)', async ({ page }, testInfo) => {
  await setup(page, 'SALES', 'de', 1280)
  const draft = createMockCreditNote({ id: DRAFT_ID, originalInvoiceId: INVOICE_ID, status: 'DRAFT', creditNumber: null, reason: 'Filter returned' })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${DRAFT_ID}`), (route) => route.fulfill({ json: draft }))
  await mockInvoice(page, () => [])
  await page.goto(`/finance/credit-notes/${DRAFT_ID}`)

  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('[data-action-id="creditNote.finalize"], [data-action-id="creditNote.void"]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: deFinance.actions.save })).toHaveCount(0)
  await attach(page, testInfo, 'credit-note-draft-read-only-sales-de')
})

test('WHEN the request fails THEN the dialog stays open and says so (de, 375px)', async ({ page }, testInfo) => {
  await setup(page, 'SALES', 'de', 375)
  await mockInvoice(page, () => [])
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-note-requests`), (route) =>
    route.fulfill({ status: 409, json: { statusCode: 409, code: 'CREDIT_LIMIT_EXCEEDED', message: 'No remaining creditable quantity is available.' } }),
  )
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await page.getByRole('button', { name: deSales.invoices.detail.requestCreditNote }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(deFinance.columns.reason).fill('Reklamation')
  await dialog.getByRole('button', { name: deFinance.creditNotes.requests.dialog.submit }).click()

  await expect(page.getByText(/übersteigt den noch gutschreibbaren Betrag/)).toBeVisible()
  await expect(dialog).toBeVisible()
  await attach(page, testInfo, 'credit-note-request-error-de-375')
})
