import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2034: status quick filters on the workshop order list, server side, in the URL, default "open". */
const QUICK = deWorkshop.orders.list.quickFilters
const taskOf = (status: string) => ({ ...createMockWorkshopOrder().tasks[0], id: `task-${status}`, status })

const orders = [
  createMockWorkshopOrder({ id: 'ws-open', order_number: 'WO-2026-0101', status: 'IN_PROGRESS' }),
  {
    ...createMockWorkshopOrder({ id: 'ws-parts', order_number: 'WO-2026-0102', status: 'IN_PROGRESS' }),
    tasks: [taskOf('WAITING_PARTS')],
  },
  {
    ...createMockWorkshopOrder({ id: 'ws-customer', order_number: 'WO-2026-0103', status: 'INTAKE' }),
    tasks: [taskOf('WAITING_CUSTOMER')],
  },
  createMockWorkshopOrder({ id: 'ws-done', order_number: 'WO-2026-0104', status: 'COMPLETED' }),
  createMockWorkshopOrder({ id: 'ws-invoiced', order_number: 'WO-2026-0105', status: 'INVOICED' }),
]

function serverFilter(url: string) {
  const params = new URL(url).searchParams
  const statuses = params.get('statuses')?.split(',')
  const waiting = params.get('waitingTasks') === 'true'
  return orders.filter(
    (order) =>
      (!statuses || statuses.includes(order.status)) &&
      (!waiting || order.tasks.some((task) => task.status === 'WAITING_PARTS' || task.status === 'WAITING_CUSTOMER')),
  )
}

async function mockOrderList(page: Page, requests: URL[], failList = false) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  // AUT-4024: an empty search asks for similar customers ("Meinten Sie …"); none here.
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ mechanics: [], bays: [] }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
    failList
      ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
      : route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ count: serverFilter(route.request().url()).length, isCapped: false }),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    requests.push(new URL(route.request().url()))
    if (failList) return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse(serverFilter(route.request().url()))),
    })
  })
}

const lastStatuses = (requests: URL[]) => requests.at(-1)?.searchParams.get('statuses')

test.describe('Workshop order quick filters (AUT-2034)', () => {
  for (const [width, height] of [[1280, 800], [375, 812]] as const) {
    test(`defaults to open orders and shows the waiting badge at ${width}px`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests: URL[] = []
      await page.setViewportSize({ width, height })
      await mockOrderList(page, requests)
      await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders')

      await expect.poll(() => lastStatuses(requests)).toBe('SCHEDULED,INTAKE,IN_PROGRESS')
      await expect(page.getByTestId('workshop-order-quick-filter-open')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByText('WO-2026-0101').first()).toBeVisible()
      await expect(page.getByText('WO-2026-0104')).toHaveCount(0)
      await expect(page.getByText(deEnums.status.WAITING_PARTS).first()).toBeVisible()
      await expect(page.getByText(deEnums.status.WAITING_CUSTOMER).first()).toBeVisible()
      const toggle = page.getByTestId('workshop-order-quick-filter-today')
      if (width < 768) expect((await toggle.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`aut-2034-list-default-open-de-${width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('waiting filter is server side, lands in the URL and survives a reload', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requests: URL[] = []
    await mockOrderList(page, requests)
    await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders')

    await page.getByRole('button', { name: QUICK.waiting }).click()
    await expect(page).toHaveURL(/filter_status=waiting/)
    await expect.poll(() => requests.at(-1)?.searchParams.get('waitingTasks')).toBe('true')
    await expect(page.getByText('WO-2026-0102').first()).toBeVisible()
    await expect(page.getByText('WO-2026-0103').first()).toBeVisible()
    await expect(page.getByText('WO-2026-0101')).toHaveCount(0)
    await testInfo.attach('aut-2034-list-waiting-de-1280', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })

    await page.reload()
    await expect(page.getByTestId('workshop-order-quick-filter-waiting')).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => requests.at(-1)?.searchParams.get('waitingTasks')).toBe('true')
    expect(errors).toEqual([])
  })

  test('"ready for pickup" asks the API rule, without a status list (AUT-2849)', async ({ page }) => {
    const requests: URL[] = []
    await mockOrderList(page, requests)
    await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders')

    await page.getByRole('button', { name: QUICK.pickup }).click()
    await expect(page).toHaveURL(/filter_status=pickup/)
    await expect.poll(() => requests.at(-1)?.searchParams.get('readyForPickup')).toBe('true')
    expect(lastStatuses(requests)).toBeNull()

    await page.getByRole('button', { name: QUICK.ready }).click()
    await expect.poll(() => lastStatuses(requests)).toBe('COMPLETED')
    expect(requests.at(-1)?.searchParams.get('readyForPickup')).toBeNull()
  })

  test('"done, not invoiced" asks only for completed orders; "all" drops the restriction', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requests: URL[] = []
    await mockOrderList(page, requests)
    await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders')

    await page.getByRole('button', { name: QUICK.ready }).click()
    await expect(page).toHaveURL(/filter_status=ready/)
    await expect.poll(() => lastStatuses(requests)).toBe('COMPLETED')
    await expect(page.getByText('WO-2026-0104').first()).toBeVisible()
    await expect(page.getByText('WO-2026-0105')).toHaveCount(0)
    await testInfo.attach('aut-2034-list-ready-de-1280', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: QUICK.all }).click()
    await expect(page).toHaveURL(/filter_status=all/)
    await expect.poll(() => lastStatuses(requests)).toBeNull()
    await expect(page.getByText('WO-2026-0105').first()).toBeVisible()

    await page.getByRole('button', { name: QUICK.open }).click()
    await expect(page).not.toHaveURL(/filter_status=/)
    expect(errors).toEqual([])
  })

  test('"due today" sends the site day plus what is still owed (AUT-2872, AUT-4022)', async ({ page }) => {
    const requests: URL[] = []
    await mockOrderList(page, requests)
    await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders?filter_status=today')

    await expect.poll(() => requests.at(-1)?.searchParams.get('workshopDay')).toBe('today')
    expect(requests.at(-1)?.searchParams.get('includeDue')).toBe('true')
    expect(requests.at(-1)?.searchParams.get('scheduledFrom')).toBeNull()
    expect(lastStatuses(requests)).toBe('SCHEDULED,INTAKE,IN_PROGRESS')
  })

  test('an empty view explains itself and "all" stays one click away', async ({ page }, testInfo) => {
    const requests: URL[] = []
    await mockOrderList(page, requests)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: 0, isCapped: false }) }),
    )
    await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders')
    await expect(page.getByText(deWorkshop.orders.list.emptyFiltered)).toBeVisible()
    await testInfo.attach('aut-2034-list-empty-view-de-1280', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    await page.getByRole('button', { name: QUICK.all }).click()
    await expect(page).toHaveURL(/filter_status=all/)
  })

  test('a failing list shows the table error, not a quick-filter empty state', async ({ page }, testInfo) => {
    const requests: URL[] = []
    await mockOrderList(page, requests, true)
    await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders')
    await expect(page.getByTestId('workshop-order-quick-filter-open')).toBeVisible()
    await expect(page.getByText(deWorkshop.orders.list.emptyFiltered)).toHaveCount(0)
    await testInfo.attach('aut-2034-list-error-de-1280', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
  })

  test('dashboard deep links show no pressed toggle, and a click replaces the explicit filter', async ({ page }, testInfo) => {
    const requests: URL[] = []
    await mockOrderList(page, requests)
    await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders?filter_statuses=COMPLETED,INVOICED')
    await expect.poll(() => lastStatuses(requests)).toBe('COMPLETED,INVOICED')
    await expect(page.getByText('WO-2026-0104').first()).toBeVisible()
    for (const key of ['open', 'today', 'waiting', 'pickup', 'ready', 'all']) {
      await expect(page.getByTestId(`workshop-order-quick-filter-${key}`)).toHaveAttribute('aria-pressed', 'false')
    }
    await expect(page.getByTestId('workshop-order-filter-mark-statuses')).toBeVisible()
    await testInfo.attach('aut-2034-list-deep-link-no-toggle-de-1280', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: QUICK.waiting }).click()
    await expect(page).toHaveURL(/filter_status=waiting/)
    await expect(page).not.toHaveURL(/filter_statuses=/)
    await expect.poll(() => requests.at(-1)?.searchParams.get('waitingTasks')).toBe('true')
    await expect(page.getByTestId('workshop-order-quick-filter-waiting')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('WO-2026-0104')).toHaveCount(0)
  })

  test('a donut drill-down with an order status shows exactly that status', async ({ page }) => {
    const requests: URL[] = []
    await mockOrderList(page, requests)
    await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders?filter_status=INVOICED')
    await expect.poll(() => lastStatuses(requests)).toBe('INVOICED')
    await expect(page.getByText('WO-2026-0105').first()).toBeVisible()
    await expect(page.getByTestId('workshop-order-quick-filter-open')).toHaveAttribute('aria-pressed', 'false')
  })
})

/** AUT-4021: the open view must not hide finished and invoiced orders from a search. */
test.describe('Workshop order search across views (AUT-4021)', () => {
  const base = createMockWorkshopOrder({ id: 'ws-leitner', order_number: 'WO-2026-0065', status: 'COMPLETED' })
  const done = { ...base, customer: { ...base.customer!, first_name: 'Maria', last_name: 'Leitner' } }
  const haystack = [done, ...orders]

  /** Mirrors the API: search by number or "Leitner", statuses, and the exact-number match. */
  function search(url: string) {
    const params = new URL(url).searchParams
    const term = params.get('search')?.toLowerCase()
    const statuses = params.get('statuses')?.split(',')
    return haystack.filter((order) => {
      const number = order.order_number!.toLowerCase()
      const hit = !term || number.includes(term) || (term === 'leitner' && order.id === done.id)
      const exact = params.get('matchExactNumber') === 'true' && number === term
      return exact || (hit && (!statuses || statuses.includes(order.status)))
    })
  }

  async function mockSearch(page: Page) {
    await mockOrderList(page, [])
    // The row under the pointer prefetches its order.
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${done.id}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(done) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse(search(route.request().url()))) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: search(route.request().url()).length, isCapped: false }) }),
    )
  }

  const hint = deWorkshop.orders.list.emptyOpenElsewhere_other.replace('{{formatted}}', '1')

  for (const [width, height] of [[1280, 800], [375, 812]] as const) {
    test(`an empty view names the matches in "all" and one click shows them, keeping the term at ${width}px`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width, height })
      await mockSearch(page)
      await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders?search=Leitner')

      await expect(page.getByText(hint)).toBeVisible()
      const showAll = page.getByRole('button', { name: deWorkshop.orders.list.showAll })
      expect((await showAll.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      // Centred so the phone's bottom navigation does not cover the button.
      await showAll.evaluate((button) => button.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`aut-4021-empty-view-hint-de-${width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })

      await showAll.click()
      await expect(page).toHaveURL(/filter_status=all/)
      await expect(page).toHaveURL(/search=Leitner/)
      await expect(page.getByText('WO-2026-0065').first()).toBeVisible()
      await testInfo.attach(`aut-4021-all-view-keeps-term-de-${width}`, {
        body: await page.screenshot({ animations: 'disabled', fullPage: true }),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('an exact order number finds a finished order in the open view', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockSearch(page)
    await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders?search=WO-2026-0065')

    await expect(page.getByTestId('workshop-order-quick-filter-open')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('WO-2026-0065').first()).toBeVisible()
    await testInfo.attach('aut-4021-exact-number-open-view-de-1280', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('a search without any match keeps "no matches" and offers no other view', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockSearch(page)
    await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders?search=Niemand')

    await expect(page.getByText(deCommon.dataTable.noMatches.replace('{{term}}', 'Niemand'))).toBeVisible()
    await expect(page.getByRole('button', { name: deWorkshop.orders.list.showAll })).toHaveCount(0)
    await testInfo.attach('aut-4021-no-match-anywhere-de-1280', {
      body: await page.screenshot({ animations: 'disabled', fullPage: true }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})
