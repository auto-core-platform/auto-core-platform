import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockInventoryItem, createMockListResponse, createMockSalesOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import { mockPartPrices } from './utils/mock-part-prices'

test.beforeEach(({ page }) => mockPartPrices(page))

// AUT-3359: order lines ask for the site stock; an empty answer leaves the figures of the part search.
test.beforeEach(async ({ page }) => {
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) => route.fulfill({ json: [] }))
})

const VIEWPORTS = [
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
] as const

// Read-only lines (the order already has an invoice); the editable detail lines are covered in sales-order-detail-edit.spec.ts.
const order = {
  ...createMockSalesOrder({
    id: 'so-lines-1',
    order_number: 'SO-2026-0900',
    status: 'CONFIRMED',
    total_amount: '134.00',
    invoice: { id: 'inv-lines-1', invoice_number: null, status: 'DRAFT' },
  }),
  items: [
    { id: 'l1', description: 'Ölfilter Mahle Modell 7', quantity: '2', picked_quantity: '1', tax_rate: 20, unit_price: '67', total: '134', catalog_item: { sku: 'OF-1007-MAH' } },
  ],
}

async function mockShell(page: Page) {
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
}

async function expectFieldsUsable(page: Page, ids: string[], minWidth: number) {
  for (const id of ids) {
    const box = (await page.locator(id).boundingBox())!
    expect(box.width, `${id} width`).toBeGreaterThanOrEqual(minWidth)
    expect(box.height, `${id} height`).toBeGreaterThanOrEqual(44)
  }
}

/** AUT-1634: order lines are cards on tablet and phone, with quantity and price fully usable. */
test.describe('Sales order lines layout (AUT-1634)', () => {
  for (const { width, height } of VIEWPORTS) {
    test(`WHEN a line is added at ${width}px THEN quantity and price are at least 80x44, show their value and nothing scrolls sideways`, async ({ page }, testInfo) => {
      const problems = trackErrors(page)
      await page.setViewportSize({ width, height })
      await mockShell(page)
      const part = createMockInventoryItem({ id: 'part-1', sku: 'OF-1007-MAH', name: 'Ölfilter Mahle Modell 7', price: 67 })
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([part]) }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) => route.fulfill({ json: createMockListResponse([]) }))

      await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
      await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
      await page.getByRole('option', { name: /OF-1007-MAH/ }).click()

      await expect(page.locator('#line-0-price')).toHaveValue('67,00')
      // AUT-1636: description is the name only; the part number shows once, on its own line.
      await expect(page.locator('#line-0-description')).toHaveValue('Ölfilter Mahle Modell 7')
      await expect(page.getByTestId('sales-order-line-sku-0')).toHaveText('OF-1007-MAH')
      await expect(page.getByText('OF-1007-MAH', { exact: true })).toHaveCount(1)
      await expectFieldsUsable(page, ['#line-0-description', '#line-0-quantity', '#line-0-price'], 80)
      if (width < 600) await expect(page.getByRole('columnheader', { name: deSales.orders.create.columns.price })).toBeHidden()
      const remove = (await page.getByRole('button', { name: /entfernen|Remove/i }).boundingBox())!
      expect(remove.width).toBeGreaterThanOrEqual(44)
      expect(remove.height).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      expect(problems).toEqual([])
      await testInfo.attach(`sales-order-create-line-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test(`WHEN the order detail opens at ${width}px THEN each line is a card without sideways scrolling`, async ({ page }, testInfo) => {
      const problems = trackErrors(page)
      await page.setViewportSize({ width, height })
      await mockShell(page)
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) => route.fulfill({ json: order }))

      await page.goto(`/sales-orders/${order.id}`)
      await expect(page.getByText('Ölfilter Mahle Modell 7')).toBeVisible()
      await expect(page.getByTestId('sales-order-picked-l1')).toBeVisible()
      await expect(page.getByText('OF-1007-MAH')).toHaveCount(1)
      if (width < 600) await expect(page.getByRole('columnheader', { name: deSales.orders.detail.columns.price })).toBeHidden()
      await expect(page.getByRole('table', { name: deSales.orders.detail.tableAria })).toContainText('67,00')
      await expectNoPageScroll(page)
      expect(problems).toEqual([])
      await testInfo.attach(`sales-order-detail-lines-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }

  test('WHEN the new order has no lines at 390px THEN the empty hint shows and nothing overflows', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await mockShell(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) => route.fulfill({ json: createMockListResponse([]) }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([]) }))
    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await expect(page.getByText(deSales.orders.create.noItemsAddItem)).toBeVisible()
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('sales-order-create-empty-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the order detail opens on desktop THEN the lines stay a table with column headers', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockShell(page)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) => route.fulfill({ json: order }))
    await page.goto(`/sales-orders/${order.id}`)
    for (const name of [deSales.orders.detail.columns.qty, deSales.orders.detail.columns.price, deSales.orders.detail.columns.total]) {
      await expect(page.getByRole('columnheader', { name, exact: true })).toBeVisible()
    }
    expect(problems).toEqual([])
    await testInfo.attach('sales-order-detail-lines-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
