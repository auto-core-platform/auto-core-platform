import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockVendor } from './utils/mock-factories'
import { mockCursorList, mockScopeContextHandshake } from './utils/cursor-list-mock'
import { collectFlowErrors } from './helpers/flow-errors'
import { pageOverflow } from './utils/phone-layout'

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
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendor-credit-notes'), (route) => route.fulfill(json({ data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false }, open_total: '0.00' })))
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
    return route.fulfill(json({ data: rows, meta: { total: rows.length, page: Number(url.searchParams.get('page') ?? 1), pageSize: 10, pageCount: opts.pages ?? 1 } }))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) =>
    route.fulfill(json({ ...vendor, purchase_orders: [], purchase_invoices: [] })),
  )
  return { invoiceUrls }
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

/** The invoices panel only, scrolled clear of the bottom navigation; narrow screens also get a capture of the right columns. */
async function shotPanel(page: Page, testInfo: TestInfo, name: string, rightColumns = false) {
  const panel = page.getByRole('tabpanel')
  await panel.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await testInfo.attach(name, { body: await panel.screenshot(), contentType: 'image/png' })
  if (!rightColumns) return
  await panel.locator('table').evaluate((table) => {
    let node: HTMLElement | null = table.parentElement
    while (node && node.scrollWidth <= node.clientWidth) node = node.parentElement
    if (node) node.scrollLeft = node.scrollWidth
  })
  await testInfo.attach(`${name}-right-columns`, { body: await panel.screenshot(), contentType: 'image/png' })
}

async function openInvoices(page: Page) {
  await page.goto(`/vendors/${VENDOR_ID}`)
  await page.getByRole('tab', { name: 'Rechnungen', exact: true }).click()
}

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
      await expect(page.getByRole('columnheader', { name: 'Offen' })).toBeVisible()
      await expect(page.getByRole('row')).toHaveCount(3)
      await expect(page.getByText('Überfällig', { exact: true })).toBeVisible()
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await shot(page, testInfo, `vendor-payables-balance-de-${width}`)
      await shotPanel(page, testInfo, `vendor-payables-history-de-${width}`, width < 600)

      await page.getByRole('button', { name: 'Nur offene' }).click()
      await expect(page.getByRole('row')).toHaveCount(2)
      expect(mocked.invoiceUrls.at(-1)).toContain('openOnly=true')
      await shotPanel(page, testInfo, `vendor-payables-open-only-de-${width}`, width < 600)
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
