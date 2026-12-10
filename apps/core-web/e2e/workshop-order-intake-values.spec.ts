import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_COMMON } from './helpers/de-common'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'

const ORDER_ID = 'order-aut1815'

/** Console errors, page errors and failed workshop API responses of the order detail flow. */
function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    const url = response.url()
    if (response.status() >= 400 && url.includes('/api/workshop/orders')) {
      errors.push(`http ${response.status()}: ${url}`)
    }
  })
  return errors
}

async function openOrder(page: Page, intake: { odometer: number | null; fuel_level: number | null }) {
  const order = { ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-1815' }), ...intake }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) => route.fulfill({ json: null }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(/\/api\/tyre-sets\/by-vehicle\//, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  for (const sub of ['mechanic-findings', 'communications']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/${sub}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
  )
  await page.goto(`/workshop/orders/${ORDER_ID}`)
}

test.describe('Workshop order km and fuel (AUT-1815)', () => {
  test('an order without km and fuel shows "—" instead of 0', async ({ page }, testInfo) => {
    const browserErrors = collectBrowserErrors(page)
    await openOrder(page, { odometer: null, fuel_level: null })

    const mileage = page.getByText(DE_WORKSHOP.orderHeader.mileage, { exact: true }).locator('xpath=..')
    const fuel = page.getByText(DE_WORKSHOP.orderHeader.fuel, { exact: true }).locator('xpath=..')
    await expect(mileage).toContainText(DE_COMMON.placeholders.missing)
    await expect(fuel).toContainText(DE_COMMON.placeholders.missing)
    await expect(mileage).not.toContainText('0 km')
    await expect(fuel).not.toContainText('0%')
    await mileage.scrollIntoViewIfNeeded()
    await expect(fuel).toBeInViewport()
    expect(browserErrors).toEqual([])
    await testInfo.attach('workshop-order-header-no-km-fuel-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('after the Annahme recorded km and fuel the order shows them', async ({ page }, testInfo) => {
    const browserErrors = collectBrowserErrors(page)
    await openOrder(page, { odometer: 87000, fuel_level: 25 })

    const mileage = page.getByText(DE_WORKSHOP.orderHeader.mileage, { exact: true }).locator('xpath=..')
    const fuel = page.getByText(DE_WORKSHOP.orderHeader.fuel, { exact: true }).locator('xpath=..')
    await expect(mileage).toContainText('87.000')
    await expect(fuel).toContainText('25%')
    await mileage.scrollIntoViewIfNeeded()
    await expect(fuel).toBeInViewport()
    expect(browserErrors).toEqual([])
    await testInfo.attach('workshop-order-header-km-fuel-recorded-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
