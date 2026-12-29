import { test, expect, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { collectFlowErrors } from './helpers/flow-errors'
import { mockDetailPageSections } from './utils/detail-page-defaults'
import { heightOf } from './utils/height-of'
import { createMockStorageLocation, createMockWorkshopOrder } from './utils/mock-factories'
import { createMockPickListResponse } from './utils/pick-list-rows'

// AUT-4079: planned orders up to the next working day, the day filter and the boxes that have to go back.
const PICK = DE_WORKSHOP.pick
const QUEUE = PICK.queue

const tasks = (lineStatus: string) => [
  {
    id: 'task-1',
    title: 'Service',
    done: false,
    status: 'NOT_STARTED',
    mechanicNotes: '',
    lineItems: [
      {
        id: 'line-1',
        type: 'PART',
        catalogItemId: 'catalog-1',
        itemNo: 'OF-100',
        description: 'Ölfilter',
        qty: 1,
        unitPrice: 10,
        partExecutionStatus: lineStatus,
      },
    ],
  },
]

const planned = createMockWorkshopOrder({
  id: 'ws-planned',
  order_number: 'WO-2026-0101',
  status: 'SCHEDULED',
  pick_stage: 'PLANNED',
  tasks: tasks('PENDING_PICK'),
})
const cancelled = createMockWorkshopOrder({
  id: 'ws-cancelled',
  order_number: 'WO-2026-0102',
  status: 'CANCELLED',
  pick_stage: 'RETURN',
  stagingLocationId: 'loc-tote-002',
  staging_location_id: 'loc-tote-002',
  tasks: tasks('PENDING_PICK'),
})
const moved = createMockWorkshopOrder({
  id: 'ws-moved',
  order_number: 'WO-2026-0103',
  status: 'SCHEDULED',
  pick_stage: 'RETURN',
  stagingLocationId: 'loc-tote-003',
  staging_location_id: 'loc-tote-003',
  tasks: tasks('STAGED'),
})

/** Errors of this flow: workshop calls and page errors; app-shell bootstrap calls are not mocked here. */
const flowErrors = (errors: string[]) =>
  errors.filter((error) => error.startsWith('pageerror') || error.includes('/api/workshop/'))

/** Opens the queue with the session and app-shell mocks of the page object. */
const openQueue = (page: Page) => new AutoCorePage(page, 'Order').navigate('/workshop/pick-list')

/** Answers the list by `when`, as the API does; a confirmed box leaves the queue. */
async function mockPlannedQueue(page: Page, options: { confirmStatus?: number } = {}) {
  const returned = new Set<string>()
  await page.route(/.*\/api\/workshop\/pick-shortages(\?.*)?$/, (route) => route.fulfill({ json: { shortageOrderIds: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/part-requests'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({
      json: ['001', '002', '003'].map((no) =>
        createMockStorageLocation({ id: `loc-tote-${no}`, code: `TOTE-${no}`, name: `Behälter ${no}`, type: 'staging_tote' }),
      ),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/pick-list'), (route) => {
    const when = new URL(route.request().url()).searchParams.get('when')
    const rows = (when === 'tomorrow' ? [] : [planned, cancelled, moved]).filter((order) => !returned.has(order.id))
    return route.fulfill({ json: createMockPickListResponse(rows) })
  })
  await page.route(/.*\/api\/workshop\/orders\/ws-cancelled\/pick-box-returned$/, (route) => {
    if (options.confirmStatus) {
      return route.fulfill({ status: options.confirmStatus, json: { message: 'Forbidden' } })
    }
    returned.add('ws-cancelled')
    return route.fulfill({ json: { orderId: 'ws-cancelled' } })
  })
  await page.route(/.*\/api\/workshop\/orders\/ws-moved(\?.*)?$/, (route) => route.fulfill({ json: moved }))
  // The order page of the moved appointment, opened by a click in the queue.
  await mockDetailPageSections(page, '/workshop/orders/ws-moved')
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/ws-moved/check-in'), (route) => route.fulfill({ json: null }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${moved.vehicle.id}`), (route) => route.fulfill({ json: moved.vehicle }))
  await page.route(/.*\/api\/workshop\/orders\/ws-planned(\?.*)?$/, (route) => route.fulfill({ json: planned }))
  await page.route(/.*\/api\/workshop\/orders\/ws-planned\/staging-totes(\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        totes: [{ id: 'loc-tote-001', code: 'TOTE-001', name: 'Behälter 001', occupiedByOrderNumber: null }],
        suggestedLocationId: 'loc-tote-001',
      },
    }),
  )
  await page.route(/.*\/api\/workshop\/orders\/ws-planned\/pick-availability(\?.*)?$/, (route) => route.fulfill({ json: { lines: [] } }))
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
]) {
  test.describe(`Pick queue with planned orders at ${viewport.width}px (AUT-4079, mocked)`, () => {
    test.use({ viewport })

    test('WHEN the queue opens THEN planned rows and boxes to put back are flagged and the day filter is offered', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await mockPlannedQueue(page)
      await openQueue(page)

      await expect(page.getByText(QUEUE.stage.planned, { exact: true })).toBeVisible()
      await expect(page.getByText(QUEUE.stage.return, { exact: true })).toHaveCount(2)
      await expect(page.getByRole('radio', { name: QUEUE.when.all })).toBeChecked()
      for (const name of [QUEUE.when.today, QUEUE.when.tomorrow, QUEUE.when.all]) {
        await expect.poll(heightOf(page.getByRole('radio', { name }))).toBeGreaterThanOrEqual(44)
      }
      await testInfo.attach(`pick-planned-and-return-de-${viewport.width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
      expect(flowErrors(errors)).toEqual([])
    })
  })
}

test.describe('Pick queue day filter and box return (AUT-4079, mocked)', () => {
  test('WHEN "Morgen" is chosen with nothing planned THEN the list is empty and the URL keeps the filter', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await mockPlannedQueue(page)
    await openQueue(page)
    await expect(page.getByText('WO-2026-0101')).toBeVisible()

    await page.getByRole('radio', { name: QUEUE.when.tomorrow }).click()

    await expect(page).toHaveURL(/when=tomorrow/)
    await expect(page.getByText('WO-2026-0101')).toHaveCount(0)
    await expect(page.getByRole('radio', { name: QUEUE.when.tomorrow })).toBeChecked()
    await page.mouse.move(0, 0)
    await testInfo.attach('pick-tomorrow-empty-de-1280', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    expect(flowErrors(errors)).toEqual([])
  })

  test('WHEN a planned row is opened THEN its parts can be staged', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await mockPlannedQueue(page)
    await openQueue(page)

    await new AutoCorePage(page, 'Order').openRowDetails('WO-2026-0101')

    await expect(page.getByRole('heading', { name: PICK.drawer.title, exact: true })).toBeVisible()
    await expect(page.getByText('OF-100')).toBeVisible()
    await expect(page.getByText(PICK.drawer.notEligible)).toHaveCount(0)
    await testInfo.attach('pick-planned-drawer-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors(errors)).toEqual([])
  })

  test('WHEN the box of a cancelled order is put back THEN its row leaves the queue', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await mockPlannedQueue(page)
    await openQueue(page)

    await page.getByRole('button', { name: QUEUE.stage.confirmReturn, exact: true }).click()

    await expect(page.getByText(QUEUE.stage.returned)).toBeVisible()
    await expect(page.locator('[data-sonner-toast]')).toBeInViewport({ ratio: 1 })
    await expect(page.getByText('WO-2026-0102')).toHaveCount(0)
    await expect(page.getByText('WO-2026-0103')).toBeVisible()
    await testInfo.attach('pick-box-returned-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors(errors)).toEqual([])
  })

  test('WHEN the confirmation fails THEN a message is shown and the box stays listed', async ({ page }, testInfo) => {
    await mockPlannedQueue(page, { confirmStatus: 403 })
    await openQueue(page)

    await page.getByRole('button', { name: QUEUE.stage.confirmReturn, exact: true }).click()

    await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeInViewport({ ratio: 1 })
    await expect(page.getByText('WO-2026-0102')).toBeVisible()
    await testInfo.attach('pick-box-return-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a moved appointment row is clicked THEN the order opens for returning the staged parts', async ({ page }, testInfo) => {
    await mockPlannedQueue(page)
    await openQueue(page)

    await new AutoCorePage(page, 'Order').openRowDetails('WO-2026-0103')

    await expect(page).toHaveURL(/\/workshop\/orders\/ws-moved/)
    await expect(page.getByRole('heading', { name: /WO-2026-0103/ })).toBeVisible()
    await testInfo.attach('pick-moved-order-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
