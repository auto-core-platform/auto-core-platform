import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockVendor } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'

/**
 * AUT-1827: vendors follow vendor.read. TECH holds none (no-access state, no menu entry). DEMO reads but neither
 * creates nor edits. AUT-1826: ACCOUNTING reads and edits bank and tax data, but cannot create or delete.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function openAs(page: Page, role: 'ACCOUNTING' | 'DEMO' | 'TECH', path: string) {
  const result = { consoleErrors: [] as string[], vendorRequests: 0 }
  // No backend runs here: unmocked endpoints answer 502, so only page errors and vendor calls count.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('status of 502')) result.consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => result.consoleErrors.push(error.message))
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill(json({
      userId: 'user-1', email: 'u@example.com', tenantId: 'tenant-1', activeRole: role, activeSiteId: 'site-1',
      defaultLocale: 'de', preferredLocale: null, customFieldsEnabled: false,
      memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
    })),
  )
  await ensureDefaultScopeContextHandshake(page)
  if (role === 'TECH') {
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors**'), (route) => {
      result.vendorRequests += 1
      return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
    })
  }
  await page.goto(path)
  return result
}

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Vendor permissions ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('TECH list shows no-access, no request and no menu entry', async ({ page }, testInfo) => {
      const result = await openAs(page, 'TECH', '/vendors')
      await expect(page.getByRole('status').filter({ hasText: 'Kein Zugriff' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Lieferanten', exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^Lieferant$/ })).toHaveCount(0)
      expect(result.vendorRequests).toBe(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`vendors-tech-list-no-access-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('TECH detail by link shows the same no-access state and no action', async ({ page }, testInfo) => {
      const result = await openAs(page, 'TECH', '/vendors/vendor-1')
      await expect(page.getByRole('status').filter({ hasText: 'Kein Zugriff' })).toBeVisible()
      await expect(page.locator('[data-action-id^="vendor."]')).toHaveCount(0)
      expect(result.vendorRequests).toBe(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`vendors-tech-detail-no-access-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('ACCOUNTING reads the list without a create button', async ({ page }, testInfo) => {
      await mockCursorList(page, { path: '/api/vendors', rows: [createMockVendor({ id: 'vendor-acc-1', name: 'Nordstern Ersatzteile GmbH' })] })
      const result = await openAs(page, 'ACCOUNTING', '/vendors')
      await expect(page.getByRole('heading', { name: 'Lieferanten', exact: true })).toBeVisible()
      await expect(page.getByText('Nordstern Ersatzteile GmbH').first()).toBeVisible()
      await expect(page.getByRole('status').filter({ hasText: 'Kein Zugriff' })).toHaveCount(0)
      await expect(page.locator('[data-action-id="vendor.create"]')).toHaveCount(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`vendors-accounting-list-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('ACCOUNTING opens the detail with the bank form and no delete', async ({ page }, testInfo) => {
      const vendor = createMockVendor({ id: 'vendor-acc-1', name: 'Nordstern Ersatzteile GmbH' })
      await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-acc-1'), (route) => route.fulfill({ json: vendor }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-acc-1/articles'), (route) => route.fulfill({ json: [] }))
      const result = await openAs(page, 'ACCOUNTING', '/vendors/vendor-acc-1')
      await expect(page.getByRole('heading', { name: 'Nordstern Ersatzteile GmbH', exact: true })).toBeVisible()
      await expect(page.getByRole('status').filter({ hasText: 'Kein Zugriff' })).toHaveCount(0)
      await expect(page.getByTestId('vendor-bank-form')).toBeVisible()
      await expect(page.locator('[data-action-id="vendor.delete"]')).toHaveCount(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`vendors-accounting-detail-${label}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test('DEMO reads the list without a create button', async ({ page }, testInfo) => {
      await mockCursorList(page, { path: '/api/vendors', rows: [createMockVendor({ id: 'vendor-demo-1', name: 'Nordstern Ersatzteile GmbH' })] })
      const result = await openAs(page, 'DEMO', '/vendors')
      await expect(page.getByRole('heading', { name: 'Lieferanten', exact: true })).toBeVisible()
      await expect(page.getByText('Nordstern Ersatzteile GmbH').first()).toBeVisible()
      await expect(page.locator('[data-action-id="vendor.create"]')).toHaveCount(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`vendors-demo-list-no-create-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('DEMO reads the detail without edit or write actions', async ({ page }, testInfo) => {
      const vendor = createMockVendor({ id: 'vendor-demo-1', name: 'Nordstern Ersatzteile GmbH' })
      await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-demo-1'), (route) => route.fulfill({ json: vendor }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-demo-1/articles'), (route) => route.fulfill({ json: [] }))
      const result = await openAs(page, 'DEMO', '/vendors/vendor-demo-1')
      await expect(page.getByRole('heading', { name: 'Nordstern Ersatzteile GmbH', exact: true })).toBeVisible()
      await expect(page.locator('[data-action-id="vendor.importPriceList"]')).toHaveCount(0)
      await expect(page.locator('[data-action-id="vendor.newPurchaseOrder"]')).toHaveCount(0)
      await expect(page.locator('[data-action-id="vendor.newPurchaseBill"]')).toHaveCount(0)
      await expect(page.getByLabel('Lieferantenname')).toHaveCount(0)
      await expect(page.getByTestId('vendor-payment-terms-form').getByRole('button')).toHaveCount(0)
      await expect(page.getByTestId('vendor-bank-form').getByRole('button')).toHaveCount(0)
      await expect(page.getByTestId('vendor-address-form').getByRole('button')).toHaveCount(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`vendors-demo-detail-read-only-${label}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  })
}
