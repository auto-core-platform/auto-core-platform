import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, kpiSite } from './helpers/workshop-kpi-mock'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'

/** AUT-1988: per-employee figures need report.workshop_kpi.mechanic.read; SALES holds only the totals right. */
const totals = kpiRow('total', null)
const meta = { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_mechanics: [], unassigned_orders: [] }
const monthReport = { data: [kpiRow('2026-12', null, { period: '2026-12' })], totals, meta: { ...meta, groupBy: 'month' }, parts_turnover: kpiEmptyTurnover, open_labor_entries: [] }
const mechanicReport = { data: [kpiRow('m1', 'Florian Brandl'), totals], totals, meta: { ...meta, groupBy: 'mechanic' }, parts_turnover: kpiEmptyTurnover, open_labor_entries: [] }

async function openReport(page: import('@playwright/test').Page, permissions: string[] | null) {
  const paths: string[] = []
  if (permissions) await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), permissions)
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [kpiSite] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill({ json: { siteId: 'site-1', utilisationTargetPercent: null, productivityTargetPercent: null } }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/), (route) => {
    const url = new URL(route.request().url())
    paths.push(url.pathname)
    return route.fulfill({ json: url.pathname.endsWith('/mechanics') ? mechanicReport : monthReport })
  })
  await new AutoCorePage(page, '').navigate('/workshop/reports/kpis?groupBy=mechanic')
  return paths
}

for (const width of [375, 1280]) {
  test(`WHEN SALES holds only the totals right THEN the report shows month rows without employee names at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 812 })
    const paths = await openReport(page, ['report.workshop_kpi.read'])

    await expect(page.getByText('Auslastung').first()).toBeVisible()
    await expect(page.getByText('Florian Brandl')).toHaveCount(0)
    await page.getByLabel('Gruppierung').click()
    await expect(page.getByRole('option', { name: 'Mechaniker' })).toHaveCount(0)
    await expect(page.getByRole('option', { name: 'Monat' })).toBeVisible()
    await page.keyboard.press('Escape')
    expect(paths.every((path) => path === '/api/reports/workshop-kpis')).toBe(true)
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach(`kpi-sales-totals-only-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN ADMIN holds the per-employee right THEN the report lists mechanics from the mechanics route', async ({ page }, testInfo) => {
  const errors = collectFlowErrors(page)
  await page.setViewportSize({ width: 1280, height: 812 })
  const paths = await openReport(page, null)

  await expect(page.getByRole('row', { name: /Florian Brandl/ })).toBeVisible()
  expect(paths.every((path) => path === '/api/reports/workshop-kpis/mechanics')).toBe(true)
  expect(errors, 'no console, page or API errors').toEqual([])
  await testInfo.attach('kpi-admin-mechanic-rows-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
