import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockSalesOrder, createMockVehicleListItem, createMockWorkshopOrder } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2453: an empty list says why it is empty (no data vs. no match for the search) and offers the next step. */
const NO_MATCH = deCommon.dataTable.noMatches.replace('{{term}}', 'zzzz')
const RESET = deCommon.dataTable.resetFilters
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]

const SEARCHABLE = <T extends object>(rows: T[], params: URLSearchParams) => {
  const search = (params.get('search') ?? '').toLowerCase()
  return search ? rows.filter((row) => JSON.stringify(row).toLowerCase().includes(search)) : rows
}

async function openAs(page: Page, role: 'ADMIN' | 'ACCOUNTING') {
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  await ensureDefaultScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  }
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

/** An empty search asks for "Meinten Sie …" suggestions; these lists have none. */
async function mockNoSuggestions(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
  )
}

async function mockVehicles(page: Page, rows: unknown[]) {
  await mockNoSuggestions(page)
  await mockCursorList(page, { path: '/api/vehicles', rows, filterRows: SEARCHABLE })
}

async function mockSalesOrders(page: Page, rows: unknown[]) {
  await mockNoSuggestions(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-1'), (route) =>
    route.fulfill({ json: createMockSalesOrder({ id: 'so-1', order_number: 'SO-2026-0001' }) }),
  )
  await mockCursorList(page, { path: '/api/sales-orders', rows, filterRows: SEARCHABLE })
}

async function mockWorkshopOrders(page: Page, rows: unknown[]) {
  await mockNoSuggestions(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ json: { mechanics: [], bays: [] } }),
  )
  await mockCursorList(page, { path: '/api/workshop/orders', rows, filterRows: SEARCHABLE })
}

async function mockEmptyLoaner(page: Page, fleetStatus = 200) {
  const empty = (path: string, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.request().method() === 'GET' ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }) : route.fallback(),
    )
  if (fleetStatus === 200) await empty('/api/workshop/loaner-vehicles', { data: [] })
  else await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles'), (route) =>
    route.request().method() === 'GET' ? route.fulfill({ status: fleetStatus, contentType: 'application/json', body: '{}' }) : route.fallback(),
  )
  await empty('/api/workshop/loaner-vehicles/availability', { data: [] })
  await empty('/api/workshop/loaner-bookings', { data: [] })
  await empty('/api/workshop/loaner-bookings/overdue', { data: [] })
  await empty('/api/workshop/loaner-bookings/not-picked-up', { data: [] })
  await empty('/api/workshop/loaner-fees', { data: [] })
}

for (const viewport of VIEWPORTS) {
  test.describe(`List empty states at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('WHEN the user searches "zzzz" on /vehicles THEN "Keine Treffer für „zzzz“" and a reset button show', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openAs(page, 'ADMIN')
      await mockVehicles(page, [createMockVehicleListItem({ id: 'veh-1', make: 'Fiat', model: 'Panda' })])
      await new AutoCorePage(page, '').navigate('/vehicles?search=zzzz')

      await expect(page.getByText(NO_MATCH)).toBeVisible()
      await expect(page.getByText(deCommon.dataTable.noResults)).toHaveCount(0)
      await expect(page.getByRole('button', { name: RESET })).toBeVisible()
      expect((await page.getByRole('button', { name: RESET }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      expect(errors).toEqual([])
      await attach(testInfo, `vehicles-no-match-reset-de-${viewport.width}`, page)
    })

    test('WHEN the user searches "zzzz" on /sales-orders and resets THEN the search is cleared and the list returns', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openAs(page, 'ADMIN')
      await mockSalesOrders(page, [createMockSalesOrder({ id: 'so-1', order_number: 'SO-2026-0001' })])
      await new AutoCorePage(page, deSales.orders.list.title).navigate('/sales-orders?search=zzzz')

      await expect(page.getByText(NO_MATCH)).toBeVisible()
      await attach(testInfo, `sales-orders-no-match-de-${viewport.width}`, page)
      await page.getByRole('button', { name: RESET }).click()
      await expect(page.getByText('SO-2026-0001').first()).toBeVisible()
      await expect(page.getByText(NO_MATCH)).toHaveCount(0)
      await expect(page).not.toHaveURL(/[?&]search=/)
      expect(errors).toEqual([])
      await attach(testInfo, `sales-orders-reset-list-back-de-${viewport.width}`, page)
    })

    test('WHEN the user searches "zzzz" on /workshop/orders and resets THEN the search is cleared and the list returns', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openAs(page, 'ADMIN')
      await mockWorkshopOrders(page, [createMockWorkshopOrder({ id: 'wo-1', order_number: 'WO-2026-0001' })])
      await new AutoCorePage(page, deWorkshop.orders.list.title).navigate('/workshop/orders?search=zzzz')

      await expect(page.getByText(NO_MATCH)).toBeVisible()
      await expect(page.getByRole('button', { name: deWorkshop.orders.list.emptyAction })).toHaveCount(0)
      await attach(testInfo, `workshop-orders-no-match-de-${viewport.width}`, page)
      await page.getByRole('button', { name: RESET }).click()
      await expect(page.getByText('WO-2026-0001').first()).toBeVisible()
      await expect(page).not.toHaveURL(/[?&]search=/)
      expect(errors).toEqual([])
      await attach(testInfo, `workshop-orders-reset-list-back-de-${viewport.width}`, page)
    })

    test('WHEN a list has no data and the user may create THEN the create action opens the create flow', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openAs(page, 'ADMIN')
      await mockSalesOrders(page, [])
      await new AutoCorePage(page, deSales.orders.list.title).navigate('/sales-orders')

      await expect(page.getByText(deSales.orders.list.empty)).toBeVisible()
      await expect(page.getByText(deCommon.dataTable.noResults)).toHaveCount(0)
      await attach(testInfo, `sales-orders-empty-create-de-${viewport.width}`, page)
      await page.getByRole('link', { name: deSales.orders.list.emptyAction }).click()
      await expect(page).toHaveURL(/\/sales-orders\/new/)
      expect(errors).toEqual([])
    })

    test('WHEN /vehicles has no data and the user may create THEN the create action is shown', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openAs(page, 'ADMIN')
      await mockVehicles(page, [])
      await new AutoCorePage(page, '').navigate('/vehicles')

      await expect(page.getByText(deVehicles.list.empty)).toBeVisible()
      await page.getByRole('button', { name: deVehicles.list.emptyAction }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      expect(errors).toEqual([])
      await attach(testInfo, `vehicles-empty-create-de-${viewport.width}`, page)
    })

    test('WHEN a role without create permission sees an empty /sales-orders THEN no create action is offered', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openAs(page, 'ACCOUNTING')
      await mockSalesOrders(page, [])
      await new AutoCorePage(page, deSales.orders.list.title).navigate('/sales-orders')

      await expect(page.getByText(deSales.orders.list.empty)).toBeVisible()
      await expect(page.getByRole('link', { name: deSales.orders.list.emptyAction })).toHaveCount(0)
      await expect(page.getByRole('link', { name: deSales.orders.list.newOrder })).toHaveCount(0)
      expect(errors).toEqual([])
      await attach(testInfo, `sales-orders-empty-no-create-accounting-de-${viewport.width}`, page)
    })

    test('WHEN /workshop/loaner-vehicles is empty THEN exactly one empty message and a create action show', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openAs(page, 'ADMIN')
      await mockEmptyLoaner(page)
      await page.goto('/workshop/loaner-vehicles')

      await expect(page.getByText(deWorkshop.loaner.empty)).toBeVisible()
      // AUT-2522: no second (availability) section next to the table's empty state.
      await expect(page.getByRole('heading', { name: 'Verfügbarkeit' })).toHaveCount(0)
      await expect(page.getByText(deCommon.dataTable.noResults)).toHaveCount(0)
      await expect(page.getByRole('button', { name: deWorkshop.loaner.emptyAction })).toBeVisible()
      expect(errors).toEqual([])
      await attach(testInfo, `loaner-empty-single-message-de-${viewport.width}`, page)
    })

    test('WHEN the loaner fleet fails to load THEN no "no loaner vehicles" text and no create action show', async ({ page }, testInfo) => {
      await openAs(page, 'ADMIN')
      await mockEmptyLoaner(page, 500)
      await page.goto('/workshop/loaner-vehicles')

      await expect(page.getByRole('heading', { name: deWorkshop.loaner.title })).toBeVisible()
      await expect(page.getByText(deWorkshop.loaner.empty)).toHaveCount(0)
      await expect(page.getByRole('button', { name: deWorkshop.loaner.emptyAction })).toHaveCount(0)
      await attach(testInfo, `loaner-fleet-error-no-empty-de-${viewport.width}`, page)
    })

    test('WHEN a role without create permission opens an empty loaner page THEN the message shows without create action', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openAs(page, 'ACCOUNTING')
      await mockEmptyLoaner(page)
      await page.goto('/workshop/loaner-vehicles')

      await expect(page.getByText(deWorkshop.loaner.empty)).toBeVisible()
      await expect(page.getByRole('button', { name: deWorkshop.loaner.emptyAction })).toHaveCount(0)
      await expect(page.getByRole('button', { name: deWorkshop.loaner.addVehicle })).toHaveCount(0)
      expect(errors).toEqual([])
      await attach(testInfo, `loaner-empty-no-create-accounting-de-${viewport.width}`, page)
    })
  })
}
