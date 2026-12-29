import { test, expect, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockPurchaseOrder, createMockVendor } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoOrderSteps, orderMenuButton } from './utils/purchase-order-steps'

/**
 * AUT-1554: purchase orders follow purchase.order.read. ACCOUNTING holds none, so list and detail close to the
 * no-access state without any purchase order request, and the menu has no entry.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function openAs(page: Page, role: 'ACCOUNTING' | 'DEMO', path: string) {
  const result = { consoleErrors: [] as string[], purchaseOrderRequests: 0 }
  // No backend runs here: unmocked endpoints answer 502, so only page errors and purchase order calls count.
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
  if (role === 'ACCOUNTING') {
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders**'), (route) => {
      result.purchaseOrderRequests += 1
      return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
    })
  }
  await page.goto(path)
  return result
}

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Purchase order permissions ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('ACCOUNTING list shows no-access, no request and no menu entry', async ({ page }, testInfo) => {
      const result = await openAs(page, 'ACCOUNTING', '/purchase-orders')
      await expect(page.getByRole('status')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Bestellungen', exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^Bestellung$/ })).toHaveCount(0)
      expect(result.purchaseOrderRequests).toBe(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`purchase-orders-accounting-list-no-access-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('ACCOUNTING detail by link shows no-access and no action', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
      const result = await openAs(page, 'ACCOUNTING', '/purchase-orders/po-1')
      await expect(page.getByRole('status')).toBeVisible()
      // The page itself does not open: no bar with a main button, no menu that could hide a step.
      await expect(page.getByTestId('document-totals')).toHaveCount(0)
      for (const menu of ['status', 'more'] as const) await expect(orderMenuButton(page, menu)).toHaveCount(0)
      expect(result.purchaseOrderRequests).toBe(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`purchase-orders-accounting-detail-no-access-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('DEMO reads the list without a create button', async ({ page }, testInfo) => {
      await mockCursorList(page, {
        path: '/api/purchase-orders',
        rows: [createMockPurchaseOrder({ id: 'po-demo-1', order_number: 'PO-2026-0101', status: 'SENT' })],
      })
      const result = await openAs(page, 'DEMO', '/purchase-orders')
      await expect(page.getByRole('heading', { name: 'Bestellungen', exact: true })).toBeVisible()
      await expect(page.getByText('PO-2026-0101').first()).toBeVisible()
      await expect(page.locator('[data-action-id="purchaseOrder.create"]')).toHaveCount(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`purchase-orders-demo-list-no-create-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    for (const status of ['DRAFT', 'SENT'] as const) {
      test(`DEMO reads a ${status} order without action buttons`, async ({ page }, testInfo) => {
        const vendor = createMockVendor({ id: 'vendor-demo-1', name: 'Nordstern Ersatzteile GmbH' })
        const order = createMockPurchaseOrder({
          id: 'po-demo-1', order_number: 'PO-2026-0101', status, vendor_id: vendor.id, vendor,
          items: [{ id: 'item-1', catalog_item_id: 'cat-1', quantity: 12, quantity_received: 0, unit_cost: 15, catalog_item: { sku: 'OF-1043', name: 'Oelfilter' } }],
        })
        await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-demo-1'), (route) => route.fulfill({ json: order }))
        for (const path of [`/api/vendors/${vendor.id}/unbilled-receipts`, '/api/purchase-orders/po-demo-1/receipts']) {
          await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
        }
        const result = await openAs(page, 'DEMO', '/purchase-orders/po-demo-1')
        await expect(page.getByRole('heading', { name: 'PO-2026-0101', exact: true })).toBeVisible()
        await expect(page.getByText('OF-1043').first()).toBeVisible()
        // Looking at the paper is all that is left: no main button and no menu that could hide a step.
        await expect(page.getByRole('button', { name: 'PDF ansehen' })).toBeVisible()
        await expectNoOrderSteps(page)
        await expect(page.getByRole('button', { name: 'Bestellung ändern' })).toHaveCount(0)
        await expect(page.getByTestId('po-edit-order')).toHaveCount(0)
        await expect(page.getByPlaceholder('Teilenummer oder Bezeichnung suchen…')).toHaveCount(0)
        expect(result.consoleErrors).toEqual([])
        await testInfo.attach(`purchase-orders-demo-detail-${status.toLowerCase()}-no-actions-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  })
}
