import { expect, test, type Page } from '@playwright/test'
import { DE_FINANCE } from './helpers/de-finance'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import { createMockListResponse, createMockPurchaseOrder, createMockVendor } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { mockVendorDetailApi } from './utils/vendor-detail-mocks'

/** AUT-3704: an order started from the vendor file must keep that vendor (synthetic data). */
const create = DE_FINANCE.purchaseOrders.create

const names = ['Audi Parts Direct', 'Birner', 'Bosch', 'Continental', 'Derendinger', 'Febi', 'Hella', 'Mahle', 'Mann Filter', 'Sachs', 'Valeo', 'Zulu Teile']
const slug = (name: string) => `vendor-${name.toLowerCase().replace(/[^a-z]/g, '')}`
const vendors = names.map((name) => ({ ...createMockVendor({ id: slug(name), name, account_number: `K-${name.length}`, supportedBrands: [] }), is_active: true }))
// Inside the first list page, but below the fold of the list: it has to be scrolled to.
const sachs = vendors[9]
const order = createMockPurchaseOrder({ id: 'po-new', order_number: 'PO-2026-0007', status: 'DRAFT', vendor_id: sachs.id, vendor: sachs, items: [] })

async function mockFlow(page: Page) {
  const posts: unknown[] = []
  await mockVendorDetailApi(page, vendors.map((vendor) => ({ ...vendor })), { deleteMode: 'refuse' })
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${order.id}`), (route) => route.fulfill({ json: order }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${order.id}/receipts`), (route) => route.fulfill({ json: [] }))
  // The order page asks for this right after it opens; without a mock the 502 races the last error check.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${sachs.id}/unbilled-receipts`), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/capped-count'), (route) => route.fulfill({ json: { count: 0, isCapped: false } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders'), async (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON())
      await route.fulfill({ status: 201, json: order })
      return
    }
    await route.fulfill({ json: createMockListResponse([]) })
  })
  return posts
}

/** Exactly one row is highlighted and it is the vendor of the file, visible inside the list without scrolling. */
async function expectOnlySachsMarked(page: Page) {
  const marked = page.locator('[cmdk-item][data-selected="true"]')
  await expect(marked).toHaveCount(1)
  await expect(marked).toContainText(sachs.name)
  await expect(marked).toBeInViewport({ ratio: 1 })
  await expect(page.getByTestId('po-create-vendor')).toHaveText(create.selectedVendor.replace('{{name}}', sachs.name))
}

for (const viewport of [{ width: 375, height: 812 }, { width: 768, height: 1024 }, { width: 1280, height: 720 }]) {
  test.describe(`AUT-3704 order from the vendor file at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('WHEN ordering from the file and pressing Enter in the empty search THEN the order goes to that vendor', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posts = await mockFlow(page)
      await new AutoCorePage(page, sachs.name).navigate(`/vendors/${sachs.id}`)
      await page.getByRole('link', { name: create.createButton }).click()

      await expectOnlySachsMarked(page)
      if (viewport.width < 768) await expectNoPageScroll(page)
      await testInfo.attach(`po-from-vendor-preset-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('combobox', { name: create.searchLabel }).click()
      await page.keyboard.press('Enter')
      await expectOnlySachsMarked(page)
      await testInfo.attach(`po-from-vendor-enter-kept-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: create.createButton }).click()
      await expect(page).toHaveURL(/\/purchase-orders\/po-new/)
      expect(posts).toHaveLength(1)
      expect(posts[0]).toMatchObject({ vendorId: sachs.id })
      expect(errors).toEqual([])
    })

    test('WHEN a search is typed and cleared THEN the vendor of the file is marked again', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockFlow(page)
      await page.goto(`/purchase-orders/new?vendorId=${sachs.id}`)
      await expectOnlySachsMarked(page)

      const search = page.getByRole('combobox', { name: create.searchLabel })
      await search.fill('Audi')
      await expect(page.getByRole('option')).toHaveCount(1)
      await search.fill('')
      await expectOnlySachsMarked(page)
      await search.press('Enter')
      await expectOnlySachsMarked(page)
      await testInfo.attach(`po-from-vendor-search-cleared-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}
