import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_COMMON } from './helpers/de-common'
import { DE_WORKSHOP } from './helpers/de-workshop'
import deWorkshopLocale from '../../../locales/de/workshop.json' with { type: 'json' }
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

  test('AUT-1938: a new order without a set priority shows no "Hohe Priorität" badge', async ({ page }, testInfo) => {
    const browserErrors = collectBrowserErrors(page)
    await openOrder(page, { odometer: null, fuel_level: null })

    const card = page.getByText(deWorkshopLocale.taskList.reportedIssue, { exact: true }).first()
    await expect(card).toBeVisible()
    await expect(page.getByText('Hohe Priorität')).toHaveCount(0)
    await card.scrollIntoViewIfNeeded()
    expect(browserErrors).toEqual([])
    await testInfo.attach('aut1938-reported-issue-no-priority-badge-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
  test('AUT-1938: an advisor sets a priority on an order and it is shown', async ({ page }, testInfo) => {
    const browserErrors = collectBrowserErrors(page)
    await openOrder(page, { odometer: null, fuel_level: null })
    const patches: unknown[] = []
    // Stateful mock: after the PATCH the server returns the saved priority on every GET (round trip).
    let savedPriority: string | null = null
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      const method = route.request().method()
      if (method !== 'PATCH' && method !== 'GET') return route.fallback()
      if (method === 'PATCH') {
        const body = route.request().postDataJSON() as { priority?: string }
        patches.push(body)
        savedPriority = body.priority ?? null
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-1815' }), priority: savedPriority }),
      })
    })

    const picker = page.getByRole('combobox', { name: deWorkshopLocale.taskList.priorityAria })
    await expect(picker).toContainText(deWorkshopLocale.taskList.priority.NORMAL)
    await picker.click()
    const refetch = page.waitForResponse(
      (response) => response.request().method() === 'GET' && response.url().endsWith(`/api/workshop/orders/${ORDER_ID}`) && savedPriority === 'HIGH',
    )
    await page.getByRole('option', { name: deWorkshopLocale.taskList.priority.HIGH }).click()

    await expect.poll(() => patches).toEqual([{ priority: 'HIGH', expectedPriority: null }])
    await refetch
    await expect(picker).toContainText(deWorkshopLocale.taskList.priority.HIGH)
    await picker.scrollIntoViewIfNeeded()
    expect(browserErrors).toEqual([])
    await testInfo.attach('aut1938-priority-set-high-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
