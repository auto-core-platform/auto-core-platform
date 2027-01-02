import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshopLocale from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import { openMoreDetails } from './utils/workshop-order-page'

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
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/party-change`), (route) =>
    route.fulfill({ json: { available: false, block: null, vehicleBlocked: false } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(/\/api\/tyre-sets\/by-vehicle\//, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  for (const sub of ['mechanic-findings', 'communications', 'warranty-claims']) {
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
  test('an order without km and fuel shows "Nicht gesetzt" instead of 0', async ({ page }, testInfo) => {
    const browserErrors = collectBrowserErrors(page)
    await openOrder(page, { odometer: null, fuel_level: null })

    const mileage = page.getByTestId('order-intake-value-odometer')
    const fuel = page.getByTestId('order-intake-value-fuelLevel')
    await expect(mileage).toContainText(deWorkshopLocale.orderHeader.notSet)
    await expect(fuel).toContainText(deWorkshopLocale.orderHeader.notSet)
    await expect(mileage).not.toContainText('0 km')
    await expect(fuel).not.toContainText('0%')
    await openMoreDetails(page)
    await fuel.scrollIntoViewIfNeeded()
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

  test('AUT-4030: changing the car of an order with a task keeps the task', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const browserErrors = collectBrowserErrors(page)
    await openOrder(page, { odometer: 5000, fuel_level: 50 })
    const base = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-1815' })
    const second = { ...base.vehicle, id: 'vehicle-second', plate: 'W-ZWEIT 2', make: 'Skoda', model: 'Fabia', customer_id: base.customer_id }
    let order = {
      ...base,
      tasks: [{ id: 'task-1', title: 'Bremsen prüfen', status: 'NOT_STARTED', line_items: [] }],
    }
    const patches: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      if (route.request().method() === 'PATCH') {
        patches.push(route.request().postDataJSON())
        order = { ...order, vehicle: second, vehicle_id: second.id }
      }
      await route.fulfill({ json: order })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/party-change`), (route) =>
      route.fulfill({ json: { available: true, block: null, vehicleBlocked: false } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => route.fulfill({ json: createMockListResponse([second]) }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${second.id}`), (route) => route.fulfill({ json: second }))
    await page.reload()

    const change = deWorkshopLocale.orderPartyChange
    await expect(page.getByText('Bremsen prüfen')).toBeVisible()
    await page.getByRole('button', { name: change.changeVehicle }).click()
    const dialog = page.getByRole('dialog', { name: change.changeVehicle })
    await dialog.getByRole('combobox').click()
    await page.getByRole('option', { name: /W-ZWEIT 2/ }).click()
    await expect(dialog.getByTestId('party-change-vehicle')).toContainText('W-ZWEIT 2')
    await testInfo.attach('order-change-vehicle-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: change.save, exact: true }).click()

    await expect.poll(() => patches).toEqual([{ vehicleId: second.id }])
    await expect(dialog).toBeHidden()
    await expect(page.getByTestId('order-header-plate')).toHaveText('W-ZWEIT 2')
    await expect(page.getByText('Bremsen prüfen')).toBeVisible()
    expect(browserErrors).toEqual([])
    // Both the new plate and the kept task, above the fixed footer.
    await page.getByTestId('order-fact-vehicle').evaluate((fact) => {
      fact.scrollIntoView({ block: 'start' })
    })
    await expect(page.getByTestId('order-header-plate')).toBeInViewport()
    await expect(page.getByText('Bremsen prüfen')).toBeInViewport()
    await testInfo.attach('order-vehicle-changed-task-kept-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
