import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockWorkshopOrderDetail } from './utils/workshop-order-page-mocks'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { createMockCustomer, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { expectNoPageScroll } from './utils/phone-layout'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-2626: a planned order (SCHEDULED) offers "Fahrzeug annehmen" as its main button; the dialog takes over the SAME
 * order (scheduledOrderId, no second order) and opens the vehicle check-in.
 */
const ORDER_ID = 'order-accept-2626'
const ORDER_NUMBER = 'WO-2026-0088'
const oi = deWorkshop.orderIntake
const ACCEPT = deWorkshop.orders.list.actions.accept
const VIEWPORTS = [
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]

const customer = createMockCustomer({ id: 'cust-2626' })
const vehicle = { ...createMockVehicle({ plate: 'W-2626A' }), customer }
const scheduled = createMockWorkshopOrder({
  id: ORDER_ID,
  order_number: ORDER_NUMBER,
  status: 'SCHEDULED',
  vehicle_id: vehicle.id,
  customer_id: customer.id,
  scheduled_start_at: new Date(Date.now() + 2 * 24 * 3_600_000).toISOString(),
} as never)

const checkIn = {
  id: 'check-in-2626',
  workshop_order_id: ORDER_ID,
  status: 'DRAFT',
  revision: 1,
  condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
  damage_markers_json: [],
  items_left: '',
  key_count: 0,
  warning_lights: [],
  odometer: 45000,
  fuel_level: 50,
  inspection_id: null,
  content_sha256: null,
  completed_at: null,
  pdf_sha256: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
}

/** Opens the order page; `posted` collects the bodies sent to the create endpoint (the only way to a second order). */
async function openOrder(page: Page, status: string, viewport = VIEWPORTS[0], role?: string) {
  const posted: Record<string, unknown>[] = []
  if (role) await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  await mockWorkshopOrderDetail(page, { id: ORDER_ID, orderNumber: ORDER_NUMBER, status, tasks: [] })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}`), (route) => route.fulfill({ json: vehicle }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/notices`), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) => route.fulfill({ json: customer }))
  await mockEmptyLastOdometer(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: { data: [scheduled], meta: { total: 1, page: 1, limit: 50, pageCount: 1 } } })
    }
    posted.push(route.request().postDataJSON() as Record<string, unknown>)
    return route.fulfill({ status: 201, json: createMockWorkshopOrder({ id: ORDER_ID, order_number: ORDER_NUMBER, status: 'INTAKE' }) })
  })
  // Side reads of the loaded check-in page.
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => route.fulfill({ json: { data: { vehicles: [], customers: [] } } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/media`), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-check-ins/${checkIn.id}/tyre-measurements`), (route) => route.fulfill({ json: { data: [] } }))
  // As the server does (AUT-4465): the order stays planned until it is accepted, and there is no check-in until the
  // page creates one. A stored SCHEDULED copy of the order would then end on the status message.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => {
    const current = posted.length > 0 ? 'INTAKE' : status
    return route.fulfill({ json: createMockWorkshopOrder({ id: ORDER_ID, order_number: ORDER_NUMBER, status: current, tasks: [] }) })
  })
  let created = false
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: created ? checkIn : null })
    created = true
    return route.fulfill({ status: 201, json: checkIn })
  })
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await expect(page.getByRole('heading', { name: ORDER_NUMBER })).toBeVisible()
  return posted
}

async function attach2836(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('AUT-2626: Fahrzeug annehmen auf geplantem Auftrag', () => {
  // A tablet has the width of a desktop and needs the same 44 px as a phone.
  test.use({ hasTouch: true })

  for (const viewport of VIEWPORTS) {
    test(`WHEN an advisor opens a SCHEDULED order THEN "Fahrzeug annehmen" is the main button (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openOrder(page, 'SCHEDULED', viewport)
      const button = page.getByTestId('workshop-order-accept')
      await expect(button).toHaveText(ACCEPT)
      expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      expect(errors).toEqual([])
      await testInfo.attach(`aut2626-accept-button-scheduled-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN "Fahrzeug annehmen" is clicked THEN the same order is taken over and the check-in opens', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const posted = await openOrder(page, 'SCHEDULED', VIEWPORTS[1])
    await page.getByTestId('workshop-order-accept').click()
    const dialog = page.getByRole('dialog', { name: oi.titleTakeScheduled })
    await expect(dialog).toBeVisible()
    // Jargon replaced: "Später am Tablet" and "Freigabegrenze ohne Rückruf (€)" (scenarios 5 and 6).
    await expect(dialog.getByRole('button', { name: oi.checkInLater })).toBeVisible()
    await expect(dialog.getByLabel(deWorkshop.startService.approvalLimit)).toBeVisible()
    await expect(dialog.getByRole('radio', { name: oi.scheduled.take })).toBeChecked()
    await dialog.getByLabel('Kilometerstand (km)', { exact: true }).fill('45000')
    await dialog.getByLabel('Tankfüllung (%)', { exact: true }).fill('50')
    await expect(dialog.getByRole('button', { name: oi.createOrder, exact: true })).toHaveCount(0)
    await dialog.getByLabel(deWorkshop.startService.approvalLimit).scrollIntoViewIfNeeded()
    await testInfo.attach('aut2626-accept-dialog-title-and-texts-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: oi.takeOrder, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}/check-in$`))
    // The loaded check-in (not its skeleton) is the THEN state of the screenshot.
    await expect(page.getByTestId('check-in-step-vehicle')).toBeVisible()
    // AUT-4465: no reload, and no message about the status the order had before.
    await expect(page.getByText(deWorkshop.checkIn.errors.CHECK_IN_ORDER_STATUS)).toHaveCount(0)
    expect(posted).toHaveLength(1)
    expect(posted[0]).toMatchObject({ scheduledOrderId: ORDER_ID, vehicleId: vehicle.id })
    expect(posted[0]).not.toHaveProperty('createSeparate')
    expect(errors).toEqual([])
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: oi.toastOrderTaken.replace('{{orderNumber}}', ORDER_NUMBER) })
    await expect(toast).toHaveCSS('opacity', '1')
    await testInfo.attach('aut2626-accept-opens-check-in-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a planned order without km and fuel is accepted THEN both are required first (AUT-2836)', async ({ page }, testInfo) => {
    const posted = await openOrder(page, 'SCHEDULED', VIEWPORTS[1])
    await page.getByTestId('workshop-order-accept').click()
    const dialog = page.getByRole('dialog', { name: oi.titleTakeScheduled })
    const submit = dialog.getByRole('button', { name: oi.takeOrder, exact: true })
    await expect(submit).toBeDisabled()
    await expect(dialog.getByText(oi.blocked.customerFields.replace('{{fields}}', `${oi.odometerPlaceholder}, ${oi.fuelPlaceholder}`))).toBeVisible()
    await attach2836(page, testInfo, 'aut2836-accept-requires-km-de-375')
    await dialog.getByLabel('Kilometerstand (km)', { exact: true }).fill('45000')
    await expect(submit).toBeDisabled()
    await expect(dialog.getByText(oi.reason.fuel)).toBeVisible()
    await attach2836(page, testInfo, 'aut2836-accept-requires-fuel-de-375')
    expect(posted).toEqual([])
  })

  test('WHEN Cmd+K opens the accept action (?action=workOrder.accept) THEN the same dialog shows', async ({ page }, testInfo) => {
    await openOrder(page, 'SCHEDULED')
    await page.goto(`/workshop/orders/${ORDER_ID}?action=workOrder.accept`)
    await expect(page.getByRole('dialog', { name: oi.titleTakeScheduled })).toBeVisible()
    await testInfo.attach('aut2626-accept-cmdk-dialog-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const status of ['INTAKE', 'IN_PROGRESS', 'COMPLETED']) {
    test(`WHEN the order is ${status} THEN there is no "Fahrzeug annehmen"`, async ({ page }, testInfo) => {
      await openOrder(page, status)
      await expect(page.getByRole('button', { name: ACCEPT })).toHaveCount(0)
      await expect(page.getByTestId('workshop-order-accept')).toHaveCount(0)
      await testInfo.attach(`aut2626-no-accept-${status.toLowerCase()}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN an accountant (no order creation) opens a SCHEDULED order THEN there is no "Fahrzeug annehmen"', async ({ page }, testInfo) => {
    await openOrder(page, 'SCHEDULED', VIEWPORTS[0], 'ACCOUNTING')
    await expect(page.getByTestId('workshop-order-accept')).toHaveCount(0)
    await testInfo.attach('aut2626-no-accept-accounting-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
