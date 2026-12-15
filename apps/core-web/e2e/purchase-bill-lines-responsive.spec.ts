import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockPurchaseInvoiceSummary } from './utils/purchase-invoice-summary-mock'
import { trackErrors } from './utils/track-errors'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'

/** AUT-2343: the line items of a posted purchase bill show every value without sideways scrolling on phone and tablet. */
const vendor = createMockVendor({ id: 'v-lines', name: 'Lieferant Eins' })
const BILL = {
  ...createMockPurchaseBill({ id: 'pi-lines', vendor_invoice_number: 'UIA-ER-02', vendor, status: 'POSTED', total_amount: '763.20' }),
  paid_amount: '0.00',
  open_amount: '763.20',
  payments: [],
  lines: [
    {
      id: 'l1',
      description: 'Bremsbeläge vorne',
      quantity: '12',
      unit_price: '53.00',
      tax_rate: 20,
      line_total: '763.20',
      purchase_order_item: { id: 'poi-1', purchase_order_id: 'po-9', purchase_order: { id: 'po-9', order_number: 'PO-2026-0004' } },
    },
  ],
}

async function openBill(page: Page) {
  await mockPurchaseInvoiceSummary(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/pi-lines'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BILL) }),
  )
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  }
  await new AutoCorePage(page, 'UIA-ER-02').navigate('/purchase-bills/pi-lines')
  await expect(page.getByRole('heading', { name: 'Positionen' })).toBeVisible()
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  const body = await page.getByRole('heading', { name: 'Positionen' }).locator('..').screenshot()
  await testInfo.attach(name, { body, contentType: 'image/png' })
}

/** Width of the table scroll region's content minus its visible width: 0 means nothing hides to the right. */
const hiddenWidth = (page: Page) =>
  page.getByRole('region', { name: 'Scrollbare Tabelle' }).evaluate((node) => node.scrollWidth - node.clientWidth)

/** Every value of the line is visible inside the screen and nothing hides in the table's scroll region. */
async function expectCardWithoutSideScroll(page: Page, width: number) {
  const errors = trackErrors(page)
  await openBill(page)

  const line = page.getByRole('row').filter({ hasText: 'Bremsbeläge vorne' })
  for (const text of ['12', '53,00', '20', '636,00', '763,20', 'PO-2026-0004']) {
    await expect(line).toContainText(text)
  }
  for (const label of ['Stückpreis', 'USt', 'Netto', 'Brutto']) {
    await expect(line.locator(`[data-label^="${label}"]`)).toBeVisible()
  }
  expect(await hiddenWidth(page)).toBeLessThanOrEqual(0)
  const box = (await line.locator('td').last().boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(width)
  expect(errors).toEqual([])
}

test.describe('Eingangsrechnung Positionen (AUT-2343) on phone and tablet', () => {
  test('WHEN the posted bill opens at 390px THEN all values of a line are visible without sideways scrolling', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await expectCardWithoutSideScroll(page, 390)
    await testInfo.attach('purchase-bill-lines-cards-de-390', { body: await page.getByRole('heading', { name: 'Positionen' }).locator('..').screenshot(), contentType: 'image/png' })
  })

  test('WHEN the posted bill opens at 768px THEN no column is cut off', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    await expectCardWithoutSideScroll(page, 768)
    await testInfo.attach('purchase-bill-lines-cards-de-768', { body: await page.getByRole('heading', { name: 'Positionen' }).locator('..').screenshot(), contentType: 'image/png' })
  })
})

test.describe('Eingangsrechnung Positionen (AUT-2343) at 1280px', () => {
  test.use({ viewport: { width: 1280, height: 900 } })

  test('WHEN the posted bill opens on desktop THEN the table keeps its column headers', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openBill(page)

    const headers = page.getByRole('columnheader')
    await expect(headers).toHaveCount(7)
    for (const name of ['Beschreibung', 'Menge', 'Stückpreis', 'Netto', 'Brutto']) {
      await expect(headers.filter({ hasText: name }).first()).toBeVisible()
    }
    expect(errors).toEqual([])
    await attach(testInfo, 'purchase-bill-lines-table-de-1280', page)
  })
})
