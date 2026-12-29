import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockCustomerDetailResponse, createMockVehicle, createMockVehicleListItem, createMockWorkshopOrder } from './utils/mock-factories'
import { mockEmptyLastOdometer, mockJson, mockVehicleDetailRoutes } from './utils/start-service-mocks'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'
import { openVehicleServiceOrder } from './helpers/vehicle-detail-actions'
import { DE_CUSTOMERS } from './helpers/de-customers'
import { DE_VEHICLES } from './helpers/de-vehicles'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { expectNoPageScroll } from './utils/phone-layout'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

/** AUT-2836: an appointment booked on the phone needs no km, fuel or build year. */
const oi = deWorkshop.orderIntake
const ss = deWorkshop.startService
const VIEWPORTS = [
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]
const address = { address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' }
const customer = createMockCustomer({ id: 'cust-2836', first_name: 'Petra', last_name: 'Pendler', ...address })
const vehicle = {
  ...createMockVehicleListItem({ id: 'veh-2836', year: 0, make: 'Skoda', model: 'Fabia', plate: 'W-2836A' }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer,
}

/** The day after now as typed into the German date field; 09:00 of it is in the future at any hour of the run. */
function tomorrow(): string {
  const [year, month, day] = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10).split('-')
  return `${day}.${month}.${year}`
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function mockCreates(page: Page) {
  const posted = { orders: [] as Record<string, unknown>[], vehicles: [] as Record<string, unknown>[] }
  await mockEmptyLastOdometer(page)
  await mockJson(page, '/api/workshop/search', { data: { vehicles: [], customers: [] } })
  await mockJson(page, `/api/customers/${customer.id}`, createMockCustomerDetailResponse({ ...customer, vehicles: [], sales_orders: [], workshop_orders: [], invoices: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    if (route.request().method() !== 'POST') {
      return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } } })
    }
    posted.orders.push(route.request().postDataJSON() as Record<string, unknown>)
    return route.fulfill({ status: 201, json: createMockWorkshopOrder({ id: 'order-2836', order_number: 'WO-2026-2836', status: 'SCHEDULED' }) })
  })
  return posted
}

/** A customer without a vehicle: "Werkstattauftrag" creates the vehicle first, then opens the intake. */
async function openFromCustomer(page: Page) {
  await mockNoLegacyDocuments(page)
  const posted = await mockCreates(page)
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await mockJson(page, `/api/customers/${customer.id}/notes`, [])
  await mockJson(page, /\/api\/finance\/receivables\/summary.*/, { openCount: 0, openTotal: '0.00', overdueCount: 0, overdueTotal: '0.00' })
  await mockJson(page, `/api/finance/legacy-open-items/customers/${customer.id}/summary`, { count: 0, total: 0 })
  await mockJson(page, /\/api\/tyre-sets\/by-customer\/.*/, [])
  await mockJson(page, new RegExp(`/api/customers/${customer.id}/activity`), { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } })
  const created = createMockVehicle({ id: vehicle.id, make: 'Skoda', model: 'Fabia', year: 0, plate: 'W-2836A' })
  await mockJson(page, `/api/vehicles/${vehicle.id}`, { ...created, customer })
  await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, { data: [], open_count: 0 })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted.vehicles.push(route.request().postDataJSON() as Record<string, unknown>)
    return route.fulfill({ status: 201, json: created })
  })
  await page.goto(`/customers/${customer.id}`)
  await page.getByRole('button', { name: DE_CUSTOMERS.detail.startService }).click()
  return posted
}

async function createVehicleWithoutYear(page: Page) {
  const dialog = page.getByRole('dialog', { name: DE_VEHICLES.dialog.addTitle })
  await dialog.getByLabel(DE_VEHICLES.dialog.make).fill('Skoda')
  await dialog.getByLabel(DE_VEHICLES.dialog.model).fill('Fabia')
  await expect(dialog.getByLabel(DE_VEHICLES.dialog.year)).toHaveValue('')
  await expect(dialog.getByLabel(DE_VEHICLES.dialog.year)).toHaveAttribute('aria-required', 'false')
  return dialog
}

async function fillAppointmentTomorrow(page: Page) {
  const dialog = page.getByRole('dialog', { name: oi.title })
  const date = dialog.getByLabel(ss.appointment.label, { exact: true })
  await date.scrollIntoViewIfNeeded()
  await date.fill(tomorrow())
  await dialog.getByLabel(ss.appointment.timeLabel).fill('09:00')
  return dialog
}

test.describe('AUT-2836: telefonischer Termin', () => {
  for (const viewport of VIEWPORTS) {
    test(`WHEN the appointment from the customer page is tomorrow THEN a planned order is created without km, fuel or year (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize(viewport)
      const posted = await openFromCustomer(page)
      const vehicleDialog = await createVehicleWithoutYear(page)
      await attach(page, testInfo, `aut2836-vehicle-without-year-de-${viewport.name}`)
      await vehicleDialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()

      const dialog = await fillAppointmentTomorrow(page)
      await expect(dialog.getByTestId('vehicle-incomplete-notice')).toContainText(deCommon.vehicleIncomplete.title)
      await expect(dialog.getByLabel(oi.odometerPlaceholder)).toHaveAttribute('aria-required', 'false')
      await expect(dialog.getByLabel(oi.fuelPlaceholder)).toHaveAttribute('aria-required', 'false')
      await expect(dialog.getByRole('button', { name: oi.createOrder })).toBeEnabled()
      await dialog.getByLabel(oi.odometerPlaceholder).scrollIntoViewIfNeeded()
      // Retried: the dialog and the "vehicle created" toast may still be sliding in.
      await expect(async () => expectNoPageScroll(page)).toPass()
      await attach(page, testInfo, `aut2836-appointment-without-km-fuel-de-${viewport.name}`)

      await dialog.getByRole('button', { name: oi.createOrder }).click()
      await expect.poll(() => posted.orders.length).toBe(1)
      expect(posted.orders[0]).toMatchObject({ status: 'SCHEDULED', vehicleId: vehicle.id })
      expect(posted.orders[0]).toHaveProperty('scheduledStartAt')
      expect(posted.orders[0]).not.toHaveProperty('odometer')
      expect(posted.orders[0]).not.toHaveProperty('fuelLevel')
      expect(posted.vehicles[0]).not.toHaveProperty('year')
      expect(errors).toEqual([])
    })
  }

  test('WHEN there is no appointment THEN km and fuel stay required', async ({ page }, testInfo) => {
    await page.setViewportSize(VIEWPORTS[1])
    const posted = await openFromCustomer(page)
    const vehicleDialog = await createVehicleWithoutYear(page)
    await vehicleDialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()

    const dialog = page.getByRole('dialog', { name: oi.title })
    await expect(dialog.getByLabel(oi.odometerPlaceholder)).toHaveAttribute('aria-required', 'true')
    await expect(dialog.getByLabel(oi.fuelPlaceholder)).toHaveAttribute('aria-required', 'true')
    await expect(dialog.getByRole('button', { name: oi.createOrder })).toBeDisabled()
    await expect(dialog.getByText(oi.blocked.customerFields.replace('{{fields}}', `${oi.odometerPlaceholder}, ${oi.fuelPlaceholder}`))).toBeVisible()
    await attach(page, testInfo, 'aut2836-no-appointment-km-required-de-375')
    expect(posted.orders).toEqual([])
  })

  test('WHEN the same dialog is opened from the vehicle page with an appointment tomorrow THEN km and fuel may stay empty', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize(VIEWPORTS[1])
    await mockVehicleDetailRoutes(page, vehicle)
    const posted = await mockCreates(page)
    await mockJson(page, '/api/workshop/orders/order-2836', createMockWorkshopOrder({ id: 'order-2836', status: 'SCHEDULED' }))
    await page.goto(`/vehicles/${vehicle.id}`)
    await expect(page.getByTestId('vehicle-incomplete-notice')).toBeVisible()
    await attach(page, testInfo, 'aut2836-vehicle-page-incomplete-de-375')
    await openVehicleServiceOrder(page)

    const dialog = await fillAppointmentTomorrow(page)
    await expect(dialog.getByRole('button', { name: oi.createOrder })).toBeEnabled()
    await attach(page, testInfo, 'aut2836-vehicle-page-appointment-de-375')
    await dialog.getByRole('button', { name: oi.createOrder }).click()
    await expect.poll(() => posted.orders.length).toBe(1)
    expect(posted.orders[0]).toMatchObject({ status: 'SCHEDULED' })
    expect(posted.orders[0]).not.toHaveProperty('odometer')
    expect(errors.filter((error) => !error.includes('order-2836'))).toEqual([])
  })
})
