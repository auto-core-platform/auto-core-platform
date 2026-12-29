import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockCustomer, createMockVehicle, createMockVehicleListItem, createMockWorkshopOrder } from './utils/mock-factories'
import { openVehicleServiceOrder } from './helpers/vehicle-detail-actions'
import { mockEmptyPayerProposal } from './utils/start-service-mocks'

/** AUT-1960: last known odometer in the Service-starten dialog, plausibility warning with confirmation, "87.450" accepted. */
const vehicle = {
  ...createMockVehicleListItem({ id: 'veh-odometer', year: 2021, make: 'VW', model: 'Golf', plate: 'W-12345AB' }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith' }),
}
const createdOrder = createMockWorkshopOrder({
  id: 'order-odo',
  order_number: 'WO-2026-0010',
  vehicle: createMockVehicle({ id: vehicle.id }),
  customer: vehicle.customer,
})
const last = { odometer: 82310, recordedAt: '2026-03-14T09:00:00.000Z', orderNumber: 'WO-2026-0003', source: 'ORDER' }
const none = { odometer: null, recordedAt: null, orderNumber: null, source: null }
const oi = deWorkshop.orderIntake

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openDialog(page: Page, lastOdometer: unknown, viewport: { width: number; height: number }) {
  const posted: Array<Record<string, unknown>> = []
  await mockJson(page, `/api/customers/${vehicle.customer.id}`, { id: vehicle.customer.id, phone: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
  await mockScopeContextHandshake(page)
  await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, [])
  await mockJson(page, `/api/tyre-sets/by-vehicle/${vehicle.id}`, [])
  await mockJson(page, `/api/tyre-sets/by-customer/${vehicle.customer.id}`, [])
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await mockJson(page, '/api/workshop/search', { data: { vehicles: [], customers: [] } })
  await mockJson(page, '/api/workshop/orders', { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } })
  await mockJson(page, '/api/workshop/orders/last-odometer', lastOdometer)
  await mockJson(page, '/api/workshop/orders/vehicle-open', { orders: [] })
  await mockEmptyPayerProposal(page)
  await mockJson(page, `/api/workshop/orders/${createdOrder.id}`, createdOrder)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted.push(route.request().postDataJSON() as Record<string, unknown>)
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(createdOrder) })
  })
  await page.setViewportSize(viewport)
  await page.goto(`/vehicles/${vehicle.id}`)
  await openVehicleServiceOrder(page)
  const dialog = page.getByRole('dialog', { name: oi.title })
  await expect(dialog).toBeVisible()
  return { dialog, posted }
}

async function shot(page: Page, testInfo: import('@playwright/test').TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Service starten: Kilometerstand (AUT-1960)', () => {
  test('shows the last known reading and accepts "87.450" with a numeric keypad', async ({ page }, testInfo) => {
    const problems: string[] = []
    page.on('console', (message) => message.type() === 'error' && problems.push(message.text()))
    page.on('pageerror', (error) => problems.push(error.message))
    const { dialog, posted } = await openDialog(page, last, { width: 375, height: 812 })
    await expect(dialog.getByTestId('odometer-last-known')).toHaveText('Zuletzt: 82.310 km am 14.03.2026 (WO-2026-0003)')
    const odometer = dialog.getByLabel(oi.odometerPlaceholder)
    await expect(odometer).toHaveAttribute('inputmode', 'numeric')
    await odometer.fill('87.450')
    await dialog.getByLabel(oi.fuelPlaceholder).fill('50')
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await shot(page, testInfo, 'aut1960-odometer-last-known-thousands-de-375')
    await dialog.getByRole('button', { name: oi.createOrder }).click()
    await expect.poll(() => posted.length).toBe(1)
    expect(posted[0]).toMatchObject({ vehicleId: vehicle.id, odometer: 87450 })
    expect(problems).toEqual([])
  })

  test('a lower reading warns and needs a second confirming click', async ({ page }, testInfo) => {
    const { dialog, posted } = await openDialog(page, last, { width: 768, height: 1024 })
    await dialog.getByLabel(oi.odometerPlaceholder).fill('8745')
    await dialog.getByLabel(oi.fuelPlaceholder).fill('50')
    await expect(dialog.getByText(oi.odometerLower)).toBeVisible()
    await dialog.getByRole('button', { name: oi.confirmSubmit }).click()
    await expect(dialog.getByRole('alert')).toContainText(oi.odometerConfirmed)
    expect(posted).toHaveLength(0)
    await shot(page, testInfo, 'aut1960-odometer-lower-warning-confirmed-de-768')
    await dialog.getByRole('button', { name: oi.createOrder }).click()
    await expect.poll(() => posted.length).toBe(1)
    expect(posted[0]).toMatchObject({ odometer: 8745 })
  })

  test('without any known reading no last-known line is shown', async ({ page }, testInfo) => {
    const { dialog } = await openDialog(page, none, { width: 375, height: 812 })
    await dialog.getByLabel(oi.odometerPlaceholder).fill('12000')
    await expect(dialog.getByTestId('odometer-last-known')).toHaveCount(0)
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await shot(page, testInfo, 'aut1960-odometer-no-history-de-375')
  })
})
