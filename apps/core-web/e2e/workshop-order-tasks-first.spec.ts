import { expect, test, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'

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

const STORED_SET = { id: 'set-1', label: 'Winter 205/55 R16', status: 'IN_STORAGE', customerId: 'cus-1', locationCode: 'A1', binLabel: null, plannedSwapOn: null }

async function openOrder(page: Page, tyreSets: unknown[] = []) {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const emptyPaths = [
    '/api/saved-views',
    '/api/finance/settings',
    '/api/settings/catalog-providers',
    '/api/workshop-orders/inspection-device-sources',
    `/api/workshop-orders/${ORDER_ID}/measurements`,
    `/api/workshop-orders/${ORDER_ID}/tyre-measurements`,
    `/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`,
    '/api/vehicles/veh-123/inspection-records',
    '/api/vehicles/veh-123/notices',
  ]
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill(json({ mechanics: [], bays: [], resources: [] })),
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
    route.fulfill(json({ ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0003' }), status: 'INVOICED', loanerBooking: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/mechanic-findings`), (route) => route.fulfill(json([])))
  for (const sub of ['estimates', 'communications']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/${sub}`), (route) => route.fulfill(json({ data: [] })))
  }
  await page.route(/\/api\/tyre-sets\/by-vehicle\//, (route) => route.fulfill(json({ data: tyreSets })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => route.fulfill(json(createMockListResponse([]))))
  await page.goto(`/workshop/orders/${ORDER_ID}`)
}

const customerCard = () => deWorkshop.orderHeader.customerInfo
const orderCard = () => deWorkshop.orderHeader.orderInfo

async function documentTop(locator: Locator) {
  await expect(locator).toBeVisible()
  return locator.evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
}

test.describe('Workshop order: tasks before empty optional sections (AUT-2036)', () => {
  for (const viewport of VIEWPORTS) {
    test(`repair tasks come first at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
      const errors = collectBrowserErrors(page)
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await openOrder(page)

      const tasks = page.getByText(deWorkshop.taskList.repairTasks, { exact: true }).first()
      const tasksTop = await documentTop(tasks)
      if (viewport.name === 'desktop') {
        expect(tasksTop).toBeLessThan(viewport.height)
      } else {
        // Single column: tasks come before the customer and order/vehicle cards (the estimate card sits above them in the main column).
        for (const title of [customerCard(), orderCard()]) {
          const top = await documentTop(page.getByText(title, { exact: true }).first())
          expect(tasksTop, title).toBeLessThan(top)
        }
      }

      // Empty measurement sections are one collapsed row; both actions stay reachable after one tap.
      const group = page.getByTestId('order-measurements-group')
      const toggle = group.getByRole('button', { name: new RegExp(deWorkshop.orderMeasurements.title) })
      await expect(toggle).toContainText(deWorkshop.orderMeasurements.emptyHint)
      expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      expect(await documentTop(toggle)).toBeGreaterThan(tasksTop)
      await expect(group.getByRole('button', { name: deWorkshop.measurementsSection.import })).toBeHidden()
      await group.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`order-measurements-collapsed-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await toggle.click()
      const tyreAction = group.getByRole('button', { name: deWorkshop.tyreReport.record })
      const importAction = group.getByRole('button', { name: deWorkshop.measurementsSection.import })
      await expect(tyreAction).toBeVisible()
      await expect(importAction).toBeVisible()
      expect(errors).toEqual([])
      await group.evaluate((el) => el.scrollIntoView({ block: 'start' }))
      await expect(importAction).toBeInViewport()
      await testInfo.attach(`order-measurements-expanded-de-${viewport.width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

      await page.evaluate(() => window.scrollTo(0, 0))
      await testInfo.attach(`order-tasks-first-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('stored tyre sets keep the measurement group open', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await openOrder(page, [STORED_SET])

    const group = page.getByTestId('order-measurements-group')
    await expect(group.getByText(STORED_SET.label)).toBeVisible()
    await expect(group.getByRole('button', { name: deWorkshop.measurementsSection.import })).toBeVisible()
    await expect(group.getByText(deWorkshop.orderMeasurements.emptyHint)).toHaveCount(0)
    expect(errors).toEqual([])
    await group.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await testInfo.attach('order-measurements-open-with-tyre-sets-de-390', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })
})
