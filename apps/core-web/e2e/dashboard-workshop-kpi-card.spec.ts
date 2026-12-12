import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2240: the dashboard workshop card shows labour revenue, billed hours and billed orders. All API calls are mocked. */

const WORKSHOP_KPIS = AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis')
const STOCK_AGE = AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age')

const totals = (over: Record<string, unknown>) => ({
  available_hours: '552.50', clocked_hours: '84.92', sold_hours: '92.20', labor_net_revenue: '11801.60', parts_net_revenue: '320.00',
  utilisation_percent: '15.37', productivity_percent: '108.58', closed_orders: 8, average_net_revenue_per_order: '1515.20', ...over,
})

for (const width of [390, 768]) {
  test(`dashboard workshop card shows revenue, hours and orders without overflow at ${width}px`, async ({ page }, testInfo) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.setViewportSize({ width, height: 900 })
    await page.route(STOCK_AGE, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' } }) }),
    )
    await page.route(WORKSHOP_KPIS, (route) => {
      const month = new URL(route.request().url()).searchParams.get('from') ?? ''
      const now = new Date()
      const currentFrom = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
      const body = month === currentFrom
        ? totals({})
        : totals({ labor_net_revenue: '58342.40', sold_hours: '455.80', closed_orders: 27, utilisation_percent: '83.1', productivity_percent: '102.5' })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ totals: body, rows: [] }) })
    })

    await page.goto('/dashboard')

    const card = page.locator('div.rounded-xl').filter({ hasText: workshopDe.kpi.title }).last()
    await expect(card.getByText(workshopDe.kpi.laborRevenue)).toBeVisible()
    await expect(card.getByText(/11\.801,60/)).toBeVisible()
    await expect(card.getByText(/58\.342,40/)).toBeVisible()
    await expect(card.getByText(workshopDe.kpi.soldHours)).toBeVisible()
    await expect(card.getByText(workshopDe.kpi.closedOrders)).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach(`dashboard-workshop-kpi-revenue-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}
