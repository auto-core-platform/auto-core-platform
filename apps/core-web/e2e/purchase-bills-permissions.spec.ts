import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import { expectPaletteActions } from './utils/palette'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

/**
 * AUT-1521 / AUT-3257: incoming bills follow purchase.invoice.*. ACCOUNTING captures, corrects, posts and pays; SALES
 * captures but does not pay; DEMO reads only. TECH is closed by the mechanic shell and covered by the route access
 * unit test.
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
  // Every save reads the supplier's payment terms first; without this answer the autosave never sends its PATCH.
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/v-1'), (route) => route.fulfill(json(VENDOR)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/v-1/unbilled-receipts'), (route) => route.fulfill(json([])))
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

type SentBill = { vendorInvoiceNumber: string; items: { description: string; quantity: number; unitPrice: number; taxRate: number }[] }

/** The bill as the API returns it for what the form sent. */
function storedBill(id: string, status: 'DRAFT' | 'POSTED', sent: SentBill) {
  const lines = sent.items.map((item, index) => ({
    id: `line-${index}`,
    description: item.description,
    quantity: String(item.quantity),
    unit_price: String(item.unitPrice),
    tax_rate: item.taxRate,
    line_total: (item.quantity * item.unitPrice).toFixed(2),
  }))
  const total = sent.items.reduce((sum, item) => sum + item.quantity * item.unitPrice * (1 + item.taxRate / 100), 0).toFixed(2)
  return { ...bill(status), id, vendor_invoice_number: sent.vendorInvoiceNumber, lines, total_amount: total, paid_amount: '0.00', open_amount: total, payments: [] }
}

/** Stateful backend of a bill captured from scratch; counts the requests ACCOUNTING has no right to make. */
async function mockCapture(page: Page) {
  const state = { created: [] as SentBill[], uploads: 0, refused: [] as string[] }
  const view = () => ({
    ...storedBill('bill-new', 'DRAFT', state.created[0]),
    document: state.uploads ? { filename: 'miete.png', contentType: 'image/png', sizeBytes: PNG.length, uploadedAt: new Date().toISOString() } : null,
  })
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/inventory') || path.startsWith('/api/brands')) state.refused.push(path)
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json({ data: [VENDOR], total: 1, page: 1, pageSize: 20 })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/v-1'), (route) => route.fulfill(json(VENDOR)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/v-1/unbilled-receipts'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    state.created.push(route.request().postDataJSON() as SentBill)
    return route.fulfill(json(view()))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/bill-new/document'), (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ status: 200, contentType: 'image/png', body: PNG })
    state.uploads += 1
    return route.fulfill(json(view().document))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/bill-new'), (route) => route.fulfill(json(view())))
  return state
}

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Purchase bill permissions ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('ACCOUNTING sees the list with the Rechnung link', async ({ page }, testInfo) => {
      await mockCursorList(page, { path: '/api/purchase-invoices', rows: [bill('POSTED')], unpaged: 'offset' })
      const result = await openAs(page, 'ACCOUNTING', '/purchase-bills')
      await expect(page.getByText('UIA-ER-POSTED').first()).toBeVisible()
      await expect(page.getByRole('link', { name: /^Rechnung$/ })).toHaveAttribute('href', '/purchase-bills/new')
      expect(result.consoleErrors).toEqual([])
      await expectNoPageScroll(page)
      await testInfo.attach(`purchase-bills-accounting-list-create-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('ACCOUNTING captures a bill without an order and attaches the document', async ({ page }, testInfo) => {
      const state = await mockCapture(page)
      const result = await openAs(page, 'ACCOUNTING', '/purchase-bills/new?vendorId=v-1')
      await page.getByLabel(deFinance.purchaseBills.form.vendorBillNumber).fill('MIETE-01')
      const search = page.getByPlaceholder(deFinance.purchaseBills.form.searchPartsPlaceholder)
      await search.fill('Miete')
      await expect(page.getByText('„Miete“ als freie Position hinzufügen (Enter)')).toBeVisible()
      await search.press('Enter')
      const row = page.getByRole('row').filter({ has: page.locator('input[value="Miete"]') })
      await row.getByRole('textbox', { name: deFinance.columns.unitCost }).fill('100')
      await page.getByTestId('purchase-bill-document-input').setInputFiles({ name: 'miete.png', mimeType: 'image/png', buffer: PNG })
      await expect(page.getByText('miete.png')).toBeVisible()
      await testInfo.attach(`purchase-bills-accounting-capture-form-${label}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await page.getByRole('button', { name: deFinance.actions.createDraft }).click()

      await expect(page).toHaveURL(/\/purchase-bills\/bill-new$/)
      await expect(page.locator('input[value="MIETE-01"]')).toBeVisible()
      const line = page.locator('input[value="Miete"]')
      await expect(line).toBeVisible()
      const panel = page.getByRole('region', { name: deFinance.purchaseBills.document.title })
      await expect(panel.getByText('miete.png')).toBeVisible()
      await expect(panel.getByRole('img')).toBeVisible()
      // Toasts are fixed-position and would cover the captured areas.
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 })
      expect(state.created).toHaveLength(1)
      expect(state.created[0]).toMatchObject({ vendorInvoiceNumber: 'MIETE-01', items: [{ description: 'Miete', unitPrice: 100 }] })
      expect(state.uploads).toBe(1)
      expect(state.refused).toEqual([])
      expect(result.consoleErrors).toEqual([])
      await line.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`purchase-bills-accounting-captured-draft-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      await panel.getByText('miete.png').evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`purchase-bills-accounting-captured-document-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('ACCOUNTING copies a cancelled bill as a draft', async ({ page }, testInfo) => {
      await mockDetail(page, 'DRAFT')
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/bill-CANCELLED'), (route) =>
        route.fulfill(json({ ...bill('POSTED'), id: 'bill-CANCELLED', status: 'CANCELLED', paid_amount: '0.00', open_amount: '0.00', payments: [] })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/bill-CANCELLED/copy-as-draft'), (route) =>
        route.fulfill(json(bill('DRAFT'))),
      )
      const result = await openAs(page, 'ACCOUNTING', '/purchase-bills/bill-CANCELLED')
      const copy = page.getByRole('button', { name: deFinance.purchaseBills.cancel.copyAsDraft })
      await expect(copy).toBeVisible()
      await testInfo.attach(`purchase-bills-accounting-cancelled-copy-offer-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      await copy.click()
      await expect(page).toHaveURL(/\/purchase-bills\/bill-DRAFT$/)
      await expect(page.locator('input[value="UIA-ER-DRAFT"]')).toBeVisible()
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`purchase-bills-accounting-copied-draft-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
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

    test('ACCOUNTING corrects and posts a draft', async ({ page }, testInfo) => {
      await mockDetail(page, 'DRAFT')
      const state = {
        status: 'DRAFT' as 'DRAFT' | 'POSTED',
        sent: { vendorInvoiceNumber: 'UIA-ER-DRAFT', items: [{ description: LINES[0].description, quantity: 2, unitPrice: 50, taxRate: 20 }] } as SentBill,
        patched: [] as SentBill[],
      }
      const view = () => storedBill('bill-DRAFT', state.status, state.sent)
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/bill-DRAFT'), (route) => {
        if (route.request().method() === 'PATCH') {
          state.sent = route.request().postDataJSON() as SentBill
          state.patched.push(state.sent)
        }
        return route.fulfill(json(view()))
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/bill-DRAFT/post'), (route) => {
        state.status = 'POSTED'
        return route.fulfill(json(view()))
      })
      const result = await openAs(page, 'ACCOUNTING', '/purchase-bills/bill-DRAFT')
      await page.getByLabel(deFinance.purchaseBills.form.vendorBillNumber).fill('UIA-ER-KORR')
      const row = page.getByRole('row').filter({ has: page.locator(`input[value="${LINES[0].description}"]`) })
      await row.getByRole('textbox', { name: deFinance.columns.unitCost }).fill('60')
      await expect
        .poll(() => state.patched.at(-1))
        .toMatchObject({ vendorInvoiceNumber: 'UIA-ER-KORR', items: [{ unitPrice: 60 }] })
      await testInfo.attach(`purchase-bills-accounting-draft-edit-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: deFinance.actions.postBill }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: deFinance.actions.postBill }).click()

      await expect(page.getByRole('button', { name: deFinance.actions.markAsPaid })).toBeVisible()
      await expect(page.getByRole('button', { name: deFinance.actions.postBill })).toHaveCount(0)
      await expect(page.getByText('UIA-ER-KORR').first()).toBeVisible()
      await expect(page.getByText(/144,00/).first()).toBeVisible()
      expect(state.status).toBe('POSTED')
      expect(result.consoleErrors).toEqual([])
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 })
      await testInfo.attach(`purchase-bills-accounting-corrected-posted-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('SALES is offered no payment on a posted bill', async ({ page }, testInfo) => {
      await mockDetail(page, 'POSTED')
      // A paid part, so that the history could offer "Stornieren" to a role with the right.
      const payment = { id: 'p1', paid_at: new Date().toISOString(), amount: '40.00', discount_amount: '0.00', note: null, cancelled_at: null }
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/bill-POSTED'), (route) =>
        route.fulfill(json({ ...bill('POSTED'), paid_amount: '40.00', open_amount: '60.00', payments: [payment] })),
      )
      const result = await openAs(page, 'SALES', '/purchase-bills/bill-POSTED')
      await expect(page.getByText('UIA-ER-POSTED').first()).toBeVisible()
      await expect(page.getByRole('button', { name: deFinance.actions.markAsPaid })).toHaveCount(0)
      await expect(page.getByRole('button', { name: deFinance.purchaseBills.payment.cancel, exact: true })).toHaveCount(0)
      expect(result.consoleErrors).toEqual([])
      await testInfo.attach(`purchase-bills-sales-posted-detail-no-pay-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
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
