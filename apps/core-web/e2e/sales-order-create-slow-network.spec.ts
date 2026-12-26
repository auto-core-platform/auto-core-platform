import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockInventoryItem, createMockListResponse, createMockSalesOrder } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import { mockPartPrices } from './utils/mock-part-prices'

test.beforeEach(({ page }) => mockPartPrices(page))

// AUT-3359: order lines ask for the site stock; an empty answer leaves the figures of the part search.
test.beforeEach(async ({ page }) => {
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) => route.fulfill({ json: [] }))
})

const PHONE = { width: 375, height: 812 }

/** A server that stores an order the moment a POST arrives (like the real one) and answers after `delayMs`. */
async function mockSlowOrders(page: Page, delayMs: number) {
  const customer = createMockCustomer({ id: 'cust-slow-1', first_name: 'Ada', last_name: 'Lovelace' })
  const part = createMockInventoryItem({ id: 'part-slow-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 })
  const created: string[] = []
  const keys: Array<string | undefined> = []
  const patches: Array<{ items: Array<Record<string, unknown>> }> = []
  const saved = (id: string) => ({
    ...createMockSalesOrder({ id, order_number: 'SO-2026-0800', status: 'DRAFT', customer }),
    items: [{ id: 'line-1' }],
  })

  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-slow-1'), (route) => route.fulfill({ json: customer }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([customer]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([part]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: createMockListResponse([]) })
    const id = `so-slow-${created.length + 1}`
    created.push(id)
    keys.push(route.request().headers()['idempotency-key'])
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    await route.fulfill({ status: 201, json: saved(id) }).catch(() => undefined)
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-slow-1'), async (route) => {
    if (route.request().method() === 'PATCH') patches.push(route.request().postDataJSON())
    await route.fulfill({ json: saved('so-slow-1') })
  })
  return { created, keys, patches, customer }
}

async function pickCustomerAndPart(page: Page) {
  await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
  await page.getByRole('combobox').first().click()
  await page.getByRole('option', { name: /Ada Lovelace/i }).click()
  await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
  await page.getByRole('option', { name: /OIL-1/ }).click()
}

test.describe('New sales order on a slow connection (AUT-3351)', () => {
  test.use({ viewport: PHONE })

  for (const delayMs of [400, 800, 1500, 5000]) {
    test(`WHEN the first save takes ${delayMs} ms and nothing is typed THEN exactly one order exists and no further request is sent`, async ({ page }, testInfo) => {
      const problems = trackErrors(page)
      const server = await mockSlowOrders(page, delayMs)
      await pickCustomerAndPart(page)

      await expect.poll(() => server.created.length).toBe(1)
      await page.waitForTimeout(delayMs + 3000)

      expect(server.created).toHaveLength(1)
      expect(server.keys[0]).toBeTruthy()
      expect(server.patches).toHaveLength(0)
      expect(problems).toEqual([])
      await testInfo.attach(`sales-order-slow-${delayMs}ms-one-order-de-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  for (const delayMs of [400, 800, 1500, 5000]) {
    test(`WHEN a quantity is typed while the order is being created (${delayMs} ms) THEN it is saved afterwards as one change to the same order`, async ({ page }, testInfo) => {
      const server = await mockSlowOrders(page, delayMs)
      await pickCustomerAndPart(page)
      await expect.poll(() => server.created.length).toBe(1)

      const quantity = page.locator('input[inputmode="decimal"]').first()
      await quantity.fill('3')
      await expect.poll(() => server.patches.length, { timeout: delayMs + 10000 }).toBe(1)
      await page.waitForTimeout(2500)

      expect(server.created).toHaveLength(1)
      expect(server.patches).toHaveLength(1)
      expect(server.patches[0].items[0]).toMatchObject({ id: 'line-1', quantity: 3 })
      await expect(quantity).toHaveValue('3')
      // Tall viewport: the fixed bottom navigation no longer covers the line, so the image shows quantity 3 and the saved status.
      await page.setViewportSize({ width: PHONE.width, height: 1400 })
      await expect(page.getByText(deCommon.documentSave.saved)).toBeVisible()
      await testInfo.attach(`sales-order-slow-${delayMs}ms-edit-during-create-de-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN Done is double-clicked quickly THEN exactly one order is created and its detail page opens', async ({ page }, testInfo) => {
    const server = await mockSlowOrders(page, 600)
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-slow-1'), (route) =>
      route.fulfill({ json: { ...createMockSalesOrder({ id: 'so-slow-1', order_number: 'SO-2026-0800', status: 'DRAFT', customer: server.customer }), items: [] } }),
    )
    await pickCustomerAndPart(page)
    await page.getByRole('button', { name: deSales.orders.create.done }).dblclick({ delay: 20 })

    await expect(page).toHaveURL(/\/sales-orders\/so-slow-1$/)
    await page.waitForTimeout(1500)
    expect(server.created).toHaveLength(1)
    await testInfo.attach('sales-order-done-double-click-one-order-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
