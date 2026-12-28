import { test, expect, type Page, type TestInfo } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { formatLocalDateInZone } from '../src/lib/format/timezone'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { mockPurchaseInvoiceSummary } from './utils/purchase-invoice-summary-mock'
import { trackErrors } from './utils/track-errors'

/** AUT-2769: after a payment the bill leads back to the filtered payables list and on to the next bill. */

/** Calendar day in Europe/Vienna shifted by `offsetDays` (the app counts days in that zone). */
function viennaDay(offsetDays: number): string {
  const today = formatLocalDateInZone(new Date(), 'Europe/Vienna')
  const date = new Date(`${today}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offsetDays)
  return date.toISOString().slice(0, 10)
}

const PAYABLES = deFinance.payables
const PAYMENT = deFinance.purchaseBills.payment
const LIST_QUERY = /filter_due=skonto/
const vendor = createMockVendor({ id: 'v-pay', name: 'Teile GmbH' })
const BILLS = ['ER-EINS', 'ER-ZWEI'].map((number, index) => ({
  ...createMockPurchaseBill({
    id: `pay-${index + 1}`,
    vendor_invoice_number: number,
    vendor,
    vendor_id: vendor.id,
    status: 'POSTED',
    due_date: viennaDay(20 + index),
    skonto_deadline: viennaDay(3),
  }),
  total_amount: '200.00',
  paid_amount: '0.00',
  open_amount: '200.00',
  payments: [],
}))

async function mockPage(page: Page) {
  const paid = new Set<string>()
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await mockCursorList(page, {
    path: '/api/purchase-invoices',
    rows: BILLS,
    filterRows: (rows, params) =>
      rows.filter((row) => !paid.has(row.id) && row.vendor_invoice_number.includes(params.get('search') ?? '')),
  })
  for (const bill of BILLS) {
    const view = () => (paid.has(bill.id) ? { ...bill, status: 'PAID', paid_amount: '200.00', open_amount: '0.00' } : bill)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${bill.id}`), (route) => route.fulfill(json(view())))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${bill.id}/pay`), (route) => {
      paid.add(bill.id)
      return route.fulfill(json(view()))
    })
  }
  await mockPurchaseInvoiceSummary(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  // The payment dialog reads the supplier and its bank history (AUT-3703).
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}`), (route) =>
    route.fulfill(json({ ...vendor, iban: 'AT611904300234573201' })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}/bank-history`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill(json({ data: [vendor], total: 1, page: 1, pageSize: 20 })),
  )
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function openFromFilteredList(page: Page, width: number, billNumber: string) {
  // The page has no search field; a search reaches it through the URL (saved view or link).
  await new AutoCorePage(page, PAYABLES.title).navigate('/finance/payables?search=ER-')
  await page.getByTestId('payables-filter-skonto').click()
  const rows = page.locator(width < 768 ? 'li[data-table-row="true"]' : 'tr[data-table-row="true"]')
  await rows.filter({ hasText: billNumber }).getByText(billNumber).click()
  await expect(page.getByRole('heading', { name: billNumber })).toBeVisible()
}

async function pay(page: Page) {
  await page.getByRole('button', { name: deFinance.actions.markAsPaid }).click()
  const dialog = page.getByRole('dialog', { name: PAYMENT.title })
  await dialog.getByRole('button', { name: PAYMENT.save }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText(PAYMENT.recorded)).toBeVisible()
}

for (const width of [375, 1280]) {
  test.describe(`Zurück und nächste Rechnung (AUT-2769) at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN a bill from the filtered list is paid THEN the next bill is one click and back keeps the filter', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPage(page)
      await openFromFilteredList(page, width, 'ER-EINS')
      await pay(page)

      const next = page.getByRole('button', { name: PAYMENT.nextBill })
      await expect(next).toBeVisible()
      if (width < 768) expect((await next.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await attach(testInfo, `payables-next-bill-toast-de-${width}`, page)
      await next.click()

      await expect(page).toHaveURL(/\/purchase-bills\/pay-2$/)
      await expect(page.getByRole('heading', { name: 'ER-ZWEI' })).toBeVisible()
      const back = page.getByRole('link', { name: deFinance.actions.backToPayables })
      await expect(back).toBeVisible()
      // The toaster is wider than a phone while its toast is on screen, so measure once it is gone.
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
      if (width < 768) await expectNoPageScroll(page)
      await attach(testInfo, `payables-next-bill-back-link-de-${width}`, page)
      await back.click()

      await expect(page).toHaveURL(LIST_QUERY)
      await expect(page).toHaveURL(/search=ER-/)
      await expect(page.getByTestId('payables-filter-skonto')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByText('ER-ZWEI').first()).toBeVisible()
      expect(errors).toEqual([])
      await attach(testInfo, `payables-back-filtered-de-${width}`, page)
    })

    test('WHEN the last bill of the list is paid THEN no next bill is offered', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPage(page)
      await openFromFilteredList(page, width, 'ER-ZWEI')
      await pay(page)
      await expect(page.getByRole('button', { name: PAYMENT.nextBill })).toHaveCount(0)
      await expect(page.getByRole('link', { name: deFinance.actions.backToPayables })).toBeVisible()
      expect(errors).toEqual([])
      await attach(testInfo, `payables-last-bill-de-${width}`, page)
    })

    test('WHEN a bill is opened directly THEN back leads to the bill list and no next bill is offered', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPage(page)
      await new AutoCorePage(page, 'Rechnung').navigate('/purchase-bills/pay-1')
      await expect(page.getByRole('link', { name: deFinance.actions.backToBills })).toHaveAttribute('href', '/purchase-bills')
      await pay(page)
      await expect(page.getByRole('button', { name: PAYMENT.nextBill })).toHaveCount(0)
      expect(errors).toEqual([])
      await attach(testInfo, `payables-direct-visit-de-${width}`, page)
    })
  })
}
