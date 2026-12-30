import { expect, test, type Locator, type Page } from './fixtures/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { createMockCreditNote, createMockInvoiceCreditContext } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { heightOf } from './utils/height-of'
import { deErrorCode } from './helpers/de-errors'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

/** AUT-2954: a credit note issued by mistake gets a counter document, "Storno der Gutschrift". */
const INVOICE_ID = 'inv-2954'
const NOTE_ID = 'cn-2954'
const ITEM_ID = 'item-2954'
const LINES = [{ originalItemId: ITEM_ID, remainingQuantity: '0.000', remainingNet: '0.00', remainingTax: '0.00', remainingGross: '0.00' }]

const invoice = {
  id: INVOICE_ID,
  invoice_number: 'RE-2026-0074',
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  customer_id: 'cust-2954',
  vehicle_sale_id: null,
  workshop_order_id: null,
  sales_order_id: null,
  customer: { id: 'cust-2954', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
  items: [{ id: ITEM_ID, description: 'Bremsbeläge', quantity: '1', unit_price: '100', tax_rate: '20', line_discount_type: null, line_discount_value: null, line_total: '100', revenue_group_name: 'Parts' }],
}

const reversalState = (over: Record<string, unknown> = {}) => ({ blockedCode: null, paidOutAmount: '0.00', earlierMonth: false, ...over })

async function open(page: Page, state: Record<string, unknown>) {
  await page.setViewportSize({ width: 375, height: 900 })
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, 'de'])
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: invoice }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
    route.fulfill({ json: createMockInvoiceCreditContext({ remainingLines: LINES }) }),
  )
  const base = createMockCreditNote({
    id: NOTE_ID,
    originalInvoiceId: INVOICE_ID,
    status: 'FINALIZED',
    creditNumber: 'CN-2026-0025',
    reason: 'Falsche Rechnung',
    totalNet: '100.00',
    totalTax: '20.00',
    totalGross: '120.00',
    originalInvoiceNumber: 'RE-2026-0074',
    customerName: 'Jane Doe',
    pdfGeneratedAt: '2026-09-22T10:00:00.000Z',
    items: [{ id: 'ci-1', originalInvoiceItemId: ITEM_ID, quantity: '1.000', snapshot: null }],
    remainingLines: LINES,
  })
  const note = { current: base as Record<string, unknown> }
  const posted: unknown[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${NOTE_ID}`), (route) => route.fulfill({ json: note.current }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${NOTE_ID}/reversal`), (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: state })
    posted.push(route.request().postDataJSON())
    note.current = { ...base, status: 'REVERSED', version: 2, reversalNumber: 'ST-GS-2026-0001', reversalDate: '2026-09-23' }
    return route.fulfill({ status: 201, json: note.current })
  })
  await page.goto(`/finance/credit-notes/${NOTE_ID}`)
  return { posted }
}

/** Centers the box in the viewport (with room below it) so the fixed phone nav does not cover its text. */
async function showMidScreen(page: Page, box: Locator) {
  await page.evaluate(() => {
    document.body.style.paddingBottom = '600px'
  })
  await box.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await expect(box).toBeInViewport({ ratio: 1 })
}

const de = deFinance.creditNotes.reversal

/** Console errors, page errors and 4xx/5xx answers of the flow. */
function trackErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`page: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

const paidOut = () => reversalState({ paidOutAmount: '120.00', earlierMonth: true })

const REVERSE = 'creditNote.reverse'

test('WHEN money of the credit note was paid out THEN the question before the reversal names the amount and the month', async ({ page }, testInfo) => {
  const { posted } = await open(page, paidOut())
  const record = new RecordPagePOM(page)

  await expect.poll(heightOf(await record.step(REVERSE))).toBeGreaterThanOrEqual(44)
  await record.run(REVERSE)

  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('120,00')
  await expect(dialog).toContainText(de.earlierMonth)
  expect(posted).toHaveLength(0)
  await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0)
  await testInfo.attach('credit-reversal-question-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the vehicle was resold THEN the reversal is blocked and says why', async ({ page }, testInfo) => {
  await open(page, reversalState({ blockedCode: 'CREDIT_NOTE_REVERSAL_VEHICLE_RESOLD' }))
  const record = new RecordPagePOM(page)

  await record.expectBlocked(REVERSE, deErrorCode('CREDIT_NOTE_REVERSAL_VEHICLE_RESOLD'))
  await expect(await record.step(REVERSE)).toBeInViewport()
  await testInfo.attach('credit-reversal-blocked-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the reversal is confirmed THEN the page names the counter document and offers its PDF', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  const { posted } = await open(page, paidOut())

  const record = new RecordPagePOM(page)
  await record.run(REVERSE)
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('120,00')
  expect(posted).toHaveLength(0)
  await dialog.getByRole('button', { name: de.confirm }).click()

  const done = page.getByTestId('credit-note-reversed')
  await expect(done).toContainText('ST-GS-2026-0001')
  await record.expectOffered('creditNote.reversalPdf')
  await record.expectNotOffered(REVERSE)
  expect(posted).toEqual([{ expectedVersion: 1, confirmedPayoutAmount: '120.00' }])
  await expect(page.getByText(de.toast.done)).toBeHidden({ timeout: 15_000 })
  // The dialog gives the focus back; a tooltip there would cover the header.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await showMidScreen(page, done)
  await testInfo.attach('credit-reversal-done-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(problems).toEqual([])
})
