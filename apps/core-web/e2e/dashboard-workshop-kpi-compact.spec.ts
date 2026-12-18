import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { collectBrowserErrors, kpiReport, mockWorkshopKpiApi } from './fixtures/workshop-kpi'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2455: the dashboard workshop card names the comparison period once and offers a next step for empty KPIs. "Today" is 06.12.2026. */

const STOCK_AGE = AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age')
const PERIOD = /Vormonat 1\.–5\./

async function openDashboard(page: Page, width: number, opts: { empty?: boolean; permissions?: string[] } = {}) {
  await page.setViewportSize({ width, height: 900 })
  if (opts.permissions) {
    await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), opts.permissions)
  }
  await mockWorkshopKpiApi(page, [])
  if (opts.empty) {
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/), (route) => {
      const q = new URL(route.request().url()).searchParams
      const report = kpiReport(q.get('from')!, q.get('to')!, q.get('groupBy') ?? 'mechanic')
      return route.fulfill({ json: { ...report, totals: { ...report.totals, utilisation_percent: '0.00', productivity_percent: null } } })
    })
  }
  await page.route(STOCK_AGE, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' } }) }),
  )
  await page.goto('/dashboard')
  const card = page.locator('div.rounded-xl').filter({ hasText: workshopDe.kpi.title }).last()
  await expect(card.getByText(workshopDe.kpi.soldHours)).toBeVisible()
  return card
}

for (const width of [375, 1280]) {
  test(`WHEN the card shows several KPIs THEN the comparison period appears once and values carry a short delta at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    const card = await openDashboard(page, width)

    await expect(card.getByText(PERIOD)).toHaveCount(1)
    await expect(card.getByText(/^vs\. /)).toHaveCount(5)
    await expect(card.getByTestId('kpi-next-step')).toHaveCount(0)
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach(`dashboard-kpi-compact-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test(`WHEN Leistungsgrad and Auslastung are empty THEN one next-step link shows at ${width}px`, async ({ page }, testInfo) => {
    const card = await openDashboard(page, width, { empty: true })

    const link = card.getByTestId('kpi-next-step')
    await expect(link).toHaveCount(1)
    await expect(link).toHaveText('Zeit erfassen')
    await expect(link).toHaveAttribute('href', '/hr/clock')
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(width < 640 ? 44 : 20)
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach(`dashboard-kpi-next-step-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN the role cannot open the target THEN the empty card shows no next-step link', async ({ page }, testInfo) => {
  const card = await openDashboard(page, 375, { empty: true, permissions: ['report.workshop_kpi.read', 'workshop.order.read'] })

  await expect(card.getByText(PERIOD)).toHaveCount(1)
  await expect(card.getByTestId('kpi-next-step')).toHaveCount(0)
  await card.scrollIntoViewIfNeeded()
  await testInfo.attach('dashboard-kpi-no-next-step-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
