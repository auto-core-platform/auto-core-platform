import { test, expect, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { mockEmptyPurchaseOrderHistory } from "./utils/purchase-order-history-mock";
import {
  createMockBrand,
  createMockListResponse,
  createMockPurchaseOrder,
  createMockVendor,
} from './utils/mock-factories'

const brand = createMockBrand({ id: 7, name: 'Mahle' })
const vendor = createMockVendor({
  id: 'vendor-mahle',
  name: 'Mahle Parts Direct',
  supportedBrands: [brand],
})
const order = createMockPurchaseOrder({ id: 'po-new', order_number: 'PO-2026-0007', status: 'DRAFT', vendor_id: vendor.id, vendor, items: [] })

const json = (body: unknown) => (route: Route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function mockFlow(page: Page) {
  const posts: string[] = []
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), json([]))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), json([]))
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), json(createMockListResponse([brand])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), json(createMockListResponse([vendor])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), json(createMockListResponse([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}/unbilled-receipts`), json([]))
  await mockEmptyPurchaseOrderHistory(page);
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${order.id}`), json(order))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/capped-count'), json({ count: 0, isCapped: false }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders'), async (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postData() ?? '')
      await json(order)(route)
      return
    }
    await json(createMockListResponse([]))(route)
  })
  return { posts, errors }
}

test.describe('AUT-1556: vendor pick is only a selection', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('picking a vendor sends no POST; Back leaves no order', async ({ page }, testInfo) => {
    const { posts, errors } = await mockFlow(page)
    await page.goto('/purchase-orders/new')
    await page.getByRole('button', { name: 'Mahle' }).click()
    await page.getByRole('button', { name: /Mahle Parts Direct/ }).click()
    await page.waitForTimeout(3000)

    await expect(page).toHaveURL(/\/purchase-orders\/new$/)
    await expect(page.getByRole('button', { name: 'Bestellung anlegen' })).toBeEnabled()
    expect(posts).toHaveLength(0)
    await testInfo.attach('po-create-vendor-picked-no-post-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: 'Zurück' }).click()
    await page.waitForTimeout(1500)
    await expect(page).toHaveURL(/\/purchase-orders\/new$/)
    expect(posts).toHaveLength(0)
    expect(errors).toEqual([])
    await testInfo.attach('po-create-back-no-order-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('"Bestellung anlegen" creates once and lands in the detail with focus in the part search', async ({ page }, testInfo) => {
    const { posts, errors } = await mockFlow(page)
    await page.goto('/purchase-orders/new')
    await page.getByRole('button', { name: 'Mahle' }).click()
    await page.getByRole('button', { name: /Mahle Parts Direct/ }).click()
    await page.getByRole('button', { name: 'Bestellung anlegen' }).click()

    await expect(page).toHaveURL(/\/purchase-orders\/po-new/)
    await expect(page.getByPlaceholder('Teilenummer oder Bezeichnung suchen…')).toBeFocused()
    expect(posts).toHaveLength(1)
    expect(JSON.parse(posts[0])).toMatchObject({ vendorId: vendor.id, items: [] })
    expect(errors).toEqual([])
    await testInfo.attach('po-create-detail-quick-add-focus-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
