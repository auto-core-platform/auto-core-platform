import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

/**
 * AUT-1554: purchase orders follow purchase.order.read. ACCOUNTING holds none, so list and detail close to the
 * no-access state without any purchase order request, and the menu has no entry.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function openAsAccounting(page: Page, path: string) {
  const result = { consoleErrors: [] as string[], purchaseOrderRequests: 0 }
  // No backend runs here: unmocked endpoints answer 502, so only page errors and purchase order calls count.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('status of 502')) result.consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => result.consoleErrors.push(error.message))
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill(json({
      userId: 'user-1', email: 'u@example.com', tenantId: 'tenant-1', activeRole: 'ACCOUNTING', activeSiteId: 'site-1',
      defaultLocale: 'de', preferredLocale: null, customFieldsEnabled: false,
      memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: 'ACCOUNTING' }],
    })),
  )
  await ensureDefaultScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders**'), (route) => {
    result.purchaseOrderRequests += 1
    return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
  })
  await page.goto(path)
  return result
}

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Purchase order permissions ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('ACCOUNTING list shows no-access, no request and no menu entry', async ({ page }, testInfo) => {
      const result = await openAsAccounting(page, '/purchase-orders')
      await expect(page.getByRole('status')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Bestellungen', exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^Bestellung$/ })).toHaveCount(0)
      expect(result.purchaseOrderRequests).toBe(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`purchase-orders-accounting-list-no-access-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('ACCOUNTING detail by link shows no-access and no action', async ({ page }, testInfo) => {
      const result = await openAsAccounting(page, '/purchase-orders/po-1')
      await expect(page.getByRole('status')).toBeVisible()
      await expect(page.getByRole('button', { name: /Wareneingang buchen|Als gesendet markieren|Eingangsrechnung/ })).toHaveCount(0)
      expect(result.purchaseOrderRequests).toBe(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`purchase-orders-accounting-detail-no-access-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
