import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { mockCursorList, mockScopeContextHandshake } from './utils/cursor-list-mock'
import { collectFlowErrors } from './helpers/flow-errors'
import { pageOverflow } from './utils/phone-layout'
import { NO_VENDOR_CREDITS } from './utils/vendor-credit-mock'

/** AUT-1841: open and overdue payables per supplier, bill history with due date, open amount, filter and paging. */
const VENDOR_ID = 'vendor-payables-1841'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const day = (offset: number) => {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + offset)
  return `${date.toISOString().slice(0, 10)}T00:00:00.000Z`
}

const bill = (n: number, over: Record<string, unknown> = {}) => ({
  id: `bill-${n}`,
  invoice_number: `UIA-ER-0${n}`,
  vendor_invoice_number: `V-${n}`,
  status: 'POSTED',
  invoice_date: day(-40),
  due_date: day(-10),
  total_amount: '763.20',
  open_amount: '763.20',
  is_overdue: true,
  ...over,
})

type Mocked = { invoiceUrls: string[] }

async function mockVendor(page: Page, opts: { empty?: boolean; failInvoices?: boolean; pages?: number } = {}): Promise<Mocked> {
  const invoiceUrls: string[] = []
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Volkswagen Parts Direct' })
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendor-credit-notes'), (route) => route.fulfill(json(NO_VENDOR_CREDITS)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/bank-history`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) =>
    route.fulfill(json({ data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/payables`), (route) =>
    route.fulfill(
      json(
        opts.empty
          ? { open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 }
          : { open_amount: '763.20', overdue_amount: '763.20', open_count: 1, overdue_count: 1 },
      ),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/invoices`), (route) => {
    const url = new URL(route.request().url())
    invoiceUrls.push(url.search)
    if (opts.failInvoices) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"x"}' })
    const openOnly = url.searchParams.get('openOnly') === 'true'
    const rows = opts.empty
      ? []
      : openOnly
        ? [bill(2)]
        : [bill(2), bill(3, { status: 'PAID', open_amount: '0.00', is_overdue: false, due_date: day(-60) })]
    return route.fulfill(
      json({
        data: rows,
        meta: { total: rows.length, page: Number(url.searchParams.get('page') ?? 1), pageSize: 10, pageCount: opts.pages ?? 1 },
        total_amount_sum: (rows.length * 763.2).toFixed(2),
      }),
    )
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) =>
    route.fulfill(json({ ...vendor, purchase_orders: [], purchase_invoices: [] })),
  )
  return { invoiceUrls }
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

/** The invoices panel only, scrolled clear of the bottom navigation. */
async function shotPanel(page: Page, testInfo: TestInfo, name: string) {
  const panel = page.getByRole('tabpanel')
  await panel.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await testInfo.attach(name, { body: await panel.screenshot(), contentType: 'image/png' })
}

async function openInvoices(page: Page) {
  await page.goto(`/vendors/${VENDOR_ID}`)
  await page.getByRole('tab', { name: 'Rechnungen', exact: true }).click()
}

/** AUT-3728: 600 bills, answered like the API does (number search, period, pages of 10, sum over all matches). */
async function mockSixHundredBills(page: Page) {
  const bills = Array.from({ length: 600 }, (_, index) => {
    const n = index + 1
    return bill(n, {
      invoice_number: `ER-${String(n).padStart(5, '0')}`,
      vendor_invoice_number: `RE-${4000 + n}`,
      invoice_date: day(-n),
      due_date: day(14 - n),
      total_amount: '100.00',
      open_amount: '100.00',
      is_overdue: n > 14,
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/invoices`), (route) => {
    const query = new URL(route.request().url()).searchParams
    const [search, from, to] = ['search', 'from', 'to'].map((key) => query.get(key) ?? '')
    const current = Number(query.get('page') ?? 1)
    const matches = bills.filter(
      (row) =>
        String(row.vendor_invoice_number).includes(search) &&
        (!from || row.invoice_date.slice(0, 10) >= from) &&
        (!to || row.invoice_date.slice(0, 10) <= to),
    )
    return route.fulfill(
      json({
        data: matches.slice((current - 1) * 10, current * 10),
        meta: { total: matches.length, page: current, pageSize: 10, pageCount: Math.ceil(matches.length / 10) },
        total_amount_sum: (matches.length * 100).toFixed(2),
      }),
    )
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/bill-11'), (route) =>
    route.fulfill(
      json({
        ...createMockPurchaseBill({ id: 'bill-11', vendor_invoice_number: 'RE-4011', status: 'POSTED', total_amount: '100.00' }),
        paid_amount: '0.00',
        open_amount: '100.00',
        payments: [],
      }),
    ),
  )
}

/** `TT.MM.JJJJ` of a `YYYY-MM-DD...` stamp, as the date fields show and take it. */
const germanDay = (iso: string) => iso.slice(0, 10).split('-').reverse().join('.')

test.describe('Vendor bills with 600 entries (AUT-3728)', () => {
  for (const width of [375, 1280]) {
    test(`WHEN page, search and period are set THEN Back and reload restore them (${width})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = collectFlowErrors(page)
      await mockVendor(page)
      await mockSixHundredBills(page)
      await openInvoices(page)

      await expect(page.getByText('Seite 1 von 60')).toBeVisible()
      await expect(page.getByTestId('vendor-invoices-sum')).toContainText('60.000,00')
      await page.getByRole('button', { name: 'Weiter', exact: true }).click()
      await expect(page.getByText('Seite 2 von 60')).toBeVisible()
      await page.getByRole('link', { name: 'Eingangsrechnung ER-00011 öffnen' }).click()
      await expect(page).toHaveURL(/\/purchase-bills\/bill-11/)
      await page.goBack()
      await expect(page.getByRole('tab', { name: 'Rechnungen', exact: true })).toHaveAttribute('data-state', 'active')
      await expect(page.getByText('Seite 2 von 60')).toBeVisible()

      // RE-4500 lies far behind page 1: the search covers every page.
      const search = page.getByRole('searchbox', { name: 'Rechnungsnummer' })
      await search.fill('RE-4500')
      await expect(page.getByRole('link', { name: 'Eingangsrechnung ER-00500 öffnen' })).toBeVisible()
      await expect(page.getByTestId('vendor-invoices-sum')).toContainText('100,00')
      await search.fill('')
      await page.getByRole('textbox', { name: 'Von' }).fill(germanDay(day(-30)))
      await page.getByRole('textbox', { name: 'Bis' }).fill(germanDay(day(-1)))
      await expect(page.getByText('Seite 1 von 3')).toBeVisible()
      await page.getByRole('button', { name: 'Weiter', exact: true }).click()
      await expect(page.getByText('Seite 2 von 3')).toBeVisible()

      await page.reload()
      await expect(page.getByText('Seite 2 von 3')).toBeVisible()
      await expect(page.getByRole('textbox', { name: 'Von' })).toHaveValue(germanDay(day(-30)))
      await expect(page.getByTestId('vendor-invoices-sum')).toContainText('3.000,00')
      await expect(page.getByRole('link', { name: 'Alle in Eingangsrechnungen öffnen' })).toHaveAttribute(
        'href',
        `/purchase-bills?filter_vendorId=${VENDOR_ID}`,
      )

      // Number, due date and amount are reachable without sideways scrolling.
      const table = page.getByRole('tabpanel').locator('table')
      if (width < 600) {
        expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
        expect(await table.evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)).toBeLessThanOrEqual(0)
      }
      await shotPanel(page, testInfo, `vendor-bills-600-filtered-de-${width}`)
      expect(errors).toEqual([])
    })
  }
})

test.describe('Vendor payables (AUT-1841)', () => {
  for (const width of [375, 1280]) {
    test(`${width}px DE: overdue balance, due date, open amount and open-only filter`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = collectFlowErrors(page)
      const mocked = await mockVendor(page)
      await openInvoices(page)

      await expect(page.getByTestId('vendor-payables-open')).toContainText('763,20')
      await expect(page.getByTestId('vendor-payables-overdue')).toContainText('davon überfällig')
      await expect(page.getByRole('columnheader', { name: 'Fällig am' })).toBeVisible()
      // A phone shows number, due date and amount only; the desktop keeps the open column.
      await expect(page.getByRole('columnheader', { name: 'Offen' })).toHaveCount(width < 600 ? 0 : 1)
      await expect(page.getByRole('row')).toHaveCount(3)
      await expect(page.getByText('Überfällig', { exact: true })).toBeVisible()
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await shot(page, testInfo, `vendor-payables-balance-de-${width}`)
      await shotPanel(page, testInfo, `vendor-payables-history-de-${width}`)

      await page.getByRole('button', { name: 'Nur offene' }).click()
      await expect(page.getByRole('row')).toHaveCount(2)
      expect(mocked.invoiceUrls.at(-1)).toContain('openOnly=true')
      await shotPanel(page, testInfo, `vendor-payables-open-only-de-${width}`)
      expect(errors).toEqual([])
    })
  }

  test('375px DE: no open payables shows the empty states', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockVendor(page, { empty: true })
    await openInvoices(page)
    await expect(page.getByTestId('vendor-payables-open')).toHaveText('Keine offenen Verbindlichkeiten')
    await expect(page.getByText('Keine Eingangsrechnungen')).toBeVisible()
    await shot(page, testInfo, 'vendor-payables-empty-balance-de-375')
    await shotPanel(page, testInfo, 'vendor-payables-empty-de-375')
  })

  test('375px DE: paging shows the pager and requests page 2', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const mocked = await mockVendor(page, { pages: 2 })
    await openInvoices(page)
    await expect(page.getByText('Seite 1 von 2')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Zurück', exact: true })).toBeDisabled()
    await page.getByRole('button', { name: 'Weiter', exact: true }).click()
    await expect(page.getByText('Seite 2 von 2')).toBeVisible()
    expect(mocked.invoiceUrls.at(-1)).toContain('page=2')
    await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled()
    await shotPanel(page, testInfo, 'vendor-payables-paging-de-375')
  })

  test('375px DE: failing bill request shows the error', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockVendor(page, { failInvoices: true })
    await openInvoices(page)
    await expect(page.getByRole('alert')).toBeVisible()
    await shot(page, testInfo, 'vendor-payables-invoices-error-de-375')
  })

  test('1280px DE: supplier list shows open and overdue columns', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const vendor = createMockVendor({ id: VENDOR_ID, name: 'Volkswagen Parts Direct' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/payables'), (route) =>
      route.fulfill(
        json([{ vendor_id: VENDOR_ID, open_amount: '763.20', overdue_amount: '763.20', open_count: 1, overdue_count: 1 }]),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
    await mockCursorList(page, { path: '/api/vendors', rows: [vendor] })
    await page.goto('/vendors')
    await expect(page.getByRole('columnheader', { name: 'Offen' })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Überfällig' })).toBeVisible()
    await expect(page.getByRole('row', { name: /Volkswagen Parts Direct/ })).toContainText('763,20')
    await shot(page, testInfo, 'vendor-list-payables-columns-de-1280')
  })
})
