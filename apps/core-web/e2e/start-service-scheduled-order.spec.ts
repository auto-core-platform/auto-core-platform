import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import { createMockVehicle, createMockCustomer, createMockVehicleListItem, createMockWorkshopOrder } from './utils/mock-factories'
import { mockJson, mockVehicleDetailRoutes } from './utils/start-service-mocks'
import { openVehicleServiceOrder } from './helpers/vehicle-detail-actions'

/** AUT-1955: Service starten never takes over an appointment of another day silently. */
const oi = deWorkshop.orderIntake
/** Console errors, page errors and failed requests of the flow (a deliberately mocked failing create is allowed). */
function watchForErrors(page: Page, allowedCreateStatus?: number) {
  const problems: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error' && !(allowedCreateStatus && m.text().includes(`status of ${allowedCreateStatus}`))) problems.push(`console: ${m.text()}`)
  })
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  page.on('requestfailed', (r) => problems.push(`requestfailed: ${r.url()}`))
  page.on('response', (r) => {
    const mockedCreate = r.request().method() === 'POST' && r.url().includes('/api/workshop/orders')
    if (r.status() >= 400 && !mockedCreate) problems.push(`${r.status()}: ${r.url()}`)
  })
  return problems
}

const DAY_MS = 24 * 60 * 60 * 1000

const vehicle = {
  ...createMockVehicleListItem({ id: 'veh-scheduled', year: 2021, make: 'VW', model: 'Golf', plate: 'W-123UA' }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith' }),
}

function scheduledOrder(offsetMs: number) {
  const start = new Date(Date.now() + offsetMs)
  return createMockWorkshopOrder({
    id: 'order-0001',
    vehicle_id: vehicle.id,
    order_number: 'WO-2026-0001',
    status: 'SCHEDULED',
    scheduled_start_at: start.toISOString(),
    scheduled_end_at: new Date(start.getTime() + 60 * 60 * 1000).toISOString(),
  } as never)
}

/** Opens the dialog with the given appointments; resolves with the bodies posted to the create endpoint. */
async function openDialog(page: Page, orders: unknown[], create: { status: number; body: unknown }) {
  const posted: Record<string, unknown>[] = []
  await mockVehicleDetailRoutes(page, vehicle)
  await mockJson(page, `/api/customers/${vehicle.customer.id}`, { id: vehicle.customer.id, phone: null })
  await mockJson(page, '/api/workshop/search', { data: { vehicles: [], customers: [] } })
  // Once the create succeeded the appointment is no longer scheduled, so the list stops returning it (like the API).
  let listed = orders
  await mockJson(page, '/api/workshop/orders', { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    if (route.request().method() !== 'POST') {
      return route.fulfill({ json: { data: listed, meta: { total: listed.length, page: 1, limit: 50, pageCount: 1 } } })
    }
    posted.push(route.request().postDataJSON())
    if (create.status < 400) listed = []
    return route.fulfill({ status: create.status, contentType: 'application/json', body: JSON.stringify(create.body) })
  })
  const detail = createMockWorkshopOrder({ id: 'order-0001', order_number: 'WO-2026-0001', status: 'INTAKE' })
  await mockJson(page, '/api/workshop/orders/order-0001', detail)
  await mockJson(page, '/api/workshop/orders/order-0001/**', [])
  for (const sub of ['check-in', 'communications', 'estimates', 'mechanic-findings', 'warranty-claims']) {
    await mockJson(page, `/api/workshop/orders/order-0001/${sub}`, sub === 'check-in' ? null : [])
  }
  await mockJson(page, '/api/workshop/resources', { mechanics: [], bays: [] })
  await mockJson(page, '/api/tyre-sets/by-vehicle/veh-123', [])
  await mockJson(page, '/api/workshop-orders/order-0001/tyre-measurements', { data: [] })
  await mockJson(page, '/api/workshop-orders/order-0001/tyre-measurements/media', { data: [] })
  const emptyPage = { data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 0 } }
  await mockJson(page, '/api/vehicles/veh-123', createMockVehicle({ id: 'veh-123' }))
  await mockJson(page, '/api/vehicles/veh-123/notices', { data: [], open_count: 0 })
  await mockJson(page, '/api/vehicles/veh-123/inspection-records', emptyPage)
  await mockJson(page, '/api/workshop-orders/order-0001/measurements', emptyPage)
  await mockJson(page, '/api/workshop-orders/inspection-device-sources', emptyPage)
  await mockJson(page, '/api/settings/catalog-providers', [])
  await mockJson(page, '/api/finance/settings', {})
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(`/vehicles/${vehicle.id}`)
  await openVehicleServiceOrder(page)
  // The title turns into "Fahrzeug annehmen" once the appointment is taken over (AUT-2626), so the dialog is found by role only.
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/VW Golf/).first()).toBeVisible()
  await dialog.getByLabel(oi.odometerPlaceholder).fill('45000')
  await dialog.getByLabel(oi.fuelPlaceholder).fill('50')
  return { dialog, posted }
}

/** Waits until the toast is fully faded in, so a screenshot shows it and not a half-transparent frame. */
async function settledToast(page: Page, text: string) {
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: text })
  await expect(toast).toBeVisible()
  await expect(toast).toHaveAttribute('data-mounted', 'true')
  await expect(toast).toHaveCSS('opacity', '1')
}

const created = { ...createMockWorkshopOrder({ id: 'order-0001', order_number: 'WO-2026-0001', status: 'INTAKE' }) }

test.describe('Service starten with an appointment (AUT-1955)', () => {
  test('an appointment of another day needs an explicit choice, then is taken over', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const { dialog, posted } = await openDialog(page, [scheduledOrder(2 * DAY_MS)], { status: 201, body: created })
    const choice = dialog.getByRole('group', { name: /WO-2026-0001/ })
    await expect(choice).toBeVisible()
    await expect(dialog.getByRole('radio', { name: oi.scheduled.take })).not.toBeChecked()
    await expect(dialog.getByRole('radio', { name: oi.scheduled.separate })).not.toBeChecked()

    await dialog.getByRole('button', { name: oi.createOrder }).click()
    await expect(dialog.getByText(oi.scheduled.required)).toBeVisible()
    expect(posted).toEqual([])
    await dialog.getByText(oi.scheduled.required).scrollIntoViewIfNeeded()
    await testInfo.attach('aut1955-scheduled-other-day-choice-required-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('radio', { name: oi.scheduled.take }).check()
    await dialog.getByRole('button', { name: oi.takeOrder }).click()
    const takenText = oi.toastOrderTaken.replace('{{orderNumber}}', 'WO-2026-0001')
    await expect(page.getByRole('heading', { level: 1, name: 'WO-2026-0001' })).toBeVisible({ timeout: 20_000 })
    await settledToast(page, takenText)
    expect(posted).toHaveLength(1)
    expect(posted[0]).toMatchObject({ scheduledOrderId: 'order-0001', odometer: 45000 })
    expect(posted[0]).not.toHaveProperty('createSeparate')
    await testInfo.attach('aut1955-scheduled-taken-toast-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('"Neuen Auftrag anlegen" keeps the appointment and sends createSeparate', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const { dialog, posted } = await openDialog(page, [scheduledOrder(2 * DAY_MS)], { status: 201, body: created })
    await dialog.getByRole('radio', { name: oi.scheduled.separate }).check()
    await expect(dialog.getByRole('radio', { name: oi.scheduled.separate })).toBeChecked()
    await testInfo.attach('aut1955-scheduled-separate-selected-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: oi.createOrder }).click()
    await expect(page.getByText(oi.toastOrderCreated, { exact: true })).toBeVisible()
    expect(posted[0]).toMatchObject({ createSeparate: true })
    expect(posted[0]).not.toHaveProperty('scheduledOrderId')
    expect(problems).toEqual([])
  })

  test('an appointment of today is pre-selected', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const { dialog, posted } = await openDialog(page, [scheduledOrder(0)], { status: 201, body: created })
    await expect(dialog.getByRole('radio', { name: oi.scheduled.take })).toBeChecked()
    await dialog.getByRole('group', { name: /WO-2026-0001/ }).scrollIntoViewIfNeeded()
    await testInfo.attach('aut1955-scheduled-today-preselected-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: oi.takeOrder }).click()
    await expect(page.getByText(oi.toastOrderTaken.replace('{{orderNumber}}', 'WO-2026-0001'))).toBeVisible()
    expect(posted[0]).toMatchObject({ scheduledOrderId: 'order-0001' })
    expect(problems).toEqual([])
  })

  test('without an appointment there is no choice and the order is created as before', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const { dialog, posted } = await openDialog(page, [], { status: 201, body: created })
    await expect(dialog.getByRole('radio', { name: oi.scheduled.take })).toHaveCount(0)
    await expect(dialog.getByRole('radio', { name: oi.scheduled.separate })).toHaveCount(0)
    await testInfo.attach('aut1955-no-appointment-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: oi.createOrder }).click()
    await expect(page.getByText(oi.toastOrderCreated, { exact: true })).toBeVisible()
    expect(posted[0]).not.toHaveProperty('scheduledOrderId')
    expect(posted[0]).not.toHaveProperty('createSeparate')
    expect(problems).toEqual([])
  })

  test('409 SCHEDULED_ORDER_DECISION_REQUIRED shows the localized error and keeps the dialog', async ({ page }, testInfo) => {
    const problems = watchForErrors(page, 409)
    const { dialog } = await openDialog(page, [scheduledOrder(0)], {
      status: 409,
      body: {
        statusCode: 409,
        message: 'Vehicle has scheduled order WO-2026-0001 on another day',
        code: 'SCHEDULED_ORDER_DECISION_REQUIRED',
        orderId: 'order-0001',
        orderNumber: 'WO-2026-0001',
        scheduledStartAt: new Date(Date.now() + 2 * DAY_MS).toISOString(),
      },
    })
    await dialog.getByRole('button', { name: oi.takeOrder }).click()
    const message = deErrors.codes.SCHEDULED_ORDER_DECISION_REQUIRED.replace('{{orderNumber}}', 'WO-2026-0001')
    await expect(dialog.getByTestId('intake-create-error')).toContainText(message)
    await expect(dialog).toBeVisible()
    await testInfo.attach('aut1955-scheduled-409-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
})
