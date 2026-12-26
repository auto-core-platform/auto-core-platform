import { expect, test } from './fixtures/test'
import { mockJson, mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const ORDER_ID = 'wo-4621'

test('WHEN the customer takes the car along from an order in work THEN the dialog fits the phone (DE)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await mockScopeContextHandshake(page)
  await mockWorkshopOrderPage(page, ORDER_ID, 'WO-2026-0046')
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0046', status: 'IN_PROGRESS' })
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}`, order)
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/car-away`, {
    carWithCustomerSince: null,
    loanerOut: false,
    callCustomer: false,
    visits: [],
  })
  await mockJson(page, '/api/vehicles/veh-123', order.vehicle)
  await page.goto(`/workshop/orders/${ORDER_ID}`)

  await page.getByRole('button', { name: deWorkshop.carAway.take }).click()

  const dialog = page.getByRole('dialog', { name: deWorkshop.carAway.take })
  await expect(dialog.getByText(deWorkshop.carAway.missing.reason)).toBeVisible()
  await expectNoPageScroll(page)
  await testInfo.attach('workshop-car-away-take-dialog-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})
