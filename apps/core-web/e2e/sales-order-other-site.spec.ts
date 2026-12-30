import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { heightOf } from './utils/height-of'
import { createMockInventoryItem, createMockListResponse, createMockSalesOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

/** AUT-3362: an order of Wien opened while Graz is active names its site and shows the stock of Wien. */
const ORDER_ID = 'so-wien'
const ACTIVE_SITE = { id: 'e2e-site-id', code: 'G', name: 'Graz', legalEntityId: 'le-1' }
const SITES = [ACTIVE_SITE, { id: 'site-wien', code: 'W', name: 'Wien', legalEntityId: 'le-1' }]

const part = (quantity: number, bin: string) =>
  createMockInventoryItem({
    id: 'part-1',
    sku: 'AF-1006-BOS',
    name: 'Luftfilter',
    price: 25,
    quantity_available: quantity,
    default_location: bin,
  })

async function openOrder(page: Page, { siteId = 'site-wien', partsStatus = 200 } = {}) {
  const errors: string[] = []
  const inventoryReads: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) {
      errors.push(`console: ${message.text()}`)
    }
  })
  page.on('request', (request) => {
    if (/\/api\/inventory(\?|$)/.test(request.url())) inventoryReads.push(request.url())
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: SITES }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill({ json: createMockListResponse([part(14, 'WH-GRZ-01-A02')]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}/parts`), (route) =>
    route.fulfill(
      partsStatus === 200
        ? { json: createMockListResponse([part(12, 'WH-VIE-01-BIN-01')]) }
        : { status: partsStatus, json: { message: 'boom' } },
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), (route) =>
    route.fulfill({ json: { ...createMockSalesOrder({ id: ORDER_ID }), site_id: siteId } }),
  )
  await page.goto(`/sales-orders/${ORDER_ID}`)
  await expect(page.getByRole('heading', { name: deSales.orders.create.lineItems })).toBeVisible()
  return { errors, inventoryReads }
}

const openPartSearch = (page: Page) => page.getByRole('button', { name: deSales.orders.create.addLine }).click()

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test(`WHEN Graz is active and an order of Wien is opened at ${viewport.width}px THEN the page names Wien and the part search shows stock and bin of Wien`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    const { errors, inventoryReads } = await openOrder(page)

    await expect(page.getByTestId('sales-order-site-badge')).toHaveText('Standort Wien')
    await expectNoPageScroll(page)
    await testInfo.attach(`sales-order-other-site-badge-de-${viewport.width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await openPartSearch(page)
    const option = page.getByRole('option', { name: /AF-1006-BOS/ })
    await expect(option).toContainText('12 verfügbar')
    await expect(option).toContainText('WH-VIE-01-BIN-01')
    await expect.poll(heightOf(option)).toBeGreaterThanOrEqual(44)
    expect(inventoryReads).toEqual([])
    await testInfo.attach(`sales-order-other-site-part-search-de-${viewport.width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
}

test('WHEN the order is at the active site THEN no site is shown', async ({ page }, testInfo) => {
  const { errors } = await openOrder(page, { siteId: ACTIVE_SITE.id })

  await openPartSearch(page)
  await expect(page.getByRole('option', { name: /AF-1006-BOS/ })).toBeVisible()
  await expect(page.getByTestId('sales-order-site-badge')).toHaveCount(0)
  await testInfo.attach('sales-order-active-site-no-badge-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  expect(errors).toEqual([])
})

test('WHEN the parts of the order site do not load THEN the search says so', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await openOrder(page, { partsStatus: 500 })

  await openPartSearch(page)
  await expect(page.getByRole('status').filter({ hasText: deSales.orders.create.partSearchFailed })).toBeVisible()
  await testInfo.attach('sales-order-part-search-error-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})
