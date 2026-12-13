import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay, createMockCustomer, createMockEmployee, createMockWorkshopOrder } from './utils/mock-factories'

/** AUT-2037: mechanic and promised-date pickers in "Auftragsinfo" show their value untruncated. */
const ORDER_ID = 'wo-info-width-2037'
const MECHANIC_NAME = 'Lukas Hofer-Gruber'

const order = {
  ...createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: 'WO-2026-2037',
    status: 'SCHEDULED',
    customer: createMockCustomer({ first_name: 'Alex', last_name: 'Example' }),
  }),
  bayId: 'bay-1',
  bay_id: 'bay-1',
  mechanicId: 'mech-1',
  mechanic_id: 'mech-1',
  scheduledStartAt: '2026-12-06T08:00:00.000Z',
  scheduledEndAt: '2026-12-06T09:00:00.000Z',
  scheduled_start_at: '2026-12-06T08:00:00.000Z',
  scheduled_end_at: '2026-12-06T09:00:00.000Z',
}

async function openOrder(page: Page) {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill(json(order)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill(
      json({
        mechanics: [createMockEmployee({ id: 'mech-1', name: MECHANIC_NAME })],
        bays: [createMockBay({ id: 'bay-1', name: 'Bay 01' })],
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
}

async function expectUntruncated(page: Page, testId: string) {
  const trigger = page.getByTestId(testId)
  await expect(trigger).toBeVisible()
  const clipped = await trigger.evaluate((el) =>
    [el, ...Array.from(el.querySelectorAll('*'))].filter((node) => node.scrollWidth > node.clientWidth + 1).map((n) => (n.textContent ?? '')),
  )
  expect(clipped).toEqual([])
}

for (const width of [1024, 1440]) {
  test.describe(`AUT-2037 at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN the order info card is shown THEN mechanic and promised date are fully readable', async ({ page }, testInfo) => {
      await openOrder(page)
      await expect(page.getByTestId('assigned-tech-select')).toContainText(MECHANIC_NAME)
      await expect(page.getByTestId('order-date-picker')).not.toContainText('…')
      await expectUntruncated(page, 'assigned-tech-select')
      await expectUntruncated(page, 'order-date-picker')
      await page.getByTestId('assigned-tech-select').scrollIntoViewIfNeeded()
      await testInfo.attach(`aut2037-order-info-pickers-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
