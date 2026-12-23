import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockVendor } from './utils/mock-factories'
import { DE_FINANCE } from './helpers/de-finance'
import { DE_SETTINGS } from './helpers/de-settings'

/** AUT-1844: the price list import is admin-only; SALES neither sees the button nor lands silently on /settings. */
const VENDOR_ID = 'vendor-1844'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function openAs(page: Page, role: 'ADMIN' | 'SALES', path: string) {
  const consoleErrors: string[] = []
  page.on('pageerror', (error) => consoleErrors.push(error.message))
  // Unmocked endpoints answer 502 without a backend, so only other console and network errors count.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('status of 502')) consoleErrors.push(message.text())
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && response.status() !== 502 && response.url().includes('/api/')) consoleErrors.push(`${response.status()} ${response.url()}`)
  })
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill(json({
      userId: 'user-1', email: 'u@example.com', tenantId: 'tenant-1', activeRole: role, activeSiteId: 'site-1',
      defaultLocale: 'de', preferredLocale: null, customFieldsEnabled: false,
      memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
    })),
  )
  await ensureDefaultScopeContextHandshake(page)
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill(json(vendor)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) =>
    route.fulfill(json({ data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } })),
  )
  await page.goto(path)
  return consoleErrors
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('AUT-1844 price list import access', () => {
  test('ADMIN keeps the import button on the vendor detail', async ({ page }, testInfo) => {
    const errors = await openAs(page, 'ADMIN', `/vendors/${VENDOR_ID}`)
    await expect(page.getByRole('link', { name: DE_FINANCE.vendors.detail.importPriceList })).toBeVisible()
    await shot(page, testInfo, 'vendor-price-list-import-admin-de')
    expect(errors).toEqual([])
  })

  test('SALES sees no import button at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const errors = await openAs(page, 'SALES', `/vendors/${VENDOR_ID}`)
    await expect(page.getByRole('heading', { name: 'Teile Beispiel GmbH' })).toBeVisible()
    await expect(page.getByRole('link', { name: DE_FINANCE.vendors.detail.importPriceList })).toHaveCount(0)
    await shot(page, testInfo, 'vendor-price-list-import-sales-hidden-de-375')
    expect(errors).toEqual([])
  })

  test('SALES opening the import link gets a hint on the settings overview', async ({ page }, testInfo) => {
    const errors = await openAs(page, 'SALES', '/settings/data-import?entity=SUPPLIER_PRICE_LIST&vendorId=' + VENDOR_ID)
    await expect(page).toHaveURL(/\/settings$/)
    const toastEl = page.locator('[data-sonner-toast]').filter({ hasText: DE_SETTINGS.page.sectionRestrictedAdmin })
    await expect(toastEl).toBeVisible()
    await expect(toastEl).toHaveAttribute('data-mounted', 'true')
    await page.waitForTimeout(500)
    await shot(page, testInfo, 'settings-section-restricted-hint-de')
    expect(errors).toEqual([])
  })
})
// burn-in proof
