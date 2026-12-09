import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockInventoryItem, createMockListResponse, createMockSalesOrder } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

const PHONE = { width: 375, height: 812 }
const ORDER_ID = 'so-detail-edit'

type Line = {
  id: string
  catalog_item_id: string | null
  description: string
  quantity: string
  unit_price: string
  total: string
  tax_rate: string
  picked_quantity: string
}

const line = (id: string, description: string, quantity: number, price: number): Line => ({
  id,
  catalog_item_id: null,
  description,
  quantity: String(quantity),
  unit_price: String(price),
  total: String(quantity * price),
  tax_rate: '20',
  picked_quantity: '0',
})

/** Stateful sales order API: the PATCH replaces the lines like the real diff-based update. */
async function mockOrder(page: Page, overrides: Record<string, unknown>, lines: Line[], patches: Array<{ items: Array<Record<string, unknown>> }>) {
  const part = createMockInventoryItem({ id: 'part-1', sku: 'OIL-2', name: 'Motoroil', price: 25 })
  let items = lines
  const order = () => ({ ...createMockSalesOrder({ id: ORDER_ID, ...overrides }), items })
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill({ json: createMockListResponse([part]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { items: Array<Record<string, unknown>> }
      patches.push(body)
      items = body.items.map((row, index) =>
        line(
          String(row.id ?? `new-${index}`),
          String(row.description),
          Number(row.quantity),
          Number(row.unit_price),
        ),
      )
      await route.fulfill({ json: order() })
      return
    }
    await route.fulfill({ json: order() })
  })
}

test.describe('Sales order detail editor (AUT-1620)', () => {
  test.use({ viewport: PHONE })

  test('draft without invoice: add a line, change the quantity, reload keeps it', async ({ page }, testInfo) => {
    const patches: Array<{ items: Array<Record<string, unknown>> }> = []
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('response', (res) => {
      if (res.url().includes('/api/sales-orders') && res.status() >= 400) errors.push(`${res.status()} ${res.url()}`)
    })
    await mockOrder(page, { status: 'DRAFT' }, [line('line-1', 'Bremsscheibe', 1, 80)], patches)

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await expect(page.getByRole('heading', { name: deSales.orders.create.lineItems })).toBeVisible()
    await expect(page.locator('input[type="number"]').first()).toHaveValue('1')

    const added = page.waitForResponse((res) => res.request().method() === 'PATCH')
    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /OIL-2/ }).click()
    await added
    expect(patches[0].items).toHaveLength(2)
    expect(patches[0].items[0]).toMatchObject({ id: 'line-1', quantity: 1 })

    const changed = page.waitForResponse((res) => res.request().method() === 'PATCH')
    await page.locator('input[type="number"]').first().fill('3')
    await changed
    expect(patches[patches.length - 1].items[0]).toMatchObject({ id: 'line-1', quantity: 3 })
    await expect(page.getByText(deCommon.documentSave.saved)).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-detail-line-added-qty-changed-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.reload()
    await expect(page.locator('input[type="number"]').first()).toHaveValue('3')
    await expect(page.getByRole('row')).toHaveCount(3)
    expect(errors).toEqual([])
  })

  test('order with an invoice is read-only and says why', async ({ page }, testInfo) => {
    const patches: Array<{ items: Array<Record<string, unknown>> }> = []
    await mockOrder(
      page,
      { status: 'CONFIRMED', invoice: { id: 'inv-1', invoice_number: 'R-2026-1' } },
      [line('line-1', 'Bremsscheibe', 1, 80)],
      patches,
    )

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await expect(page.getByTestId('sales-order-locked-notice')).toContainText(deSales.orders.detail.lockedTitle)
    await expect(page.locator('input[type="number"]')).toHaveCount(0)
    await expect(page.getByText('Bremsscheibe')).toBeVisible()
    await page.getByRole('button', { name: deSales.orders.detail.lockedAria }).click()
    await expect(page.getByText(deSales.orders.detail.lockedHint).last()).toBeVisible()
    expect(patches).toHaveLength(0)
    await testInfo.attach('sales-order-detail-invoiced-readonly-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('draft without lines shows the empty state and a failed save shows the error', async ({ page }, testInfo) => {
    const part = createMockInventoryItem({ id: 'part-1', sku: 'OIL-2', name: 'Motoroil', price: 25 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([part]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), async (route) => {
      if (route.request().method() === 'PATCH') {
        await route.fulfill({ status: 500, json: { message: 'boom' } })
        return
      }
      await route.fulfill({ json: { ...createMockSalesOrder({ id: ORDER_ID }), items: [] } })
    })

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await expect(page.getByText(deSales.orders.create.noItemsAddItem)).toBeVisible()
    await testInfo.attach('sales-order-detail-empty-lines-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /OIL-2/ }).click()
    await expect(page.locator('span', { hasText: deCommon.documentSave.error })).toBeVisible({ timeout: 15_000 })
    await testInfo.attach('sales-order-detail-save-error-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
