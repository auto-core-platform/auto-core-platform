import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

/** AUT-1754: the change-holder dialog names open orders that stay with the previous holder. */
const oldHolder = createMockCustomer({ id: 'cust-old', first_name: 'Elisabeth', last_name: 'Wagner' })
const newHolder = createMockCustomer({ id: 'cust-new', first_name: 'Anna', last_name: 'Alpin' })

const baseVehicle = {
  ...createMockVehicleListItem({ id: 'veh-1754', plate: 'W-7741UA', make: 'Audi', model: 'A4', year: 2019 }),
  sales_orders: [],
  invoices: [],
  customer: oldHolder,
}
const openOrder = { id: 'wo-open', order_number: 'WO-2026-0003', status: 'IN_PROGRESS', createdAt: '2026-02-01T10:00:00.000Z', customer_id: 'cust-old' }

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openDialogAndPickNewHolder(page: Page, workshopOrders: unknown[]) {
  const errors = trackErrors(page)
  await mockJson(page, '/api/vehicles/veh-1754', { ...baseVehicle, workshop_orders: workshopOrders })
  await mockJson(page, '/api/vehicles/veh-1754/parties', { data: [], suggested_bill_to: null })
  await mockJson(page, '/api/vehicles/veh-1754/inspection-records', [])
  await mockJson(page, '/api/vehicles/veh-1754/pickerl-open-order', null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
  await ensureDefaultScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/vehicles/veh-1754/notices']) await mockJson(page, path, [])
  await mockJson(page, '/api/tyre-sets/by-vehicle/veh-1754', [])
  await mockJson(page, '/api/tyre-sets/by-customer/cust-old', [])
  await mockJson(page, '/api/customers', { data: [newHolder], total: 1, page: 1, pageSize: 10 })
  await page.goto('/vehicles/veh-1754')
  await page.getByRole('button', { name: deVehicles.detail.changeCustomer }).first().click()
  const dialog = page.getByRole('dialog', { name: deVehicles.detail.changeCustomerDialog.title })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: /Alpin/ }).click()
  return { dialog, errors }
}

for (const width of [375, 1280]) {
  test(`${width}px: open order of the previous holder is named with a link`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 })
    const { dialog, errors } = await openDialogAndPickNewHolder(page, [openOrder])
    const notice = dialog.getByRole('status')
    await expect(notice).toContainText('1 offener Vorgang bleibt beim bisherigen Halter')
    await expect(notice.getByRole('link', { name: 'WO-2026-0003' })).toHaveAttribute('href', '/workshop/orders/wo-open')
    const box = (await notice.getByRole('link').boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach(`change-customer-open-orders-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
}

test('no extra hint without open orders', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 844 })
  const { dialog, errors } = await openDialogAndPickNewHolder(page, [])
  await expect(dialog.getByRole('button', { name: deVehicles.detail.changeCustomerDialog.save })).toBeVisible()
  await expect(dialog.getByRole('status')).toHaveCount(0)
  await testInfo.attach('change-customer-no-open-orders-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  expect(errors).toEqual([])
})
