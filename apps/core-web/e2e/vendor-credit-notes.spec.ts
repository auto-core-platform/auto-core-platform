import { expect, test, type Page, type TestInfo } from './fixtures/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import { mockPurchaseInvoiceSummary } from './utils/purchase-invoice-summary-mock'
import { trackErrors } from './utils/track-errors'

/** AUT-2779: record a supplier credit note, see it as credit, offset it against a bill and reverse that. */
const t = deFinance.vendorCredit
const BILL_ID = 'bill-credit-1'
const VENDOR_ID = 'v-credit'
const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile GmbH' })
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const today = () => new Date().toISOString().slice(0, 10)
const euro = (value: number) => value.toFixed(2)

type Payment = Record<string, unknown> & { id: string; amount: string; cancelled_at: string | null }

/** Stateful server stand-in: one posted bill of 100 and the credit notes of its supplier. */
async function mockServer(page: Page, opts: { duplicate?: boolean; withCredit?: boolean } = {}) {
  const payments: Payment[] = []
  let costType: string | null = 'PARTS'
  const notes: { id: string; number: string; total: number }[] = opts.withCredit ? [{ id: 'note-1', number: 'GS-2026-7', total: 60 }] : []
  const posts: string[] = []
  const used = () => payments.filter((p) => !p.cancelled_at).reduce((sum, p) => sum + Number(p.amount), 0)
  const views = () =>
    notes.map((note) => ({
      id: note.id,
      vendor_id: VENDOR_ID,
      vendor_name: vendor.name,
      credit_number: note.number,
      credit_date: `${today()}T00:00:00.000Z`,
      total_amount: euro(note.total),
      remaining_amount: euro(note.total - used()),
      tax_rate: '20.00',
      tax_code: 'DOMESTIC',
      cost_type: costType,
      purchase_invoice_id: null,
      purchase_invoice_number: null,
      document_filename: 'gutschrift.pdf',
    }))
  const bill = () => ({
    ...createMockPurchaseBill({ id: BILL_ID, vendor_invoice_number: 'ER-77', vendor, vendor_id: VENDOR_ID, status: 'POSTED', total_amount: '100.00' }),
    paid_amount: euro(used()),
    open_amount: euro(100 - used()),
    payments,
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => route.fulfill(json(bill())))
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/purchase-invoices/${BILL_ID}/payments/[^/]+/cancel`)), (route) => {
    payments[0].cancelled_at = new Date().toISOString()
    payments[0].cancel_reason = 'Falsche Rechnung'
    payments[0].cancelled_by_user = payments[0].recorded_by_user
    return route.fulfill(json(bill()))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendor-credit-notes/cost-type-proposal'), (route) =>
    route.fulfill(json({ cost_type: 'PARTS', several: true })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendor-credit-notes'), (route) => {
    if (route.request().method() === 'GET') {
      const openOnly = new URL(route.request().url()).searchParams.get('openOnly') === 'true'
      const rows = views().filter((view) => !openOnly || view.remaining_amount !== '0.00')
      const openTotal = euro(views().reduce((sum, view) => sum + Number(view.remaining_amount), 0))
      const meta = { page: 1, pageSize: 20, totalCount: rows.length, pageCount: rows.length ? 1 : 0, hasMore: false }
      return route.fulfill(json({ data: rows, meta, open_total: openTotal }))
    }
    posts.push(route.request().postDataBuffer()?.toString('utf8') ?? '')
    if (opts.duplicate) return route.fulfill(json({ code: 'VENDOR_CREDIT_NOTE_DUPLICATE_NUMBER', message: 'x' }, 409))
    notes.push({ id: 'note-new', number: 'GS-NEU', total: 60 })
    return route.fulfill(json(views().at(-1), 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp('/api/vendor-credit-notes/[^/]+/cost-type')), (route) => {
    costType = (route.request().postDataJSON() as { costType: string | null }).costType
    return route.fulfill(json(views()[0]))
  })
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp('/api/vendor-credit-notes/[^/]+/offsets')), (route) => {
    const body = route.request().postDataJSON() as { amount: number }
    payments.push({
      id: 'pay-offset',
      paid_at: `${today()}T00:00:00.000Z`,
      amount: euro(body.amount),
      discount_amount: '0.00',
      note: null,
      recorded_by_user: { firstName: 'Anna', lastName: 'Buch', email: 'anna@example.com' },
      vendor_credit_note: { credit_number: notes[0].number },
      cancelled_at: null,
      cancelled_by_user: null,
      cancel_reason: null,
      createdAt: new Date().toISOString(),
    })
    return route.fulfill(json(views()[0], 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill(json(vendor)))
  for (const path of ['articles', 'bank-history']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/${path}`), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) =>
    route.fulfill(json({ data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/payables`), (route) => {
    const credit = notes.reduce((sum, note) => sum + note.total, 0) - used()
    return route.fulfill(
      json({ open_amount: euro(-credit), overdue_amount: '0.00', open_count: 0, overdue_count: 0, credit_amount: euro(credit) }),
    )
  })
  return { posts }
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

async function openBill(page: Page) {
  await new AutoCorePage(page, 'Rechnung').navigate(`/purchase-bills/${BILL_ID}`)
  await expect(page.getByRole('heading', { name: 'ER-77' })).toBeVisible()
}

async function fillCreditForm(page: Page) {
  await page.getByRole('button', { name: t.record }).click()
  const dialog = page.getByRole('dialog')
  const save = dialog.getByRole('button', { name: t.form.save })
  await expect(save).toBeDisabled()
  await expect(dialog.getByTestId('disabled-reason')).toHaveText(t.form.incomplete)
  await dialog.getByLabel(t.form.number).fill('GS-NEU')
  await dialog.getByLabel(t.form.amount).fill('60,00')
  await dialog.getByLabel(t.form.document).setInputFiles({ name: 'gutschrift.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') })
  await expect(save).toBeEnabled()
  return { dialog, save }
}

for (const width of [375, 1280]) {
  test.describe(`Lieferantengutschriften (AUT-2779) at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('records a credit note with its document for a bill', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const server = await mockServer(page)
      await openBill(page)

      const { dialog, save } = await fillCreditForm(page)
      expect(await pageOverflow(page)).toBe(0)
      expect(await controlsShorterThan44(dialog)).toEqual([])
      await attach(testInfo, `vendor-credit-form-filled-de-${width}`, page)
      await save.click()

      await expect(page.getByText(t.form.saved)).toBeVisible()
      expect(server.posts[0]).toContain('GS-NEU')
      expect(server.posts[0]).toContain(BILL_ID)
      expect(server.posts[0]).toContain('filename="gutschrift.pdf"')
      // The new credit can be offset right away.
      await expect(page.getByRole('button', { name: t.offset.title })).toBeVisible()
      await attach(testInfo, `vendor-credit-recorded-de-${width}`, page)
      expect(errors).toEqual([])
    })

    test('shows why saving failed for a number that exists already', async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 409, urlSuffix: '/api/vendor-credit-notes' })
      await mockServer(page, { duplicate: true })
      await openBill(page)

      const { dialog, save } = await fillCreditForm(page)
      await save.click()

      await expect(dialog.getByRole('alert')).toHaveText(deErrors.codes.VENDOR_CREDIT_NOTE_DUPLICATE_NUMBER)
      await attach(testInfo, `vendor-credit-duplicate-de-${width}`, page)
      expect(errors).toEqual([])
    })

    test('offsets the credit against the bill and reverses it again', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockServer(page, { withCredit: true })
      await openBill(page)
      // Tall enough that the bill total and the payment history share one screenshot.
      await page.setViewportSize({ width, height: 1200 })

      await page.getByRole('button', { name: t.offset.title }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByLabel(t.offset.amount)).toHaveValue('60,00')
      await dialog.getByLabel(t.offset.amount).fill('70')
      await expect(dialog.getByRole('button', { name: t.offset.save })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toContainText('60,00')
      await attach(testInfo, `vendor-credit-offset-too-high-de-${width}`, page)
      await dialog.getByLabel(t.offset.amount).fill('60')
      await dialog.getByRole('button', { name: t.offset.save }).click()

      const row = page.getByTestId('purchase-payment-pay-offset')
      await expect(row).toContainText('GS-2026-7')
      await expect(page.locator('main')).toContainText('40,00')
      await expect(page.getByRole('button', { name: t.offset.title })).toHaveCount(0)
      await attach(testInfo, `vendor-credit-offset-booked-de-${width}`, page)

      await row.getByRole('button', { name: deFinance.purchaseBills.payment.cancel }).click()
      await page.getByRole('dialog').getByLabel(deFinance.purchaseBills.payment.cancelReason).fill('Falsche Rechnung')
      await page.getByRole('dialog').getByRole('button', { name: deFinance.purchaseBills.payment.cancelConfirm }).click()

      await expect(row).toContainText('Falsche Rechnung')
      await expect(page.getByRole('button', { name: t.offset.title })).toBeVisible()
      await attach(testInfo, `vendor-credit-offset-reversed-de-${width}`, page)
      expect(errors).toEqual([])
    })

    test('lists the credit under payables with its sum', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockServer(page, { withCredit: true })
      await mockCursorList(page, { path: '/api/purchase-invoices', rows: [], filterRows: (rows) => rows })
      await mockPurchaseInvoiceSummary(page)
      await new AutoCorePage(page, deFinance.payables.title).navigate('/finance/payables')

      const section = page.getByTestId('payables-credit')
      await expect(section.getByRole('heading')).toContainText('60,00')
      await expect(section).toContainText('GS-2026-7')
      await expect(section).toContainText('Teile GmbH')
      expect(await pageOverflow(page)).toBe(0)
      await attach(testInfo, `vendor-credit-payables-de-${width}`, page)
      expect(errors).toEqual([])
    })

    test('supplier page: empty state, then a credit balance that lowers the total', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockServer(page)
      await new AutoCorePage(page, vendor.name).navigate(`/vendors/${VENDOR_ID}`)

      const card = page.getByTestId('vendor-credit-notes')
      await expect(card).toContainText(t.empty)
      await attach(testInfo, `vendor-credit-supplier-empty-de-${width}`, page)

      const { save } = await fillCreditForm(page)
      await save.click()

      await expect(card).toContainText('GS-NEU')
      await expect(page.getByTestId('vendor-payables-open')).toContainText(t.balance.replace('{{amount}}', '').trim())
      await expect(page.getByTestId('vendor-payables-credit')).toContainText('60,00')
      await attach(testInfo, `vendor-credit-supplier-balance-de-${width}`, page)
      expect(errors).toEqual([])
    })
  })
}

test.describe('Kostenart einer Lieferantengutschrift (AUT-4885) at 375px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('changes the cost type of a recorded credit on the supplier page', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockServer(page, { withCredit: true })
    await new AutoCorePage(page, vendor.name).navigate(`/vendors/${VENDOR_ID}`)
    const card = page.getByTestId('vendor-credit-notes')
    const labels = deFinance.purchaseBills.costType
    await expect(card).toContainText(labels.PARTS)

    await card.getByRole('button', { name: t.costType.change }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(labels.label).selectOption('FREIGHT')
    expect(await pageOverflow(page)).toBe(0)
    expect(await controlsShorterThan44(dialog)).toEqual([])
    await attach(testInfo, 'vendor-credit-cost-type-de-375', page)
    await dialog.getByRole('button', { name: t.form.save }).click()

    await expect(dialog).toBeHidden()
    await expect(card).toContainText(labels.FREIGHT)
    expect(errors).toEqual([])
  })
})
