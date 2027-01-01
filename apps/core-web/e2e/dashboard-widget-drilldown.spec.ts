import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockInventoryItem, createMockListResponse } from './utils/mock-factories'
import { e2eActiveScopeContextDigest } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { mockSetupDone } from './utils/tenant-setup-mock'

// AUT-2847: a donut segment opens exactly its rows, with a visible and removable filter.
const PARTS = [
  ...[1, 2, 3, 4].map((n) => createMockInventoryItem({ id: `p-${n}`, sku: `POR-${n}`, name: `Porsche Teil ${n}`, brand: 'Porsche' })),
  ...[1, 2, 3].map((n) => createMockInventoryItem({ id: `b-${n}`, sku: `BOS-${n}`, name: `Bosch Teil ${n}`, brand: 'Bosch' })),
]

const BRAND_DONUT = {
  id: 'w1',
  name: 'Lager nach Marke',
  sourceKey: 'inventory',
  sourceLabel: 'Lager',
  href: '/inventory',
  displayType: 'donut',
  groupByField: 'brand',
  createdAt: '2026-12-05T20:57:24.194Z',
}

async function openDashboard(page: Page) {
  await mockSetupDone(page)
  const errors = trackErrors(page)
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) => route.fulfill(json({ data: [BRAND_DONUT] })))
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill(json(null)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill(json(null)))
  await mockCursorList(page, {
    path: '/api/inventory',
    rows: PARTS,
    filterRows: (rows, params) => {
      const brand = params.get('brand')
      return brand ? rows.filter((row) => row.brand === brand) : rows
    },
  })
  // The other dashboard tiles and the parts list shell call these endpoints; answer them so the flow has no unrelated network errors.
  const empty = json(createMockListResponse([]))
  for (const path of ['/api/customers', '/api/vehicles', '/api/workshop/orders', '/api/vehicles/pickerl-due', '/api/inventory/price-operations']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(empty))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) => route.fulfill(json({ count: 0, isCapped: false, scopeContextDigest: e2eActiveScopeContextDigest(page) })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/gewaehrleistung-due'), (route) => route.fulfill(empty))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  // The pointer still rests where the donut segment was, so the opened list prefetches the part row under it.
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/inventory\/[pb]-\d(\?.*)?$/), (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()
    return route.fulfill(json(PARTS.find((part) => part.id === id)))
  })
  await page.goto('/dashboard')
  await page.waitForLoadState('networkidle')
  return errors
}

test.describe('AUT-2847 donut segment opens the filtered list', () => {
  test('brand segment shows only its parts, with a removable brand filter', async ({ page }, testInfo) => {
    const errors = await openDashboard(page)
    // Segment order follows the fetched rows: Porsche (4) comes first.
    await page.getByTestId('widget-donut-slice').first().click()
    await expect(page).toHaveURL(/\/inventory\?.*filter_brand=Porsche/)
    await expect(page.getByText('Porsche Teil 4')).toBeVisible()
    await expect(page.getByText('Bosch Teil 1')).toHaveCount(0)
    await expect(page.getByTestId('inventory-brand-filter-chip')).toContainText('Porsche')
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-donut-brand-segment-filtered-parts-de', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

    await page.getByTestId('inventory-brand-filter-chip').click()
    await expect(page).not.toHaveURL(/filter_brand/)
    await expect(page.getByText('Bosch Teil 1')).toBeVisible()
    await expect(page.getByTestId('inventory-brand-filter-chip')).toHaveCount(0)
    await testInfo.attach('inventory-brand-filter-removed-de', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('brand filter chip fits a 375px screen', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await openDashboard(page)
    await page.getByTestId('widget-donut-slice').first().click()
    const chip = page.getByTestId('inventory-brand-filter-chip')
    await expect(chip).toBeVisible()
    const box = await chip.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('dashboard-donut-brand-chip-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
