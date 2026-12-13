import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-2035: the order peek answers the phone question (plate, phone, appointment, tasks, total, KVA). */
const ORDER_ID = 'order-peek-1'

async function mockPeek(page: Page, order: unknown, status = 200) {
  const stubs: Array<[string | RegExp, unknown]> = [
    ['/api/me/sites', []],
    ['/api/saved-views', { data: [] }],
    [/\/api\/workshop\/orders\/capped-count/, { count: 0, isCapped: false }],
    ['/api/workshop/resources', { mechanics: [], bays: [] }],
    [/\/api\/auth\/scope-context/, {}],
  ]
  for (const [matcher, body] of stubs) {
    await page.route(AutoCorePage.apiRouteMatcher(matcher), (route) => route.fulfill({ status: 200, json: body }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill({ status: 200, json: { data: [], meta: { total: 0, page: 1, pageSize: 20, pageCount: 0 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status, json: order }),
  )
}

for (const width of [1280, 375]) {
  test(`WHEN a row is peeked THEN plate, tel link, appointment, mechanic, tasks, total and KVA show (${width})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = trackErrors(page)
    const order = createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-0009',
      status: 'IN_PROGRESS',
      scheduled_start_at: '2026-12-20T08:00:00.000Z',
      pickup_promised_at: '2026-12-20T15:00:00.000Z',
      mechanic_name: 'Max Mechaniker',
      estimateState: 'APPROVED',
    } as never)
    order.customer = { ...order.customer, phone: '+43 664 1234567' } as never
    order.vehicle = { ...order.vehicle, plate: 'W-12345X' } as never
    await mockPeek(page, order)
    await page.goto(`/workshop/orders?peek=${ORDER_ID}`)

    const sheet = page.getByTestId('entity-peek-sheet')
    await expect(sheet).toContainText('W-12345X')
    await expect(sheet).toContainText('Max Mechaniker')
    await expect(sheet).toContainText('General Inspection')
    await expect(sheet).toContainText('Offen')
    await expect(sheet.getByTestId('estimate-state-order-peek-1')).toBeVisible()
    await expect(sheet).toContainText('39,80')
    const phone = sheet.getByTestId('peek-order-phone')
    await expect(phone).toHaveAttribute('href', 'tel:+436641234567')
    expect((await phone.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await testInfo.attach(`aut2035-order-peek-details-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}

test('WHEN the order has no tasks, phone or mechanic THEN the peek shows the empty state', async ({ page }, testInfo) => {
  await mockPeek(page, createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0010', tasks: [], customer: null } as never))
  await page.goto(`/workshop/orders?peek=${ORDER_ID}`)
  const sheet = page.getByTestId('entity-peek-sheet')
  await expect(sheet.getByTestId('peek-order-tasks-empty')).toBeVisible()
  await expect(sheet.getByTestId('peek-order-phone')).toHaveCount(0)
  await testInfo.attach('aut2035-order-peek-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the order is not found THEN the peek shows the not-found message', async ({ page }, testInfo) => {
  await mockPeek(page, { message: 'not found' }, 404)
  await page.goto(`/workshop/orders?peek=${ORDER_ID}`)
  await expect(page.getByTestId('entity-peek-sheet')).toContainText('Auftrag nicht gefunden.')
  await testInfo.attach('aut2035-order-peek-not-found-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
