import { expect, test } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_FINANCE } from './helpers/de-finance'
import { trackFlowErrors } from './helpers/flow-errors'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

/** AUT-2570: an intra-community bill at 0 % shows the server total (net) and offers only 0 % (synthetic data). */
const BILL_ID = 'bill-ig-total-2570'
const VENDOR = createMockVendor({ id: 'vendor-ig-total-2570', name: 'Teile Beispiel GmbH' })

for (const width of [375, 1280]) {
  test(`${width}px DE: intra-community bill shows the net payable and only 0 %`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = trackFlowErrors(page)
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    const bill = createMockPurchaseBill({
      id: BILL_ID,
      vendor_invoice_number: 'RE-2570',
      vendor: VENDOR,
      status: 'DRAFT',
      total_amount: '100.00',
      lines: [
        {
          id: 'line-ig-1',
          purchase_invoice_id: BILL_ID,
          purchase_order_item_id: null,
          description: 'Teil aus der EU',
          quantity: '1.00',
          unit_price: '100.00',
          tax_rate: 0,
          tax_code: 'INTRA_COMMUNITY',
          line_total: '100.00',
        },
      ],
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) =>
      route.fulfill(json(bill)),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR.id}`), (route) => route.fulfill(json(VENDOR)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
      route.fulfill(json(createMockListResponse([VENDOR]))),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR.id}/unbilled-receipts`), (route) =>
      route.fulfill(json([])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill(json(createMockListResponse([]))),
    )
    await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/${BILL_ID}`)

    const total = page.getByText(deFinance.purchaseBills.form.summaryTotal).first().locator('xpath=ancestor::div[2]')
    await expect(total).toContainText(/100,00\s*€/)
    const row = page.getByRole('row').filter({ has: page.locator('input[value="Teil aus der EU"]') })
    const rate = row.getByRole('combobox', { name: deFinance.columns.taxPercent })
    await row.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await expect(rate.locator('option')).toHaveText(['0 %'])
    await expect(rate).toHaveValue('0')
    await expect(row).toContainText(/100,00\s*€/)
    if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach(`bill-ig-net-line-rate-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(total).toBeVisible()
    await testInfo.attach(`bill-ig-net-total-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors.failedResponses).toEqual([])
    expect(errors.consoleErrors).toEqual([])
  })
}
