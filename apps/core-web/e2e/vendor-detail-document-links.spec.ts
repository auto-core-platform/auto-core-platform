import { test, expect, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockPurchaseBill, createMockPurchaseOrder, createMockVendor } from './utils/mock-factories'

const VENDOR_ID = 'vendor-links-1'

// Real pointer click at the cell's position (the stretched link overlays the row, so a locator click would wait on it).
async function clickCell(page: Page, row: RegExp, text: string) {
  const cell = page.getByRole('row', { name: row }).getByText(text)
  // Narrow screens scroll the wider table sideways and carry a fixed bottom nav: centre the cell in the viewport.
  await cell.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }))
  const box = await cell.boundingBox()
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
}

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
        purchase_invoices: [
          { id: 'bill-1', invoice_number: null, vendor_invoice_number: 'UIA-ER-02', status: 'POSTED', invoice_date: '2026-01-03', total_amount: '120.00' },
        ],
      }
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill({ json: vendor }))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/bank-history`), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/payables`), (route) => route.fulfill({ json: { open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 } }))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/invoices`), (route) =>
        route.fulfill({
          json: {
            data: [
              {
                id: 'bill-1', invoice_number: null, vendor_invoice_number: 'UIA-ER-02', status: 'POSTED', invoice_date: '2026-01-03',
                due_date: '2026-01-17', total_amount: '120.00', open_amount: '120.00', is_overdue: false,
              },
            ],
            meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 },
            total_amount_sum: '120.00',
          },
        }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) =>
        route.fulfill({
          json: {
            data: [
              {
                id: 'po-1',
                order_number: 'PO-2026-0004',
                status: 'SENT',
                createdAt: '2026-01-02T00:00:00.000Z',
                site: { id: 'site-1', name: 'Wien' },
                items: [],
              },
            ],
            meta: { page: 1, pageSize: 20, totalCount: 1, pageCount: 1, hasMore: false },
          },
        }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/bill-1'), (route) =>
        route.fulfill({
          json: {
            ...createMockPurchaseBill({ id: 'bill-1', vendor_invoice_number: 'UIA-ER-02', vendor, status: 'POSTED', total_amount: '120.00' }),
            paid_amount: '0.00',
            open_amount: '120.00',
            payments: [],
          },
        }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-1'), (route) =>
        route.fulfill({ json: createMockPurchaseOrder({ id: 'po-1', order_number: 'PO-2026-0004', vendor }) }),
      )
      await new AutoCorePage(page, 'Lieferant').navigate(`/vendors/${VENDOR_ID}`)

      const orderLink = page.getByRole('link', { name: 'Bestellung PO-2026-0004 öffnen' })
      await expect(orderLink).toHaveAttribute('href', '/purchase-orders/po-1')
      expect((await orderLink.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await orderLink.scrollIntoViewIfNeeded()
      await orderLink.focus()
      await expect(orderLink).toBeFocused()
      await testInfo.attach(`vendor-detail-order-links-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      const invoicesTab = page.getByRole('tab', { name: /^Rechnungen$/ })
      await invoicesTab.click()
      const billLink = page.getByRole('link', { name: 'Eingangsrechnung UIA-ER-02 öffnen' })
      await expect(billLink).toHaveAttribute('href', '/purchase-bills/bill-1')
      await expect(billLink).not.toHaveAttribute('tabindex', '-1')
      expect((await billLink.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      // Real Tab order: from the tab, press Tab until focus reaches the link.
      await invoicesTab.focus()
      for (let i = 0; i < 10 && !(await billLink.evaluate((el) => el === document.activeElement)); i += 1) {
        await page.keyboard.press('Tab')
      }
      await expect(billLink).toBeFocused()
      await billLink.scrollIntoViewIfNeeded()
      await testInfo.attach(`vendor-detail-invoice-links-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      // Whole row is clickable: click the status cell, not the number.
      await clickCell(page, /UIA-ER-02/, 'Gebucht')
      await expect(page).toHaveURL(/\/purchase-bills\/bill-1$/)
      await expect(page.getByText('UIA-ER-02').first()).toBeVisible()
      await testInfo.attach(`vendor-detail-invoice-opened-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      // Order row: click the date cell, not the number.
      // Back returns to the tab the bill was opened from (AUT-3728).
      await page.goBack()
      await expect(invoicesTab).toHaveAttribute('data-state', 'active')
      await page.getByRole('tab', { name: /^Offene Bestellungen$/ }).click()
      await clickCell(page, /PO-2026-0004/, 'Gesendet')
      await expect(page).toHaveURL(/\/purchase-orders\/po-1$/)
    })
  }
})
