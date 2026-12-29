import { test, expect, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { trackErrors } from './utils/track-errors'
import { createMockEmployee, createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-1927: KVA state badge on board cards and the order list, filterable by state. */
const STATES = ['PENDING', 'APPROVED', 'DECLINED', 'EXPIRED', 'DEVIATES'] as const
const LABEL = deWorkshop.estimateState
const SHORT = deWorkshop.estimateState.short

const listOrders = [
  ...STATES.map((state, index) =>
    createMockWorkshopOrder({ id: `ws-${state}`, order_number: `WO-2026-000${index + 3}`, status: 'IN_PROGRESS' }),
  ).map((order, index) => ({ ...order, estimateState: STATES[index] })),
  { ...createMockWorkshopOrder({ id: 'ws-NONE', order_number: 'WO-2026-0009' }), estimateState: null },
]

async function mockShell(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
}

async function mockBoard(page: Page) {
  const now = new Date().toISOString()
  const card = (id: string, orderNumber: string, estimateState: string | null) => ({
    id,
    orderNumber,
    status: 'IN_PROGRESS',
    estimateState,
    customer: { id: 'c1', type: 'PRIVATE', firstName: 'Max', lastName: 'Muster', companyName: null },
    vehicle: { id: 'v1', make: 'Renault', model: 'Clio', year: 2020, plate: 'W-1' },
    mechanicId: 'm1',
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    createdAt: now,
    updatedAt: now,
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        mechanics: [createMockEmployee({ id: 'm1', name: 'Lukas', role: 'MECHANIC', isActive: true, sortOrder: 1 })],
        bays: [],
      }),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          card('b1', 'WO-2026-0003', 'PENDING'),
          card('b2', 'WO-2026-0004', 'APPROVED'),
          card('b3', 'WO-2026-0005', 'DECLINED'),
          card('b4', 'WO-2026-0009', null),
        ],
      }),
    }),
  )
}

function filteredOrders(url: string) {
  const states = new URL(url).searchParams.get('estimateStates')
  return states ? listOrders.filter((order) => states.split(',').includes(order.estimateState ?? '')) : listOrders
}

async function mockOrderList(page: Page, requests: string[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ mechanics: [], bays: [] }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ count: filteredOrders(route.request().url()).length, isCapped: false }),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    const url = new URL(route.request().url())
    const states = url.searchParams.get('estimateStates')
    requests.push(states ?? '')
    const rows = filteredOrders(route.request().url())
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse(rows)) })
  })
}

test.describe('KVA state on the workshop board (AUT-1927)', () => {
  for (const [width, height] of [[375, 800]] as const) {
    test(`board cards show the KVA state at ${width}px`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width, height })
      await mockShell(page)
      await mockBoard(page)
      await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

      await expect(page.getByTestId('estimate-state-b1')).toHaveText(LABEL.PENDING)
      await expect(page.getByTestId('estimate-state-b2')).toHaveText(LABEL.APPROVED)
      await expect(page.getByTestId('estimate-state-b3')).toHaveText(LABEL.DECLINED)
      await expect(page.getByTestId('estimate-state-b4')).toHaveCount(0)
      await page.getByTestId('workshop-order-card-b1').scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-1927-board-estimate-state-de-${width}`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }
})

test.describe('KVA state in the workshop order list (AUT-1927)', () => {
  for (const [width, height] of [[1280, 800], [375, 812]] as const) {
    test(`list shows the KVA state and filters by it at ${width}px`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests: string[] = []
      await page.setViewportSize({ width, height })
      await mockShell(page)
      await mockOrderList(page, requests)
      await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders')

      await expect(page.getByTestId('estimate-state-ws-PENDING').first()).toHaveText(SHORT.PENDING)
      await expect(page.getByTestId('estimate-state-ws-DEVIATES').first()).toHaveText(SHORT.DEVIATES)
      await expect(page.getByTestId('estimate-state-ws-NONE')).toHaveCount(0)
      await testInfo.attach(`aut-1927-list-estimate-state-de-${width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })

      const filter = page.getByRole('button', { name: deWorkshop.estimateState.filterTitle })
      if (width < 768) await expect.poll(async () => Math.round((await filter.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await filter.click()
      await page.getByRole('option', { name: SHORT.PENDING }).click()
      await page.getByRole('option', { name: SHORT.DEVIATES }).click()
      // The list loads an order in advance when the mouse rests on its row.
      await page.mouse.move(0, 0)
      await page.keyboard.press('Escape')

      await expect.poll(() => requests.at(-1)).toBe('PENDING,DEVIATES')
      await expect(page.getByTestId('estimate-state-ws-PENDING').first()).toBeVisible()
      await expect(page.getByTestId('estimate-state-ws-DEVIATES').first()).toBeVisible()
      await expect(page.getByTestId('estimate-state-ws-APPROVED')).toHaveCount(0)
      await testInfo.attach(`aut-1927-list-filtered-pending-deviates-de-${width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('filter without matches shows the empty state', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requests: string[] = []
    await mockShell(page)
    await mockOrderList(page, requests)
    await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders?filter_estimate_state=DRAFT')

    await expect.poll(() => requests.at(-1)).toBe('DRAFT')
    await expect(page.getByText(deCommon.dataTable.noResults)).toBeVisible()
    await testInfo.attach('aut-1927-list-filter-empty-de-1280', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})
