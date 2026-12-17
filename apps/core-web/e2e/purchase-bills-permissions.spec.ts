import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import { expectPaletteActions } from './utils/palette'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

/**
 * AUT-1521: incoming bills follow purchase.invoice.*. ACCOUNTING reads, posts and pays but does not capture; DEMO
 * reads only. TECH is closed by the mechanic shell and covered by the route access unit test.
 */
type Role = 'ADMIN' | 'ACCOUNTING' | 'SALES' | 'DEMO'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const VENDOR = createMockVendor({ id: 'v-1', name: 'Teile GmbH' })
const LINES = [{ id: 'l1', description: 'Bremsbeläge vorne', quantity: '2.00', unit_price: '50.00', tax_rate: 20, line_total: '100.00' }]
const bill = (status: 'DRAFT' | 'POSTED') =>
  createMockPurchaseBill({ id: `bill-${status}`, vendor_invoice_number: `UIA-ER-${status}`, vendor: VENDOR, vendor_id: VENDOR.id, status, total_amount: '100.00', lines: LINES })

async function openAs(page: Page, role: Role, path: string) {
  const result = { consoleErrors: [] as string[] }
  // No backend runs here: unmocked endpoints answer 502, so only page errors count.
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

async function mockDetail(page: Page, status: 'DRAFT' | 'POSTED') {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/bill-${status}`), (route) =>
    route.fulfill(json({ ...bill(status), paid_amount: '0.00', open_amount: '100.00', payments: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json({ data: [VENDOR], total: 1, page: 1, pageSize: 20 })))
}

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Purchase bill permissions ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('ACCOUNTING sees the list without the Rechnung link', async ({ page }, testInfo) => {
      await mockCursorList(page, { path: '/api/purchase-invoices', rows: [bill('POSTED')], unpaged: 'offset' })
      const result = await openAs(page, 'ACCOUNTING', '/purchase-bills')
      await expect(page.getByText('UIA-ER-POSTED').first()).toBeVisible()
      await expect(page.getByRole('link', { name: /^Rechnung$/ })).toHaveCount(0)
      expect(result.consoleErrors).toEqual([])
      await expectNoPageScroll(page)
      await testInfo.attach(`purchase-bills-accounting-list-no-create-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('SALES sees the list with the Rechnung link', async ({ page }, testInfo) => {
      await mockCursorList(page, { path: '/api/purchase-invoices', rows: [bill('POSTED')], unpaged: 'offset' })
      const result = await openAs(page, 'SALES', '/purchase-bills')
      await expect(page.getByText('UIA-ER-POSTED').first()).toBeVisible()
      await expect(page.getByRole('link', { name: /^Rechnung$/ })).toHaveAttribute('href', '/purchase-bills/new')
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`purchase-bills-sales-list-create-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('ACCOUNTING is offered Zahlung erfassen on a posted bill', async ({ page }, testInfo) => {
      await mockDetail(page, 'POSTED')
      const result = await openAs(page, 'ACCOUNTING', '/purchase-bills/bill-POSTED')
      await expect(page.getByRole('button', { name: 'Zahlung erfassen' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Rechnung buchen' })).toHaveCount(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`purchase-bills-accounting-posted-detail-pay-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('ACCOUNTING is offered Rechnung buchen on a read-only draft', async ({ page }, testInfo) => {
      await mockDetail(page, 'DRAFT')
      const result = await openAs(page, 'ACCOUNTING', '/purchase-bills/bill-DRAFT')
      await expect(page.getByRole('button', { name: 'Rechnung buchen' })).toBeVisible()
      await expect(page.getByRole('textbox')).toHaveCount(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`purchase-bills-accounting-draft-detail-post-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('ACCOUNTING gets no-access on the capture form', async ({ page }, testInfo) => {
      const result = await openAs(page, 'ACCOUNTING', '/purchase-bills/new')
      await expect(page.getByRole('status')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Entwurf anlegen' })).toHaveCount(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`purchase-bills-accounting-new-no-access-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('DEMO reads a posted bill without any action', async ({ page }, testInfo) => {
      await mockDetail(page, 'POSTED')
      const result = await openAs(page, 'DEMO', '/purchase-bills/bill-POSTED')
      await expect(page.getByText('UIA-ER-POSTED').first()).toBeVisible()
      await expect(page.getByRole('button', { name: /Zahlung erfassen|Rechnung buchen/ })).toHaveCount(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`purchase-bills-demo-posted-detail-no-actions-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    // AUT-2724: the edit form posts and removes lines through registry actions, also offered in Strg+K.
    test('ADMIN editing a draft finds post and remove-line in Strg+K', async ({ page }, testInfo) => {
      await mockDetail(page, 'DRAFT')
      await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill(json([])))
      await openAs(page, 'ADMIN', '/purchase-bills/bill-DRAFT')
      await expect(page.getByRole('button', { name: deFinance.actions.postBill })).toBeEnabled()
      await expectPaletteActions(page, [
        deFinance.actions.postBill,
        new RegExp(deFinance.purchaseBills.form.removeLineAction),
      ], async () => {
      await testInfo.attach(`registry-parity-bill-edit-palette-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
    })

    test('WHEN the bill cannot be loaded THEN "back to bills" is a link to the list', async ({ page }, testInfo) => {
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/bill-MISSING'), (route) =>
        route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Not found' }) }),
      )
      await openAs(page, 'ADMIN', '/purchase-bills/bill-MISSING')
      await expect(page.locator('#main-content').getByRole('link', { name: deFinance.actions.backToBills })).toHaveAttribute('href', '/purchase-bills')
      await testInfo.attach(`registry-parity-bill-detail-error-back-link-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
