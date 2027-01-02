import { expect, test, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import { settledBoxes } from './utils/settled-boxes'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockCustomer, createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'

const ORDER_ID = 'order-aut2036'

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'phone', width: 390, height: 844 },
]

function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => errors.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`http ${response.status()}: ${response.url()}`)
  })
  return errors
}

const TEST_BENCH = { id: 'src-1', device_model: 'Prüfstand', device_serial: 'SN-1' }
const STORED_SET = { id: 'set-1', label: 'Winter 205/55 R16', status: 'IN_STORAGE', customerId: 'cus-1', locationCode: 'A1', binLabel: null, plannedSwapOn: null }

const PHONE = '+43 1 5550100'
/** A usual day: the car is here, the customer waits for a time, and three tasks are open. */
const BUSY_ORDER = {
  status: 'IN_PROGRESS',
  pickup_promised_at: '2026-06-12T14:30:00.000Z',
  customer: createMockCustomer({ phone: PHONE }),
  tasks: ['Bremsen vorne erneuern', 'Service mit Ölwechsel', 'Klimaanlage prüfen'].map((title, index) => ({
    id: `TASK-${index + 1}`, title, status: 'IN_PROGRESS', done: false, lineItems: [], mechanicNotes: '',
  })),
}

async function openOrder(page: Page, { tyreSets = [], deviceSources = [], order = {} }: { tyreSets?: unknown[]; deviceSources?: unknown[]; order?: object } = {}) {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const emptyPaths = [
    '/api/saved-views',
    '/api/finance/settings',
    '/api/settings/catalog-providers',
    `/api/workshop-orders/${ORDER_ID}/measurements`,
    `/api/workshop-orders/${ORDER_ID}/tyre-measurements`,
    `/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`,
    '/api/vehicles/veh-123/inspection-records',
    '/api/vehicles/veh-123/notices',
  ]
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill(json({ mechanics: [], bays: [], resources: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/inspection-device-sources'), (route) =>
    route.fulfill(json({ data: deviceSources })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  // No check-in record yet: the footer decides its single primary action from it.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '' }))
  for (const path of emptyPaths) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json({ data: [] })))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123'), (route) =>
    route.fulfill(json(createMockWorkshopOrder().vehicle)),
  )
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(json({ ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0003' }), status: 'COMPLETED', loanerBooking: null, ...order })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/mechanic-findings`), (route) => route.fulfill(json([])))
  for (const sub of ['estimates', 'communications', 'warranty-claims']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/${sub}`), (route) => route.fulfill(json({ data: [] })))
  }
  await page.route(/\/api\/tyre-sets\/by-vehicle\//, (route) => route.fulfill(json({ data: tyreSets })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => route.fulfill(json(createMockListResponse([]))))
  await page.goto(`/workshop/orders/${ORDER_ID}`)
}

async function documentTop(locator: Locator) {
  await expect(locator).toBeVisible()
  return locator.evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
}

/** Status, pickup time, phone and three tasks are on screen without scrolling, above the totals bar. */
async function expectOverviewOnScreen(page: Page) {
  const { totals, ...facts } = await settledBoxes(page, {
    totals: page.getByTestId('document-totals'),
    status: page.getByRole('button', { name: /^Status: / }),
    ready: page.getByText(deWorkshop.orderPage.facts.ready, { exact: true }),
    call: page.getByTestId('order-call-customer-link'),
    thirdTask: page.locator('[data-workshop-task-row]').nth(2),
  })
  for (const [name, box] of Object.entries(facts)) {
    expect(box.y, name).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height, name).toBeLessThanOrEqual(totals.y)
  }
}

test.describe('Workshop order: tasks before empty optional sections (AUT-2036)', () => {
  for (const viewport of VIEWPORTS) {
    test(`repair tasks come first at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
      const errors = collectBrowserErrors(page)
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await openOrder(page, viewport.name === 'desktop' ? { order: BUSY_ORDER } : {})

      const tasksTop = await documentTop(page.getByRole('region', { name: deWorkshop.taskList.repairTasks }))
      expect(tasksTop).toBeLessThan(viewport.height)
      const vehicleRows = page.getByTestId('order-vehicle-rows')
      if (viewport.name !== 'desktop') {
        // Single column: the tasks come before the cards beside them.
        expect(tasksTop).toBeLessThan(await documentTop(page.getByTestId('order-more-details')))
      }

      // The vehicle card stands below the tasks and has only lines that say something.
      expect(await documentTop(vehicleRows)).toBeGreaterThan(tasksTop)
      await expect(vehicleRows.getByRole('heading', { name: deWorkshop.orderMeasurements.tyres })).toBeVisible()
      await expect(vehicleRows.getByTestId('order-brakes-row')).toHaveCount(0)
      await expect(vehicleRows.getByTestId('order-tyre-storage-row')).toHaveCount(0)
      expect(errors).toEqual([])
      await vehicleRows.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`order-vehicle-rows-de-${viewport.width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

      await page.evaluate(() => window.scrollTo(0, 0))
      if (viewport.name === 'desktop') await expectOverviewOnScreen(page)
      await testInfo.attach(`order-tasks-first-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('an open order without a stored set offers Räder einlagern on one line (AUT-4183)', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await openOrder(page, { order: { status: 'INTAKE', customer_id: 'cus-1' } })

    const row = page.getByTestId('order-tyre-storage-row')
    const store = row.getByRole('button', { name: deInventory.tyreStorage.summary.storeWheels })
    await expect(store).toBeVisible()
    await expect.poll(async () => (await store.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    // Title and button only: the row is no higher than the button and its padding.
    await expect.poll(async () => (await row.boundingBox())?.height ?? 0).toBeLessThan(64)
    expect(errors).toEqual([])
    await row.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await testInfo.attach('aut-4183-order-store-wheels-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })

  test('stored tyre sets and a test bench get their own line in the vehicle card', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await openOrder(page, { tyreSets: [STORED_SET], deviceSources: [TEST_BENCH] })

    const vehicleRows = page.getByTestId('order-vehicle-rows')
    await expect(vehicleRows.getByText(STORED_SET.label)).toBeVisible()
    const importAction = vehicleRows.getByRole('button', { name: deWorkshop.measurementsSection.import })
    await expect(importAction).toBeVisible()
    await expect.poll(async () => (await importAction.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(errors).toEqual([])
    await vehicleRows.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await testInfo.attach('order-vehicle-rows-with-tyre-sets-de-390', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })
})
