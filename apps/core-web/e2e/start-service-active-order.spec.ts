import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'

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
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    return route.fulfill({ status: createStatus, contentType: 'application/json', body: JSON.stringify(createBody) })
  })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(`/vehicles/${vehicle.id}`)
  await page.getByRole('button', { name: deVehicles.detail.serviceOrder }).first().click()
  const dialog = page.getByRole('dialog', { name: deWorkshop.startService.title })
  await dialog.getByLabel(deWorkshop.startService.odometer).fill('12000')
  await dialog.getByRole('button', { name: deWorkshop.startService.submit }).click()
  return dialog
}

test.describe('Service starten with an open order (AUT-1792)', () => {
  test('409 VEHICLE_HAS_ACTIVE_ORDER shows the order number and links to the order', async ({ page }, testInfo) => {
    const dialog = await openStartService(page, 409, {
      statusCode: 409,
      message: 'Vehicle already has active order WO-2026-0009',
      code: 'VEHICLE_HAS_ACTIVE_ORDER',
      orderId: 'order-0009',
      orderNumber: 'WO-2026-0009',
    })
    await expect(dialog.getByText('WO-2026-0009').first()).toBeVisible()
    const open = dialog.getByRole('button', { name: deWorkshop.orderIntake.openOrderNumber.replace('{{orderNumber}}', 'WO-2026-0009') })
    expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await testInfo.attach('aut1792-start-service-active-order-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await open.click()
    await expect(page).toHaveURL(/\/workshop\/orders\/order-0009$/)
  })

  test('other errors keep the dialog open and show an error toast', async ({ page }, testInfo) => {
    const dialog = await openStartService(page, 500, { statusCode: 500, message: 'Boom' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: /WO-/ })).toHaveCount(0)
    await expect(page.getByText(/./, { hasText: /Boom|konnte nicht gestartet/ }).first()).toBeVisible()
    await testInfo.attach('aut1792-start-service-other-error-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
