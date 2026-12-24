import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

/**
 * AUT-4022: "what hangs and why". The six cases of the ticket in every view. The mock filters like the API; the
 * server rules themselves are covered by `workshop-order-hanging.e2e-spec.ts` and `workshop-order-blocker.spec.ts`.
 */
const LIST = deWorkshop.orders.list
const HOUR = 3_600_000

/** 10:00 UTC of the current day, so "yesterday", "today" and "later today" mean the same at any time of the run. */
const NOW = new Date(new Date().setUTCHours(10, 0, 0, 0))
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR).toISOString()

function order(id: string, extra: Record<string, unknown>) {
  const base = createMockWorkshopOrder({ id, order_number: `WO-${id}`, status: 'SCHEDULED' })
  return { ...base, scheduled_start_at: null, pickup_promised_at: null, ...extra }
}

const rows = [
  order('LATE', {
    status: 'IN_PROGRESS',
    pickup_promised_at: at(-18),
    blocker: { kind: 'PICKUP_OVERDUE', since: at(-18) },
  }),
  order('TODAY', {
    status: 'IN_PROGRESS',
    pickup_promised_at: at(5),
    blocker: { kind: 'WORK_RUNNING', since: at(-3), count: 1, total: 2 },
  }),
  order('MISSED', { scheduled_start_at: at(-26), blocker: { kind: 'NO_MECHANIC', since: at(-26) } }),
  order('PLANNED', { scheduled_start_at: at(2), blocker: { kind: 'WAITING_FOR_ARRIVAL', since: null } }),
  order('KVA', { estimateState: 'PENDING', blocker: { kind: 'AWAITING_APPROVAL', since: at(-49) } }),
  {
    ...order('PARTS', { status: 'IN_PROGRESS', blocker: { kind: 'WAITING_PARTS', since: at(-20) } }),
    tasks: [{ ...createMockWorkshopOrder().tasks[0], id: 'task-parts', status: 'WAITING_PARTS' }],
  },
]
type Row = (typeof rows)[number]

function filterLikeServer(all: Row[], params: URLSearchParams) {
  // The API resolves the day of the site; with the clock fixed at 10:00 UTC its end is the next UTC midnight or close.
  const dueBefore = params.get('includeDue') === 'true' ? at(12) : null
  const waiting = params.get('waitingTasks') === 'true'
  const due = (value: unknown) => typeof value === 'string' && value < dueBefore!
  const matching = all.filter(
    (row) =>
      (!dueBefore || due(row.scheduled_start_at) || due(row.pickup_promised_at)) &&
      (!waiting || row.blocker.kind === 'WAITING_PARTS' || row.blocker.kind === 'AWAITING_APPROVAL'),
  )
  if (params.get('sortField') !== 'blockerSince') return matching
  const sign = params.get('sortDirection') === 'desc' ? -1 : 1
  // Like the server: rows without a duration follow the waits in both directions.
  return [...matching].sort((a, b) => {
    const [left, right] = [a.blocker.since, b.blocker.since]
    if (left === null || right === null) return Number(left === null) - Number(right === null)
    return sign * left.localeCompare(right)
  })
}

async function setup(page: Page, path: string, data: Row[] = rows) {
  await page.clock.setFixedTime(NOW)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ json: { mechanics: [], bays: [] } }),
  )
  // Hovering a row prefetches its detail.
  for (const item of data) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${item.id}`), (route) => route.fulfill({ json: item }))
  }
  const requests = await mockCursorList(page, { path: '/api/workshop/orders', rows: data, filterRows: filterLikeServer })
  await new AutoCorePage(page, 'Order').navigate(path)
  return requests
}

const row = (page: Page, id: string) => page.locator('[data-table-row="true"]').filter({ hasText: `WO-${id}` }).first()

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ animations: 'disabled', fullPage: true }), contentType: 'image/png' })
}

test.describe('AUT-4022: orders that hang', () => {
  test.use({ viewport: { width: 1600, height: 900 } })

  test('WHEN "due today" is picked THEN overdue and today appointments and pickups show, nothing else', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requests = await setup(page, '/workshop/orders?filter_status=today')
    for (const id of ['LATE', 'TODAY', 'MISSED', 'PLANNED']) await expect(row(page, id)).toBeVisible()
    await expect(page.getByText('WO-KVA')).toHaveCount(0)
    await expect(page.getByText('WO-PARTS')).toHaveCount(0)
    expect(requests.list.at(-1)?.searchParams.get('includeDue')).toBe('true')
    expect(requests.list.at(-1)?.searchParams.get('workshopDay')).toBe('today')
    expect(requests.list.at(-1)?.searchParams.get('scheduledFrom')).toBeNull()
    await shot(page, testInfo, 'aut-4022-due-today-de-1600')
    expect(errors).toEqual([])
  })

  test('WHEN "waiting" is picked THEN the unanswered estimate and the waiting parts show', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page, '/workshop/orders?filter_status=waiting')
    await expect(row(page, 'KVA')).toContainText(deWorkshop.nextStep.awaitingApproval)
    await expect(row(page, 'KVA')).toContainText('seit 2 T.')
    await expect(row(page, 'PARTS')).toContainText(LIST.blocker.waitingParts)
    await expect(page.getByText('WO-LATE')).toHaveCount(0)
    await shot(page, testInfo, 'aut-4022-waiting-de-1600')
    expect(errors).toEqual([])
  })

  test('WHEN the open orders load THEN every row names reason and duration and a missed pickup is marked', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page, '/workshop/orders')
    const late = row(page, 'LATE')
    await expect(late).toContainText(LIST.blocker.pickupOverdue)
    await expect(late).toContainText('seit 18 h')
    await expect(late.locator('[data-column-id="pickupPromisedAt"]')).toContainText(LIST.overdue)
    await expect(row(page, 'TODAY').locator('[data-column-id="pickupPromisedAt"]')).not.toContainText(LIST.overdue)
    await expect(row(page, 'MISSED')).toContainText(LIST.blocker.noMechanic)
    await expect(page.getByTestId('workshop-order-blocker')).toHaveCount(rows.length)
    await shot(page, testInfo, 'aut-4022-open-reasons-de-1600')
    await late.locator('[data-column-id="pickupPromisedAt"]').scrollIntoViewIfNeeded()
    await expect(late.locator('[data-column-id="pickupPromisedAt"]')).toBeInViewport()
    await shot(page, testInfo, 'aut-4022-pickup-overdue-de-1600')
    expect(errors).toEqual([])
  })

  test('WHEN the reason column is sorted THEN the server sorts and the longest wait comes first', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requests = await setup(page, '/workshop/orders')
    await page.getByRole('button', { name: LIST.columns.reason, exact: true }).click()
    await expect(page).toHaveURL(/sortField=blockerSince/)
    await expect.poll(() => requests.list.at(-1)?.searchParams.get('sortDirection')).toBe('asc')
    await expect(page.locator('[data-table-row="true"]').first()).toContainText('WO-KVA')
    await expect(page.locator('[data-table-row="true"]').last()).toContainText('WO-PLANNED')
    await shot(page, testInfo, 'aut-4022-sorted-by-duration-de-1600')
    expect(errors).toEqual([])
  })

  test('WHEN nothing is due THEN the view says so', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page, '/workshop/orders?filter_status=today', [])
    await expect(page.getByText(deCommon.dataTable.noResults)).toBeVisible()
    await expect(page.locator('[data-table-row="true"]').filter({ hasText: 'WO-' })).toHaveCount(0)
    await shot(page, testInfo, 'aut-4022-due-today-empty-de-1600')
    expect(errors).toEqual([])
  })

  for (const [lng, strings, since] of [
    ['de', deWorkshop, 'seit 18 h'],
    ['en', enWorkshop, 'for 18 h'],
  ] as const) {
    test(`WHEN the list is 375px wide (${lng}) THEN reason and pickup show without sideways scrolling`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width: 375, height: 812 })
      await page.addInitScript(([key, language]) => window.localStorage.setItem(key, language), [UI_LANGUAGE_STORAGE_KEY, lng] as const)
      await setup(page, '/workshop/orders')
      await expect(page.getByText(strings.orders.list.blocker.pickupOverdue)).toBeVisible()
      await expect(page.getByText(since)).toBeVisible()
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await shot(page, testInfo, `aut-4022-open-reasons-${lng}-375`)
      expect(errors).toEqual([])
    })
  }
})
