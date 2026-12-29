import { expect, test, type Page, type TestInfo } from './fixtures/test'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import { DE_COMMON } from './helpers/de-common'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockListResponse, createMockPurchaseOrder, createMockStockTransfer, createMockWorkshopOrder } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

/** AUT-2861: a member with the function "Teiledienst" (`employees.role = PARTS_CLERK`) starts on the parts day. All API calls are mocked. */
const TEMPLATES = workshopDe.dashboard.templates
const TITLES = [TEMPLATES.partsShortages, TEMPLATES.purchaseOrdersOverdue, TEMPLATES.pickingToday, TEMPLATES.stockTransfersOpen]
const SITE = 'e2e-site-id'
import { createMockPickListResponse } from './utils/pick-list-rows'

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const list = (rows: unknown[]) => json(createMockListResponse(rows as never[]))

const shortage = (n: number) => ({
  workshopOrderId: `wo-${n}`, workshopOrderNumber: `WO-2026-000${n}`, workshopTaskId: `task-${n}`, workshopTaskLineItemId: `line-${n}`,
  itemNo: `BP-${n}`, description: `Bremsbeläge ${n}`, lineQuantity: '1', consumedQuantity: '0', activeCommitment: '0', shortageQuantity: '1',
  siteId: SITE, vehicleMake: 'VW', vehicleMakeBrandId: 7, plate: `W-100${n}A`, scheduledStartAt: null, catalogItemId: `cat-${n}`,
  suggestedUnitCost: '10.00', freeQuantity: '0', reserveLocationId: null, openOrderQuantity: '0', openOrders: [], catalogItemBrandId: 7,
  catalogItemBrandName: 'VW', catalogItemUnit: 'pcs', otherSiteStock: [], openTransfers: [], suggestedVendorIds: [],
  vendorCosts: [], vendorHistory: [], brandHasVendor: true,
})

/** Delivery days far in the past / future, so "overdue" does not depend on the run date. */
const order = (n: number, expected: string) =>
  createMockPurchaseOrder({ id: `po-${n}`, order_number: `PO-000${n}`, status: 'SENT', expected_delivery_date: expected } as never)
const ORDERS = [order(1, '2000-01-01'), order(2, '2000-01-02'), order(3, '2999-01-01')]

/** Planned for tomorrow: the list shows it under "Alle" and "Morgen", not under "Heute". */
const TOMORROW_PICK = createMockWorkshopOrder({
  id: 'pick-tomorrow', order_number: 'WA-104', status: 'SCHEDULED', scheduled_start_at: new Date(Date.now() + 86_400_000).toISOString(),
} as never)
const pickOrders = [
  ...[1, 2, 3].map((n) => createMockWorkshopOrder({ id: `pick-${n}`, order_number: `WA-10${n}`, status: 'IN_PROGRESS' })),
  TOMORROW_PICK,
]

const transfer = (n: number, status: string, fromSiteId: string, toSiteId: string) => {
  const mock = createMockStockTransfer({ id: `st-${n}`, transferNumber: `TR-000${n}`, status, fromSiteId, toSiteId } as never)
  // A shipped transfer is a step for its destination only while something is still to be received.
  return status === 'SHIPPED' ? { ...mock, lines: mock.lines.map((line) => ({ ...line, shippedQty: '2.000' })) } : mock
}
const TRANSFERS = [
  transfer(1, 'APPROVED', SITE, 'site-b'),
  transfer(2, 'SHIPPED', 'site-b', SITE),
  transfer(3, 'SHIPPED', SITE, 'site-b'), // the other site receives it: no step here
  transfer(4, 'COMPLETED', 'site-b', SITE),
]

type Data = { shortages: unknown[]; orders: typeof ORDERS; picks: typeof pickOrders; transfers: typeof TRANSFERS }
const FULL: Data = { shortages: [shortage(1), shortage(2)], orders: ORDERS, picks: pickOrders, transfers: TRANSFERS }
const EMPTY: Data = { shortages: [], orders: [], picks: [], transfers: [] }

type Widget = Record<string, unknown> & { id: string; createdAt: string }

async function mockDashboard(page: Page, data: Data = FULL, store: { widgets?: Widget[]; employeeRole?: string } = {}) {
  await ensureDefaultScopeContextHandshake(page)
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
  let widgets: Widget[] = store.widgets ?? []
  let defaultsOffered = false
  const offers: Array<{ widgets: Array<{ name: string }> }> = []
  await page.route(/.*\/api\/dashboard-widgets(\/[^/?]+)?(\?.*)?$/, (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { widgets: Array<Record<string, unknown>> }
      offers.push(body as (typeof offers)[number])
      defaultsOffered = true
      if (widgets.length === 0) {
        widgets = body.widgets.map((widget, index) => ({ ...widget, id: `server-${index}`, createdAt: `2026-01-01T00:00:0${index}.000Z` }))
      }
      return route.fulfill(json({ created: body.widgets.length }))
    }
    return route.fulfill(json({ data: widgets, defaultsOffered, employeeRole: store.employeeRole ?? 'PARTS_CLERK' }))
  })

  for (const path of ['/api/me/sites', '/api/saved-views', '/api/inventory/locations', '/api/workshop/resources']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/part-requests'), (route) => route.fulfill(json({ data: [] })))
  for (const path of ['/api/vendors', '/api/inventory', '/api/customers', '/api/vehicles', '/api/tyre-sets', '/api/vehicles/pickerl-due', '/api/purchase-invoices']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(list([])))
  }
  for (const path of ['/api/reports/workshop-kpi-targets', '/api/reports/workshop-kpis']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(null)))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/shortages'), (route) => route.fulfill(list(data.shortages)))
  await mockCursorList(page, { path: '/api/vehicle-stock/gewaehrleistung-due', rows: [] })
  await mockCursorList(page, {
    path: '/api/purchase-orders',
    rows: data.orders,
    filterRows: (rows, params) =>
      params.get('status') === 'OVERDUE'
        ? rows.filter((row) => new Date(row.expected_delivery_date as unknown as string).getTime() < Date.now())
        : rows,
  })
  await page.route(/.*\/api\/workshop\/pick-shortages(\?.*)?$/, (route) => route.fulfill(json({ shortageOrderIds: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/pick-list'), (route) => {
    const today = new URL(route.request().url()).searchParams.get('when') === 'today'
    const picks = today ? data.picks.filter((pick) => pick.id !== TOMORROW_PICK.id) : data.picks
    return route.fulfill(json(createMockPickListResponse(picks)))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) => route.fulfill(json(data.transfers)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill(json({ count: 0 })))
  return { offers }
}

const card = (page: Page, title: string) =>
  page.locator('.dashboard-widgets-grid > *').filter({ has: page.getByRole('button', { name: title, exact: true }) })

async function expectNumbers(page: Page, numbers: number[]) {
  for (const [index, title] of TITLES.entries()) {
    await expect(card(page, title).getByText(String(numbers[index]), { exact: true })).toBeVisible()
  }
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await page.locator('.dashboard-widgets-grid').scrollIntoViewIfNeeded()
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('AUT-2861: dashboard of a parts clerk', () => {
  test('a new parts clerk gets the four parts widgets with numbers, no workshop day widgets', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const { offers } = await mockDashboard(page)
    await page.goto('/dashboard')

    await expectNumbers(page, [2, 2, 3, 2])
    expect(offers).toHaveLength(1)
    expect(offers[0].widgets.map((widget) => widget.name)).toEqual(['partsShortages', 'purchaseOrdersOverdue', 'pickingToday', 'stockTransfersOpen'])
    await expect(page.getByRole('button', { name: TEMPLATES.workshopToday, exact: true })).toHaveCount(0)
    await attach(page, testInfo, 'dashboard-parts-clerk-de-desktop')
    expect(errors).toEqual([])
  })

  const TARGETS = [
    { title: TEMPLATES.partsShortages, url: /\/purchase-orders\/shortages$/, attachment: 'parts-clerk-target-shortages', rows: ['WO-2026-0001', 'WO-2026-0002'], absent: [] },
    { title: TEMPLATES.purchaseOrdersOverdue, url: /\/purchase-orders\?filter_status=OVERDUE$/, attachment: 'parts-clerk-target-overdue-orders', rows: ['PO-0001', 'PO-0002'], absent: ['PO-0003'] },
    { title: TEMPLATES.pickingToday, url: /\/workshop\/pick-list\?when=today$/, attachment: 'parts-clerk-target-pick-list', rows: ['WA-101', 'WA-102', 'WA-103'], absent: ['WA-104'] },
    { title: TEMPLATES.stockTransfersOpen, url: /\/stock-transfers\?filter_todo=1$/, attachment: 'parts-clerk-target-stock-transfers', rows: ['TR-0001', 'TR-0002'], absent: ['TR-0003', 'TR-0004'] },
  ]
  for (const target of TARGETS) {
    test(`"${target.title}" counts what its list shows and opens it with one click`, async ({ page }, testInfo) => {
      await mockDashboard(page)
      await page.goto('/dashboard')

      await expect(card(page, target.title).getByText(String(target.rows.length), { exact: true })).toBeVisible()
      await card(page, target.title).getByRole('button', { name: String(target.rows.length) }).click()

      await expect(page).toHaveURL(target.url)
      for (const row of target.rows) await expect(page.getByText(row, { exact: false }).first()).toBeVisible()
      for (const row of target.absent) await expect(page.getByText(row, { exact: false })).toHaveCount(0)
      if (target.title === TEMPLATES.pickingToday) {
        await expect(page.getByRole('radio', { name: workshopDe.pick.queue.when.today })).toBeChecked()
        await expect(page.getByText(workshopDe.pick.requests.loadFailed)).toHaveCount(0)
      }
      await testInfo.attach(`${target.attachment}-de-desktop`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('nothing to do: every widget shows 0', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockDashboard(page, EMPTY)
    await page.goto('/dashboard')

    await expectNumbers(page, [0, 0, 0, 0])
    await attach(page, testInfo, 'dashboard-parts-clerk-empty-de-desktop')
    expect(errors).toEqual([])
  })

  test('a failed count shows the load error with retry, not 0', async ({ page }, testInfo) => {
    await mockDashboard(page)
    let fail = true
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/shortages'), (route) =>
      fail ? route.fulfill(json({ message: 'boom' }, 500)) : route.fulfill(list(FULL.shortages)),
    )
    await page.goto('/dashboard')

    const shortages = card(page, TEMPLATES.partsShortages)
    await expect(shortages.getByText(DE_COMMON.dashboard.loadWidgetFailed)).toBeVisible()
    await attach(page, testInfo, 'dashboard-parts-clerk-load-error-de-desktop')
    fail = false
    await shortages.getByRole('button', { name: 'Erneut versuchen' }).click()
    await expect(shortages.getByText('2', { exact: true })).toBeVisible()
  })

  test('a dashboard the member adjusted stays as it is', async ({ page }, testInfo) => {
    const widgets = [{ id: 'own', name: 'Meine Lieferanten', sourceKey: 'vendors', sourceLabel: 'Lieferanten', href: '/vendors', displayType: 'metric', createdAt: '2026-01-01T00:00:00.000Z' }]
    const { offers } = await mockDashboard(page, FULL, { widgets })
    await page.goto('/dashboard')

    await expect(page.getByRole('button', { name: 'Meine Lieferanten', exact: true })).toBeVisible()
    await expect.poll(() => offers.length).toBe(1)
    expect(offers[0].widgets).toEqual([])
    for (const title of TITLES) await expect(page.getByRole('button', { name: title, exact: true })).toHaveCount(0)
    await attach(page, testInfo, 'dashboard-parts-clerk-adjusted-unchanged-de-desktop')
  })

  test('the widgets are usable at 375px with 44px targets', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockDashboard(page)
    await page.goto('/dashboard')

    await expectNumbers(page, [2, 2, 3, 2])
    for (const title of TITLES) {
      const heading = page.getByRole('button', { name: title, exact: true })
      await expect.poll(async () => (await heading.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    await attach(page, testInfo, 'dashboard-parts-clerk-de-375')
  })
})
