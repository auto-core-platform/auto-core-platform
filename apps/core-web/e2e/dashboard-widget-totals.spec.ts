import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockListResponse } from './utils/mock-factories'
import { e2eActiveScopeContextDigest } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { mockSetupDone } from './utils/tenant-setup-mock'

// AUT-2850: sums and diagrams cover every match, never one page of it.
const widget = (id: string, name: string, overrides: Record<string, unknown>) => ({
  id,
  name,
  sourceKey: 'invoices',
  sourceLabel: 'Rechnungen',
  href: '/sales/invoices',
  displayType: 'metric',
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

const SUM = widget('sum', 'Überfällige Rechnungen', {
  href: '/sales/invoices?filter_status=OVERDUE',
  metricCalculation: 'sum',
  metricField: 'outstanding_amount',
})
const DONUT = widget('donut', 'Rechnungen nach Status', { displayType: 'donut', groupByField: 'status' })
const PARTS_SUM = widget('parts', 'Lagerwert', {
  sourceKey: 'inventory',
  sourceLabel: 'Lager',
  href: '/inventory',
  metricCalculation: 'sum',
  metricField: 'price',
})

const group = (status: string, count: number) => ({ status, count, total_gross: '0.00', outstanding_amount: '0.00' })

const AGGREGATES: Record<string, object> = {
  OVERDUE: { count: 45, total_gross: '120000.00', outstanding_amount: '105224.16', groups: [group('ISSUED', 45)] },
  '': {
    count: 78,
    total_gross: '200000.00',
    outstanding_amount: '150000.00',
    groups: [group('DRAFT', 1), group('FINALIZED', 14), group('ISSUED', 60), group('PAID', 2), group('CANCELLED', 1)],
  },
}

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function openDashboard(page: Page, widgets: object[], options: { failTotals?: boolean; noMatches?: boolean } = {}) {
  await mockSetupDone(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) => route.fulfill(json({ data: widgets })))
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  for (const path of ['/api/reports/workshop-kpi-targets', '/api/reports/workshop-kpis']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(null)))
  }
  const empty = json(createMockListResponse([]))
  for (const path of ['/api/customers', '/api/vehicles', '/api/workshop/orders', '/api/vehicles/pickerl-due', '/api/vehicle-stock/gewaehrleistung-due']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(empty))
  }
  // The inventory list has one page of 100 of 250 parts.
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill(json(createMockListResponse(Array.from({ length: 100 }, (_, n) => ({ id: `p-${n}`, price: '10.00' })), 250))),
  )
  await mockCursorList(page, { path: '/api/sales/invoices', rows: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
    route.fulfill(json({ count: 0, isCapped: false, scopeContextDigest: e2eActiveScopeContextDigest(page) })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/aggregate'), (route) => {
    if (options.failTotals) return route.fulfill(json({ message: 'boom' }, 500))
    const status = new URL(route.request().url()).searchParams.get('status') ?? ''
    const totals = options.noMatches ? { count: 0, total_gross: '0.00', outstanding_amount: '0.00', groups: [] } : AGGREGATES[status]
    return route.fulfill(json({ ...totals, scopeContextDigest: e2eActiveScopeContextDigest(page) }))
  })
  await page.goto('/dashboard')
  await page.waitForLoadState('networkidle')
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

for (const [width, height] of [[1280, 800], [375, 800]] as const) {
  test.describe(`AUT-2850 dashboard totals at ${width}px`, () => {
    test.use({ viewport: { width, height } })

    test('the overdue sum and the status diagram cover all invoices', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openDashboard(page, [SUM, DONUT])
      await expect(page.getByText(/105\.224,16/)).toBeVisible()
      await expect(page.getByTestId('widget-donut-slice')).toHaveCount(5)
      await page.getByTestId('widget-donut-slice').nth(2).hover()
      await expect(page.getByTestId('widget-donut-tooltip')).toContainText('60')
      await expect(page.getByTestId('widget-partial-hint')).toHaveCount(0)
      expect(errors).toEqual([])
      await attach(page, testInfo, `dashboard-invoice-totals-de-${width}`)
    })

    test('a source without server totals shows no partial sum and says why', async ({ page }, testInfo) => {
      await openDashboard(page, [PARTS_SUM])
      await expect(page.getByTestId('widget-partial-withheld')).toHaveText('Keine Summe: nur 100 von 250 geladen')
      await expect(page.getByText(/1\.000/)).toHaveCount(0)
      const link = page.locator('.dashboard-widgets-grid').getByRole('link', { name: 'Alle anzeigen' })
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await attach(page, testInfo, `dashboard-partial-sum-withheld-de-${width}`)
    })
  })
}

test('AUT-2850 no matching invoice shows a zero sum and an empty diagram', async ({ page }, testInfo) => {
  await openDashboard(page, [SUM, DONUT], { noMatches: true })
  await expect(page.locator('.dashboard-widgets-grid').getByRole('button', { name: /€\s?0,00/ })).toBeVisible()
  await expect(page.getByText('Keine Daten für dieses Widget.')).toBeVisible()
  await attach(page, testInfo, 'dashboard-invoice-totals-empty-de-1280')
})

test('AUT-2850 failed totals show an error with retry, never a number', async ({ page }, testInfo) => {
  await openDashboard(page, [SUM], { failTotals: true })
  await expect(page.locator('.dashboard-widgets-grid').getByRole('button', { name: 'Erneut versuchen' })).toBeVisible()
  await expect(page.locator('.dashboard-widgets-grid')).not.toContainText('€')
  await attach(page, testInfo, 'dashboard-invoice-totals-error-de-1280')
})
