import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockVendor } from './utils/mock-factories'

const VENDOR_ID = 'vendor-links-1'

test.describe('AUT-1840: Lieferanten-Detail verlinkt Rechnungen und Bestellungen', () => {
  let problems: string[] = []
  test.beforeEach(({ page }) => {
    problems = []
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) problems.push(`console: ${m.text()}`)
    })
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
    page.on('response', (r) => {
      if (r.url().includes('/api/') && r.status() >= 400) problems.push(`http ${r.status()}: ${r.url()}`)
    })
  })
  test.afterEach(() => {
    expect(problems).toEqual([])
  })

  for (const width of [375, 1280]) {
    test(`WHEN Rechnungsverlauf und Bestellungen THEN Zeilen sind per Tab erreichbare Links (${width})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
      const vendor = {
        ...createMockVendor({ id: VENDOR_ID, name: 'Teile GmbH' }),
        purchase_orders: [
          { id: 'po-1', order_number: 'PO-2026-0004', status: 'SENT', createdAt: '2026-01-02T00:00:00.000Z', items: [] },
        ],
        purchase_invoices: [
          { id: 'bill-1', invoice_number: null, vendor_invoice_number: 'UIA-ER-02', status: 'POSTED', invoice_date: '2026-01-03', total_amount: '120.00' },
        ],
      }
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill({ json: vendor }))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/bank-history`), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill({ json: [] }))
      await new AutoCorePage(page, 'Lieferant').navigate(`/vendors/${VENDOR_ID}`)

      const orderLink = page.getByRole('link', { name: 'Bestellung PO-2026-0004 öffnen' })
      await expect(orderLink).toHaveAttribute('href', '/purchase-orders/po-1')
      expect((await orderLink.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`vendor-detail-order-links-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('tab', { name: /Rechnungsverlauf/ }).click()
      const billLink = page.getByRole('link', { name: 'Eingangsrechnung UIA-ER-02 öffnen' })
      await expect(billLink).toHaveAttribute('href', '/purchase-bills/bill-1')
      expect((await billLink.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await billLink.focus()
      await expect(billLink).toBeFocused()
      await testInfo.attach(`vendor-detail-invoice-links-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})
