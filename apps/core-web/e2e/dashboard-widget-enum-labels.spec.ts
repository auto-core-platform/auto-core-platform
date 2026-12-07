import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { e2eActiveScopeContextDigest, mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

const ORDERS = [
  { id: 'o1', order_number: 'WO-2026-0001', status: 'INTAKE', customer: { last_name: 'Huber' } },
  { id: 'o2', order_number: 'WO-2026-0002', status: 'INTAKE', customer: { last_name: 'Gruber' } },
  { id: 'o3', order_number: 'WO-2026-0003', status: 'IN_PROGRESS', customer: { last_name: 'Maier' } },
]

const WIDGETS = [
  { id: 'a1', name: 'Liste', sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'list', createdAt: '2026-12-05T20:57:26.528Z' },
  { id: 'a2', name: 'Donut', sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'donut', groupByField: 'status', createdAt: '2026-12-05T20:57:24.194Z' },
]

function ordersResponse(page: Page) {
  const list = createMockListResponse(ORDERS)
  return {
    ...list,
    meta: { ...list.meta, nextCursor: null, hasNextPage: false, scopeContextDigest: e2eActiveScopeContextDigest(page) },
  }
}

async function openDashboardWithOrders(page: Page) {
  const errors = trackErrors(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: WIDGETS }) }),
  )
  // The other dashboard tiles and the shell call these endpoints; answer them so the flow has no unrelated network errors.
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) => route.fulfill(json(createMockListResponse([]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill(json(null)))
  // The onboarding checklist asks each list for one row (AUT-1259); an empty tenant keeps the card, which is not under test here.
  for (const path of ['/api/customers', '/api/vehicles', '/api/inventory']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(createMockListResponse([]))))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
    route.fulfill(json({ count: 3, isCapped: false, scopeContextDigest: e2eActiveScopeContextDigest(page) })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ordersResponse(page)) }),
  )
  await page.goto('/dashboard')
  await page.waitForLoadState('networkidle')
  return errors
}

test.describe('AUT-1254 dashboard widgets show status labels, not codes', () => {
  test('list and donut legend show "Annahme" instead of INTAKE (DE, desktop)', async ({ page }, testInfo) => {
    const errors = await openDashboardWithOrders(page)
    await expect(page.getByText('WO-2026-0001 · Huber · Annahme')).toBeVisible()
    await expect(page.getByText('INTAKE')).toHaveCount(0)
    const legend = page.locator('.recharts-legend-item-text', { hasText: 'Annahme' })
    await expect(legend).toBeVisible()
    await legend.scrollIntoViewIfNeeded()
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-status-labels-de-desktop', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('shows labels without horizontal overflow at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = await openDashboardWithOrders(page)
    await expect(page.getByText('WO-2026-0001 · Huber · Annahme')).toBeVisible()
    await expect(page.getByText('INTAKE')).toHaveCount(0)
    await expect(page.locator('.recharts-legend-item-text', { hasText: 'Annahme' })).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-status-labels-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('clicking a donut segment still filters the list with the status code', async ({ page }, testInfo) => {
    const errors = await openDashboardWithOrders(page)
    await page.locator('.recharts-pie-sector').first().click()
    await expect(page).toHaveURL(/\/workshop\/orders\?.*filter_status=INTAKE/)
    await expect(page.getByText('WO-2026-0001')).toBeVisible()
    await expect(page.getByText('WO-2026-0002')).toBeVisible()
    await expect(page.getByText('Annahme').first()).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-donut-click-filtered-list', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
