import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1979: the dashboard KPI card shows the traffic light against the site targets, or the note without targets. API mocked. */
const totals = (utilisation: string, productivity: string) => ({
  utilisation_percent: utilisation,
  productivity_percent: productivity,
  labor_net_revenue: '9000.00',
  sold_hours: '120.00',
  closed_orders: 10,
})

async function mockDashboard(page: Page, targets: { utilisationTargetPercent: string | null; productivityTargetPercent: string | null }) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) =>
    route.fulfill({ json: { totals: totals('44.12', '101.69'), data: [], meta: {} } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) =>
    route.fulfill({ json: { siteId: 'e2e-site-id', ...targets } }),
  )
}

function trackErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    if (/\/api\/reports\/workshop-kpi/.test(response.url()) && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

for (const [name, width] of [['375', 375], ['desktop', 1280]] as const) {
  test(`WHEN targets are set THEN the dashboard card marks the value under target at ${name}`, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width, height: 900 })
    await mockDashboard(page, { utilisationTargetPercent: '85.00', productivityTargetPercent: '100.00' })
    await page.goto('/dashboard')

    const light = page.getByTestId('kpi-target-utilisation')
    await expect(light).toHaveAttribute('data-state', 'below')
    await expect(light).toContainText('Unter Ziel · −40,9 Prozentpunkte')
    await expect(page.getByTestId('kpi-target-productivity')).toHaveAttribute('data-state', 'met')
    await expect(page.getByTestId('kpi-target-missing')).toHaveCount(0)
    await light.scrollIntoViewIfNeeded()
    expect(errors).toEqual([])
    await testInfo.attach(`dashboard-kpi-target-below-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' })
  })

  test(`WHEN no target is set THEN the dashboard card shows the note with the link at ${name}`, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width, height: 900 })
    await mockDashboard(page, { utilisationTargetPercent: null, productivityTargetPercent: null })
    await page.goto('/dashboard')

    const hint = page.getByTestId('kpi-target-missing')
    await expect(hint).toContainText('Kein Ziel hinterlegt.')
    await expect(hint.getByRole('link', { name: 'Ziel festlegen' })).toHaveAttribute('href', '/settings/labor?siteId=e2e-site-id#kpi-targets')
    await expect(page.getByTestId('kpi-target-utilisation')).toHaveCount(0)
    await hint.scrollIntoViewIfNeeded()
    expect(errors).toEqual([])
    await testInfo.attach(`dashboard-kpi-target-missing-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
