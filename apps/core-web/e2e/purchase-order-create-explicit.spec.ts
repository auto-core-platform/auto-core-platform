import { test, expect, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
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
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${order.id}/receipts`), json([]))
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

  test('"Bestellung anlegen" creates once and lands in the detail with focus in the part search', async ({ page }, testInfo) => {
    const { posts, errors } = await mockFlow(page)
    await page.goto('/purchase-orders/new')
    await page.getByRole('option', { name: /Mahle Parts Direct/ }).click()
    await page.getByRole('button', { name: 'Bestellung anlegen' }).click()

    await expect(page).toHaveURL(/\/purchase-orders\/po-new/)
    await expect(page.getByPlaceholder('Teilenummer oder Bezeichnung suchen…')).toBeFocused()
    expect(posts).toHaveLength(1)
    expect(JSON.parse(posts[0])).toMatchObject({ vendorId: vendor.id, items: [] })
    expect(errors).toEqual([])
    await testInfo.attach('po-create-detail-quick-add-focus-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-3282: a coded refusal shows its reason in the list, not the generic text', async ({ page }, testInfo) => {
    await mockFlow(page)
    // Registered last, so it wins over the success answer of mockFlow.
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders'), async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'PURCHASE_ORDER_VENDOR_INACTIVE', message: 'Vendor is inactive' }),
        })
        return
      }
      await json(createMockListResponse([]))(route)
    })
    await page.goto('/purchase-orders/new')
    await page.getByRole('option', { name: /Mahle Parts Direct/ }).click()
    await page.getByRole('button', { name: 'Bestellung anlegen' }).click()

    const alert = page.getByRole('alert').filter({ hasText: 'Der Lieferant ist inaktiv' })
    await expect(alert).toBeVisible()
    await expect(alert).not.toContainText('Bestellung konnte nicht angelegt werden')
    await testInfo.attach('po-create-refused-reason-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
