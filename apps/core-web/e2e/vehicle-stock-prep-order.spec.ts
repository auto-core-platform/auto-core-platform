import { expect, test, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockVehicleNovaStatus } from './helpers/vehicle-nova-status-mock'
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock'
import { createMockListResponse, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }

/** AUT-1705: the stock detail links the running stock-prep order and the button opens it. */
const VEHICLE_ID = 'veh-prep-1'
const stockVehicle = {
  id: VEHICLE_ID, year: 2021, make: 'Fiat', model: '500', vin: null, plate: null, color: null,
  stock_status: 'IN_PREPARATION', inventory_role: 'DEALER', mileage: 1000, cost_basis: 8000,
  first_registration_date: '2021-01-02', reserved_for_customer_id: null, location_id: null,
  key_number: null, registration_certificate_no: null, ledger_entries: [], purchases: [], sales: [], workshop_orders: [],
}
const prepOrder = {
  id: 'wo-prep-1', order_number: 'WO-2026-0010', status: 'IN_PROGRESS', purpose: 'STOCK_PREP', vehicle_id: VEHICLE_ID,
  scheduledStartAt: '2026-12-10T09:30:00.000Z', createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-01T08:00:00.000Z',
  tasks: [{ id: 't1', title: 'Aufbereiten', done: false, status: 'IN_PROGRESS', lineItems: [{ id: 'l1', type: 'LABOR', qty: 2, unitPrice: 50 }, { id: 'l2', type: 'PART', qty: 1, unitPrice: 25.5 }] }],
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockApi(page: Page, orders: (route: Route) => Promise<void>, stockStatus = 'IN_PREPARATION') {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, []))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) => json(route, { data: [], open_count: 0 }))
  await mockVehicleNovaStatus(page, VEHICLE_ID)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => json(route, { ...stockVehicle, stock_status: stockStatus }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), orders)
}

const open = (page: Page) => new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/${VEHICLE_ID}`)

test.describe('Stock detail links the running stock prep (AUT-1705)', () => {
  for (const width of [375, 1280]) {
    test(`WHEN a stock prep is running THEN the detail shows link, status, appointment and cost at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = trackErrors(page)
      await mockApi(page, (route) => json(route, createMockListResponse([prepOrder])))
      await open(page)

      const panel = page.getByTestId('stock-prep-panel')
      await expect(panel.getByRole('link', { name: 'WO-2026-0010' })).toHaveAttribute('href', '/workshop/orders/wo-prep-1')
      await expect(panel).toContainText('125,50')
      await expect(panel).toContainText('10.12.2026')
      const openPrep = page.getByRole('button', { name: deVehicleStock.stockDetail.openPrep })
      await expect(openPrep).toBeEnabled()
      await expect(openPrep).not.toHaveAttribute('aria-describedby')
      await expect(page.getByRole('button', { name: deVehicleStock.stockDetail.stockPrep, exact: true })).toHaveCount(0)
      if (width === 375) await expectNoPageScroll(page)
      await testInfo.attach(`stock-detail-prep-order-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN the open-prep button is clicked THEN the workshop order opens', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockApi(page, (route) => json(route, createMockListResponse([prepOrder])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-prep-1'), (route) =>
      json(route, { ...createMockWorkshopOrder({ id: 'wo-prep-1', order_number: 'WO-2026-0010', status: 'IN_PROGRESS', vehicle: { ...createMockVehicle(), make: 'Fiat', model: '500', year: 2021 } }), purpose: 'STOCK_PREP' }),
    )
    for (const path of ['/estimates', '/communications']) {
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/wo-prep-1${path}`), (route) => json(route, { data: [] }))
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => json(route, { mechanics: [], bays: [] }))
    await open(page)

    await page.getByRole('button', { name: deVehicleStock.stockDetail.openPrep }).click()
    await expect(page).toHaveURL(/\/workshop\/orders\/wo-prep-1$/)
    await expect(page.getByText('WO-2026-0010').first()).toBeVisible()
    await testInfo.attach('stock-detail-prep-order-opened-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN no stock prep is running THEN the panel says so and the button starts one', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 })
    await mockApi(page, (route) => json(route, createMockListResponse([])), 'IN_STOCK')
    await open(page)

    await expect(page.getByTestId('stock-prep-panel')).toContainText(deVehicleStock.stockDetail.prep.none)
    await expect(page.getByRole('button', { name: deVehicleStock.stockDetail.stockPrep, exact: true })).toBeEnabled()
    await testInfo.attach('stock-detail-prep-order-empty-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN the orders cannot be loaded THEN the panel shows an error and the detail still renders', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 })
    await mockApi(page, (route) => json(route, { message: 'down' }, 500))
    await open(page)

    await expect(page.getByTestId('stock-prep-panel')).toContainText(deVehicleStock.stockDetail.prep.loadFailed)
    await expect(page.getByRole('heading', { name: /Fiat 500/ })).toBeVisible()
    await testInfo.attach('stock-detail-prep-order-error-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
  test('WHEN the vehicle is in preparation without a running order THEN the disabled button names its reason', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 })
    await mockApi(page, (route) => json(route, createMockListResponse([])))
    await open(page)

    const button = page.getByRole('button', { name: deVehicleStock.stockDetail.stockPrep, exact: true })
    await expect(button).toBeDisabled()
    const reason = page.getByText(deVehicleStock.stockDetail.unavailableReason)
    await expect(reason).toBeVisible()
    await expect(button).toHaveAttribute('aria-describedby', await reason.getAttribute('id') ?? '')
    await testInfo.attach('stock-detail-prep-button-disabled-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
