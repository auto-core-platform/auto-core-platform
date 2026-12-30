import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import { openVehicleServiceOrder } from './helpers/vehicle-detail-actions'
import { mockEmptyPayerProposal } from './utils/start-service-mocks'

/** Console errors, page errors and failed requests of the flow (the mocked 4xx/5xx create response is expected). */
function watchForErrors(page: Page, expectedCreateStatus: number) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    // The browser logs the intentionally mocked failing POST as a console error.
    if (message.text().includes(`status of ${expectedCreateStatus}`)) return
    problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    const isMockedCreate = response.url().includes('/api/workshop/orders') && response.request().method() === 'POST'
    if (response.status() >= 400 && !isMockedCreate) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

/** AUT-1792: Service starten on a vehicle with an open order shows the order number and a link, not a generic toast. */
const vehicle = {
  ...createMockVehicleListItem({ id: 'veh-active-order', year: 2020, make: 'Skoda', model: 'Fabia', plate: 'W-3301UA' }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith' }),
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openStartService(page: Page, createStatus: number, createBody: unknown) {
  await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
  await mockJson(page, `/api/customers/${vehicle.customer.id}`, vehicle.customer)
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
  await mockScopeContextHandshake(page)
  await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, [])
  await mockJson(page, `/api/tyre-sets/by-vehicle/${vehicle.id}`, [])
  await mockJson(page, `/api/tyre-sets/by-customer/${vehicle.customer.id}`, [])
  await mockEmptyPayerProposal(page)
  await mockJson(page, '/api/workshop/orders/last-odometer', { odometer: null, recordedAt: null, orderNumber: null, source: null })
  await mockJson(page, '/api/workshop/orders/vehicle-open', { orders: [] })
  await mockJson(page, '/api/workshop/search', { data: { vehicles: [], customers: [] } })
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    if (route.request().method() !== 'POST') {
      return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } } })
    }
    return route.fulfill({ status: createStatus, contentType: 'application/json', body: JSON.stringify(createBody) })
  })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(`/vehicles/${vehicle.id}`)
  await openVehicleServiceOrder(page)
  const dialog = page.getByRole('dialog', { name: deWorkshop.orderIntake.title })
  await expect(dialog.getByText(/Skoda Fabia/).first()).toBeVisible()
  await dialog.getByLabel(deWorkshop.orderIntake.odometerPlaceholder).fill('12000')
  await dialog.getByLabel(deWorkshop.orderIntake.fuelPlaceholder).fill('50')
  await dialog.getByRole('button', { name: deWorkshop.orderIntake.createOrder }).click()
  return dialog
}

test.describe('Service starten with an open order (AUT-1792)', () => {
  test('409 VEHICLE_HAS_ACTIVE_ORDER shows the order number and links to the order', async ({ page }, testInfo) => {
    const problems = watchForErrors(page, 409)
    const dialog = await openStartService(page, 409, {
      statusCode: 409,
      message: 'Vehicle already has active order WO-2026-0009',
      code: 'VEHICLE_HAS_ACTIVE_ORDER',
      orderId: 'order-0009',
      orderNumber: 'WO-2026-0009',
    })
    await expect(dialog.getByText('WO-2026-0009').first()).toBeVisible()
    const open = dialog.getByRole('button', { name: deWorkshop.orderIntake.openOrderNumber.replace('{{orderNumber}}', 'WO-2026-0009') })
    await expect(open).toBeInViewport({ ratio: 1 })
    await expect(dialog.getByTestId('intake-conflict')).toBeInViewport()
    expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await testInfo.attach('aut1792-start-service-active-order-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
    await open.click()
    await expect(page).toHaveURL(/\/workshop\/orders\/order-0009$/)
  })

  test('other errors keep the dialog open and show an error toast', async ({ page }, testInfo) => {
    const problems = watchForErrors(page, 500)
    const dialog = await openStartService(page, 500, { statusCode: 500, message: 'Boom' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: /WO-/ })).toHaveCount(0)
    await expect(page.getByText(deErrors.codes.HTTP_500, { exact: true })).toBeVisible()
    await testInfo.attach('aut1792-start-service-other-error-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })
})
