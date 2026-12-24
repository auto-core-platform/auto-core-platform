import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBrand, createMockListResponse, createMockVendor } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { NO_VENDOR_CREDITS } from './utils/vendor-credit-mock'

/** AUT-1845: the brand picker on /vendors never shows raw `brands.multiSelect.*` keys (settings namespace loads on its own). */
const BOSCH = createMockBrand({ id: 1, name: 'Bosch' })
const VENDOR_ID = 'vendor-brands-1'

async function mockCommon(page: Page) {
  await ensureDefaultScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill({ json: createMockListResponse([BOSCH]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendor-credit-notes'), (route) => route.fulfill({ json: NO_VENDOR_CREDITS }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/payables'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/capped-count'), (route) => route.fulfill({ json: { count: 0, isCapped: false } }))
}

test.describe('Vendor brand picker without raw keys (AUT-1845)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN the create dialog opens after a hard load THEN no brands.multiSelect key is in the DOM', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockCommon(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill({ json: createMockListResponse([]) }))
    const corePage = new AutoCorePage(page, deFinance.vendors.list.create)
    await corePage.navigate('/vendors')
    await corePage.createButton.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('combobox', { name: deFinance.vendors.dialog.supportedBrandsAria })).toBeVisible()
    await expect(dialog.getByText('Unterstützte Marken wählen…')).toBeVisible()
    expect(await page.evaluate(() => document.body.textContent)).not.toContain('brands.multiSelect')
    await testInfo.attach('vendor-brand-multiselect-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN the Marken tab opens after a hard load THEN the remove label reads "Bosch entfernen" and no key is in the DOM', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockCommon(page)
    const vendor = { ...createMockVendor({ id: VENDOR_ID, name: 'Bosch Parts Direct', supportedBrands: [BOSCH] }), purchase_orders: [], purchase_invoices: [] }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill({ json: vendor }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) =>
      route.fulfill({ json: { data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/bank-history`), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/payables`), (route) =>
      route.fulfill({ json: { open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 } }),
    )
    await page.goto(`/vendors/${VENDOR_ID}`)
    await page.getByRole('tab', { name: 'Marken' }).click()
    await expect(page.getByText('Bosch entfernen')).toBeAttached()
    expect(await page.evaluate(() => document.body.textContent)).not.toContain('brands.multiSelect')
    await testInfo.attach('vendor-brand-multiselect-detail-tab-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
