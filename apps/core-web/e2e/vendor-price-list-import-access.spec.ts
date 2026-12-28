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

  test('AUT-3730: from the file of supplier 2,500 the import is prefilled and needs no detour', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const source = DE_SETTINGS.dataImport.source
    const vendorName = 'Teile Beispiel GmbH'
    const suppliers = [
      ...Array.from({ length: 2499 }, (_, index) => createMockVendor({ id: `v-${index + 1}`, name: `Lieferant ${index + 1}` })),
      createMockVendor({ id: VENDOR_ID, name: vendorName }),
    ]
    const sources: { id: string; key: string; label: string; is_default: boolean }[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
      route.fulfill(json({ data: suppliers, meta: { total: suppliers.length, page: 1, pageSize: suppliers.length, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/sources'), (route) => {
      if (route.request().method() !== 'POST') return route.fulfill(json({ data: sources }))
      const created = { ...(route.request().postDataJSON() as { key: string; label: string }), id: 'source-1', is_default: true }
      sources.push(created)
      return route.fulfill(json(created))
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/entity-types'), (route) =>
      route.fulfill(json({ data: [{ entity_type: 'SUPPLIER_PRICE_LIST', wizard: true, required_fields: [] }] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/templates/SUPPLIER_PRICE_LIST'), (route) =>
      route.fulfill(json({ entity_type: 'SUPPLIER_PRICE_LIST', fields: [], csv: '' })),
    )
    const errors = await openAs(page, 'ADMIN', `/vendors/${VENDOR_ID}`)

    await page.getByRole('link', { name: DE_FINANCE.vendors.detail.importPriceList }).click()
    const vendor = page.getByRole('combobox', { name: source.vendorLabel })
    await expect(vendor).toHaveText(vendorName)

    await vendor.click()
    await page.getByPlaceholder(DE_FINANCE.purchaseInvoices.vendorCombobox.searchPlaceholder).fill('Lieferant 2499')
    await page.getByRole('option', { name: 'Lieferant 2499' }).click()
    await expect(vendor).toHaveText('Lieferant 2499')
    await vendor.click()
    await page.getByPlaceholder(DE_FINANCE.purchaseInvoices.vendorCombobox.searchPlaceholder).fill(vendorName)
    await page.getByRole('option', { name: vendorName }).click()

    await page.getByRole('button', { name: source.newSource }).click()
    await expect(page.getByLabel(source.newSourceName)).toHaveValue(vendorName)
    await page.getByRole('button', { name: source.newSourceCreate, exact: true }).click()

    await expect(page.getByRole('combobox', { name: source.sourceSystemLabel })).toHaveText(vendorName)
    await expect(page.getByRole('button', { name: source.continue })).toBeEnabled()
    expect(sources.map((entry) => entry.key)).toEqual(['teile-beispiel-gmbh'])
    await shot(page, testInfo, 'price-list-import-from-vendor-file-de-375')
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
