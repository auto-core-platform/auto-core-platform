import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockVendor } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockVendorDetailApi } from './utils/vendor-detail-mocks'
import { collectFlowErrors } from './helpers/flow-errors'
import { NO_VENDOR_CREDITS } from './utils/vendor-credit-mock'

/**
 * AUT-1827: vendors follow vendor.read; DEMO reads but neither creates nor edits. AUT-1826 / AUT-3257: ACCOUNTING
 * reads, creates and edits, but cannot delete. The no-access state is covered by vendors-route-access.test.tsx.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

/** Mocks every vendor endpoint with 200s; any non-2xx API answer or any brand request (no brand.read) fails the test. */
async function mockAccountingFlow(page: Page) {
  const errors = collectFlowErrors(page)
  const vendor = createMockVendor({ id: 'vendor-acc', name: 'Nordstern Ersatzteile GmbH' })
  const rows = [vendor]
  await mockVendorDetailApi(page, rows, { deleteMode: 'refuse' })
  let brandRequests = 0
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendor-credit-notes'), (route) => route.fulfill({ json: NO_VENDOR_CREDITS }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => {
    brandRequests += 1
    return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
  })
  return { errors, rows, brandRequests: () => brandRequests }
}

async function openAs(page: Page, role: 'ACCOUNTING' | 'DEMO', path: string) {
  const result = { consoleErrors: [] as string[] }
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
  await page.goto(path)
  return result
}

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Vendor permissions ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('ACCOUNTING reads the list with a create button', async ({ page }, testInfo) => {
      const flow = await mockAccountingFlow(page)
      const result = await openAs(page, 'ACCOUNTING', '/vendors')
      await expect(page.getByRole('heading', { name: 'Lieferanten', exact: true })).toBeVisible()
      await expect(page.getByText('Nordstern Ersatzteile GmbH').first()).toBeVisible()
      await expect(page.getByRole('status').filter({ hasText: 'Kein Zugriff' })).toHaveCount(0)
      await expect(page.locator('[data-action-id="vendor.create"]')).toHaveCount(1)
      expect(result.consoleErrors).toEqual([])
      expect(flow.errors).toEqual([])
      expect(flow.brandRequests()).toBe(0)
      await testInfo.attach(`vendors-accounting-list-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('ACCOUNTING creates a supplier without a brand request', async ({ page }, testInfo) => {
      const flow = await mockAccountingFlow(page)
      const posted: unknown[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/duplicates'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        posted.push(route.request().postDataJSON())
        const created = createMockVendor({ id: 'vendor-new', name: 'Stadtwerke' })
        flow.rows.unshift(created)
        return route.fulfill({ status: 201, json: created })
      })
      const result = await openAs(page, 'ACCOUNTING', '/vendors')
      await page.locator('[data-action-id="vendor.create"]').click()
      const dialog = page.getByRole('dialog')
      await dialog.locator('#name').fill('Stadtwerke')
      await testInfo.attach(`vendors-accounting-create-dialog-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: 'Lieferant speichern' }).click()
      await expect.poll(() => posted.length).toBe(1)
      await expect(dialog).toHaveCount(0)
      await expect(page.getByText('Eintrag wird angelegt…')).toHaveCount(0)
      await expect(page.getByText('Stadtwerke').filter({ visible: true }).first()).toBeVisible()
      await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Lieferant angelegt' })).toHaveCSS('opacity', '1')
      expect(result.consoleErrors).toEqual([])
      expect(flow.errors).toEqual([])
      expect(flow.brandRequests()).toBe(0)
      await testInfo.attach(`vendors-accounting-created-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('ACCOUNTING opens the detail with the bank form and no delete', async ({ page }, testInfo) => {
      const flow = await mockAccountingFlow(page)
      const result = await openAs(page, 'ACCOUNTING', '/vendors/vendor-acc')
      await expect(page.getByRole('heading', { name: 'Nordstern Ersatzteile GmbH', exact: true })).toBeVisible()
      await expect(page.getByRole('status').filter({ hasText: 'Kein Zugriff' })).toHaveCount(0)
      await expect(page.getByTestId('vendor-bank-form')).toBeVisible()
      await expect(page.locator('[data-action-id="vendor.delete"]')).toHaveCount(0)
      await expect(page.locator('[data-action-id="vendor.newPurchaseBill"]').first()).toBeVisible()
      expect(result.consoleErrors).toEqual([])
      expect(flow.errors).toEqual([])
      expect(flow.brandRequests()).toBe(0)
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
