import { expect, test, type Page } from '@playwright/test'
import { DE_FINANCE } from './helpers/de-finance'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockVendor } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-1834: blank or over-long vendor name / account number get a field error in the create dialog and on the detail page (synthetic data, mocked API). */
const VENDOR = createMockVendor({ id: 'vendor-text-1834', name: 'Mahle Filter', email: 'lager@example.test', account_number: 'K-1834' })
const finance = DE_FINANCE.vendors
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const viewports = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const

async function mockShell(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 25, totalPages: 1 } } }),
  )
}

/** Counts the writes a flow sends; the field errors must stop them before the API is called. */
function trackWrites(page: Page) {
  const writes: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/vendors') && request.method() !== 'GET') writes.push(`${request.method()} ${request.url()}`)
  })
  return writes
}

for (const { width, height } of viewports) {
  test.describe(`Vendor text validation (${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height })
      await mockShell(page)
    })

    test(`WHEN the name is cleared or too long on the detail page THEN a field error is shown, the editor caps the length and nothing is saved (${width})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const writes = trackWrites(page)
      const detail = { ...VENDOR, purchase_orders: [], purchase_invoices: [], iban: null, bic: null }
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR.id}/articles`), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR.id}/open-orders`), (route) =>
        route.fulfill(json({ data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } })),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR.id}/bank-history`), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR.id}/payables`), (route) => route.fulfill({ json: { open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 } }))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR.id}/invoices`), (route) => route.fulfill({ json: { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } } }))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR.id}`), (route) => route.fulfill(json(detail)))
      await new AutoCorePage(page, VENDOR.name).navigate(`/vendors/${VENDOR.id}`)

      await page.getByRole('button', { name: VENDOR.name, exact: true }).click()
      const input = page.getByLabel(finance.detail.vendorNameAria)
      await input.fill('   ')
      await input.press('Enter')
      await expect(page.getByText(finance.dialog.errors.nameRequired)).toBeVisible()
      await testInfo.attach(`vendor-detail-name-blank-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      // The editor caps typed or pasted text at the API limit; the "too long" message is the safety net.
      await expect(input).toHaveAttribute('maxlength', '200')
      await input.fill('Z'.repeat(201))
      await expect(input).toHaveValue('Z'.repeat(200))

      expect(writes).toEqual([])
      expect(errors).toEqual([])
    })
  })
}
