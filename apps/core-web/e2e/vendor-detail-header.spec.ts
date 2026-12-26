import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBrand, createMockListResponse, createMockVendor } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
import { collectFlowErrors } from './helpers/flow-errors'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { NO_VENDOR_CREDITS } from './utils/vendor-credit-mock'

/** AUT-1846: the supplier header shows account number and brands, never a UUID fragment; AUT-2437: no open counts. */
const VENDOR_ID = 'c2447829-1846-4000-8000-000000001846'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function mockVendor(page: Page, opts: { bare?: boolean } = {}) {
  const vendor = createMockVendor({
    id: VENDOR_ID,
    name: 'Bosch Parts Direct',
    account_number: opts.bare ? null : 'VEND-BOS',
    supportedBrands: opts.bare ? [] : ([{ id: 1, name: 'Bosch' }] as never),
  })
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendor-credit-notes'), (route) => route.fulfill(json(NO_VENDOR_CREDITS)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/bank-history`), (route) => route.fulfill(json([])))
  const total = opts.bare ? 0 : 1
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) =>
    route.fulfill(json({ data: [], meta: { page: 1, pageSize: 20, totalCount: total, pageCount: total, hasMore: false } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/payables`), (route) =>
    route.fulfill(json({ open_amount: String(total * 10), overdue_amount: '0.00', open_count: total, overdue_count: 0 })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/invoices`), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) =>
    route.fulfill(json({ ...vendor, purchase_orders: [], purchase_invoices: [] })),
  )
}

test.describe('Vendor detail header (AUT-1846)', () => {
  for (const width of [375, 1280]) {
    test(`${width}px DE: header shows account number and brand, no open counts (AUT-2437), no UUID`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = collectFlowErrors(page)
      await mockVendor(page)
      await page.goto(`/vendors/${VENDOR_ID}`)
      const header = page.getByTestId('vendor-header-summary')
      await expect(header).toHaveText('Kreditorennr. VEND-BOS · Bosch')
      await expect(page.getByText(/offene (Bestellung|Rechnung)/)).toHaveCount(0)
      await expect(page.getByText('c2447829')).toHaveCount(0)
      await testInfo.attach(`vendor-header-summary-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('375px DE: WHEN no brands are assigned THEN the header says so (AUT-4351)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 })
    await mockVendor(page, { bare: true })
    await page.goto(`/vendors/${VENDOR_ID}`)
    await expect(page.getByRole('heading', { name: 'Bosch Parts Direct' })).toBeVisible()
    await expect(page.getByTestId('vendor-header-summary')).toHaveText(deFinance.vendors.detail.header.noBrands)
    await expect(page.getByText('c2447829')).toHaveCount(0)
    await testInfo.attach('vendor-header-no-brands-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const width of [375, 1280]) {
    test(`${width}px DE: Marken tab has no explainer block (hint behind info icon), name stays in header and contact field only (AUT-2437)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = collectFlowErrors(page)
      await mockVendor(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
        route.fulfill(json(createMockListResponse([createMockBrand({ id: 1, name: 'Bosch' })]))),
      )
      await page.goto(`/vendors/${VENDOR_ID}`)
      await page.getByRole('tab', { name: 'Marken' }).click()
      const panel = page.locator('[role="tabpanel"][data-state="active"]')
      const hint = deFinance.vendors.detail.brandsHint
      await expect(panel.getByText(hint)).toHaveCount(0)
      await expect(panel.getByText('Bosch Parts Direct')).toHaveCount(0)
      await expect(panel.getByText('Bosch entfernen')).toBeAttached()
      await expect(page.getByRole('heading', { name: 'Bosch Parts Direct' })).toHaveCount(1)
      await panel.scrollIntoViewIfNeeded()
      await testInfo.attach(`vendor-brands-tab-compact-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByTestId('vendor-brands-hint').click()
      await expect(page.getByText(hint).first()).toBeVisible()
      await testInfo.attach(`vendor-brands-tab-hint-open-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }
})
