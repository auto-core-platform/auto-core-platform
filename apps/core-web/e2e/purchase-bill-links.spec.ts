import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'

const BILL_ID = 'bill-links-1'
const PO_ID = 'po-links-1'

test.describe('AUT-1533: Eingangsrechnung verlinkt Lieferant und Bestellung', () => {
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
    page.on('requestfailed', (r) => {
      if (r.url().includes('/api/')) problems.push(`requestfailed: ${r.url()}`)
    })
  })
  test.afterEach(() => {
    expect(problems).toEqual([])
  })

  for (const width of [375, 1280]) {
    test(`WHEN Rechnung aus Bestellung THEN Lieferant und Bestellnummer sind Links (${width})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
      const vendor = createMockVendor({ name: 'Teile GmbH' })
      const bill = {
        ...createMockPurchaseBill({
          id: BILL_ID,
          vendor_invoice_number: 'UIA-ER-02',
          vendor,
          status: 'POSTED',
          total_amount: '120.00',
          lines: [
            {
              id: 'l1',
              description: 'Bremsbeläge',
              quantity: '2',
              unit_price: '50.00',
              line_total: '100.00',
              purchase_order_item: { id: 'poi1', purchase_order_id: PO_ID, purchase_order: { id: PO_ID, order_number: 'PO-2026-0004' } },
            },
            { id: 'l2', description: 'Freitext', quantity: '1', unit_price: '20.00', line_total: '20.00' },
          ],
        }),
        paid_amount: '0.00',
        open_amount: '120.00',
        payments: [],
      }
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bill) }),
      )
      await new AutoCorePage(page, 'Rechnung').navigate(`/purchase-bills/${BILL_ID}`)

      const vendorLink = page.getByRole('link', { name: 'Teile GmbH' })
      const poLink = page.getByRole('link', { name: 'PO-2026-0004' })
      await expect(vendorLink).toHaveAttribute('href', `/vendors/${vendor.id}`)
      await expect(poLink).toHaveAttribute('href', `/purchase-orders/${PO_ID}`)
      await expect(poLink).toBeVisible()
      expect((await poLink.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      expect((await vendorLink.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`purchase-bill-links-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }
})
