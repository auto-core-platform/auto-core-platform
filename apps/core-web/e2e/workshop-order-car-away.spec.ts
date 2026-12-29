import { expect, test } from './fixtures/test'
import { mockJson, mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { openOrderMenu } from './utils/workshop-order-page'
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

  const menu = await openOrderMenu(page)
  await menu.getByRole('menuitem', { name: deWorkshop.carAway.take, exact: true }).click()

  const dialog = page.getByRole('dialog', { name: deWorkshop.carAway.take })
  await expect(dialog.getByText(deWorkshop.carAway.missing.reason)).toBeVisible()
  await expectNoPageScroll(page)
  await testInfo.attach('workshop-car-away-take-dialog-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

test('WHEN the car is with the customer THEN the order says so and offers arrival and the next visit (DE)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await mockScopeContextHandshake(page)
  await mockWorkshopOrderPage(page, ORDER_ID, 'WO-2026-0046')
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0046', status: 'IN_PROGRESS' })
  const leftAt = new Date().toISOString()
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}`, { ...order, car_with_customer_since: leftAt })
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/car-away`, {
    carWithCustomerSince: leftAt,
    loanerOut: false,
    callCustomer: true,
    visits: [
      {
        id: 'visit-1',
        plannedStartAt: null,
        plannedEndAt: null,
        bayName: 'Bühne 1',
        mechanicName: null,
        leftAt,
        leftOdometer: 120500,
        reason: 'PART_MISSING',
        takenBy: 'Max Muster',
        drivable: true,
        returnedAt: null,
      },
    ],
  })
  await mockJson(page, '/api/vehicles/veh-123', order.vehicle)
  await mockJson(page, '/api/workshop/resources', { bays: [], mechanics: [] })
  await page.goto(`/workshop/orders/${ORDER_ID}`)

  const block = page.getByTestId('order-car-away')
  await expect(block.getByTestId('order-call-customer')).toBeVisible()
  await expectNoPageScroll(page)
  await testInfo.attach('workshop-car-away-order-header-de-375', {
    body: await block.screenshot(),
    contentType: 'image/png',
  })

  // The arrival is what comes next, so it is the main action of the page and in reach without scrolling.
  const arrive = page.getByTestId('workshop-order-main-action').getByRole('button', { name: deWorkshop.carAway.arrive, exact: true })
  await expect(arrive).toBeInViewport({ ratio: 1 })
  await arrive.click()
  const arrival = page.getByRole('dialog', { name: deWorkshop.carAway.arrive })
  await expect(arrival.getByText(deWorkshop.carAway.missing.odometer)).toBeVisible()
  await testInfo.attach('workshop-car-away-arrival-dialog-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  await page.keyboard.press('Escape')
  await expect(arrival).toBeHidden()

  const menu = await openOrderMenu(page)
  await menu.getByRole('menuitem', { name: deWorkshop.carAway.plan, exact: true }).click()
  const plan = page.getByRole('dialog', { name: deWorkshop.carAway.plan })
  await expect(plan.getByText(deWorkshop.carAway.missing.slot)).toBeVisible()
  await testInfo.attach('workshop-car-away-plan-dialog-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})
