import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1978: the KPI report compares with the previous period / year. */
const SITE = { id: 'site-main', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }

const mechanicRow = (utilisation: string, sold: string) => ({
  key: 'm1', period: 'x', mechanic_id: 'm1', mechanic_name: 'Müller', mechanic_inactive: false, available_hours: '100.00',
  clocked_hours: '80.00', sold_hours: sold, labor_net_revenue: '1000.00', parts_net_revenue: '100.00',
  utilisation_percent: utilisation, productivity_percent: '90.00', closed_orders: 3, average_net_revenue_per_order: '100.00',
  open_labor_entry_count: 0,
})

const report = (from: string, to: string, utilisation: string, sold: string, empty = false) => ({
  data: empty ? [] : [mechanicRow(utilisation, sold)],
  totals: { ...mechanicRow(utilisation, sold), key: 'total', mechanic_id: null, mechanic_name: null },
  meta: { from, to, effective_to: to, timezone: 'Europe/Vienna', groupBy: 'mechanic', unassigned_mechanic_count: 0 },
  parts_turnover: { issued_cost: '0.00', average_stock_value: '0.00', turnover: null, unvalued_stock_item_count: 0, slow_movers: [] },
})

async function mockApi(page: Page, requests: URLSearchParams[], previousStatus = 200) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill({ json: { siteId: 'site-1', utilisationTargetPercent: null, productivityTargetPercent: null } }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/), (route) => {
    const q = new URL(route.request().url()).searchParams
    requests.push(q)
    const from = q.get('from')!
    if (from === '2026-11-01') return route.fulfill({ json: report(from, q.get('to')!, '83.30', '90.00') })
    if (previousStatus !== 200) return route.fulfill({ status: previousStatus, json: { message: 'boom' } })
    return route.fulfill({ json: report(from, q.get('to')!, '79.10', '80.00') })
  })
}

/** Console errors, page errors and failed KPI responses of the flow (unmocked shell calls are not part of it). */
function trackErrors(page: Page): string[] {
  const errors: string[] = []
  const isFlowUrl = (url: string) => url.includes('/api/reports/workshop-kpis')
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const isResourceNoise = message.text().startsWith('Failed to load resource') && !isFlowUrl(message.location().url)
    if (!isResourceNoise) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && isFlowUrl(response.url())) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

async function openNovember(page: Page) {
  await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
  await page.locator('#workshop-report-from').fill('01.11.2026')
  await page.locator('#workshop-report-to').fill('30.11.2026')
}

/** Only the delta shown at the current viewport (table at xl, cards below it). */
function visibleDelta(page: Page, testId: string) {
  return page.locator(`[data-testid="${testId}"]:visible`)
}

test.describe('AUT-1978: KPI report comparison', () => {
  test('WHEN November is shown THEN deltas vs October appear per mechanic and in total (375px)', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    await page.setViewportSize({ width: 375, height: 800 })
    const errors = trackErrors(page)
    await mockApi(page, requests)
    await openNovember(page)

    await expect(page.getByTestId('kpi-compare-range')).toContainText('01.10.2026')
    await expect(visibleDelta(page, 'kpi-delta-utilisation')).toHaveCount(2)
    await expect(visibleDelta(page, 'kpi-delta-utilisation').first()).toHaveText('▲ +4,2 Prozentpunkte')
    await expect(visibleDelta(page, 'kpi-delta-sold').first()).toHaveText('▲ +10,0 h')
    await expect(visibleDelta(page, 'kpi-delta-productivity').first()).toHaveText('= 0,0 Prozentpunkte')
    expect(requests.map((q) => `${q.get('from')}..${q.get('to')}`)).toContain('2026-10-01..2026-10-31')
    await expect(visibleDelta(page, 'kpi-delta-laborNet').first()).toHaveText(/^= €\s0,00$/)
    expect(errors).toEqual([])
    // Full page: range line, total tiles with deltas and the mechanic card with deltas in one image.
    await testInfo.attach('aut1978-compare-previous-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN comparison is Vorjahr THEN the request asks the same range one year earlier', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = trackErrors(page)
    await mockApi(page, requests)
    await openNovember(page)

    await test.step('comparison Vorjahr asks the same range one year earlier', async () => {
      await page.locator('#workshop-report-compare').click()
      await page.getByRole('option', { name: 'Vorjahr' }).click()

      await expect.poll(() => requests.map((q) => `${q.get('from')}..${q.get('to')}`)).toContain('2025-11-01..2025-11-30')
      await expect(visibleDelta(page, 'kpi-delta-utilisation').first()).toBeVisible()
      expect(errors).toEqual([])
      await testInfo.attach('aut1978-compare-year-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    })

    await test.step('comparison Aus hides all deltas and the compare range', async () => {
      await expect(visibleDelta(page, 'kpi-delta-utilisation').first()).toBeVisible()
      await page.locator('#workshop-report-compare').click()
      await page.getByRole('option', { name: 'Aus' }).click()

      await expect(visibleDelta(page, 'kpi-delta-utilisation')).toHaveCount(0)
      await expect(page.getByTestId('kpi-compare-range')).toHaveCount(0)
      expect(errors).toEqual([])
      await testInfo.attach('aut1978-compare-off-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })

  test('WHEN the comparison request fails THEN the report stays usable without deltas', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page, [], 500)
    await openNovember(page)

    await expect(page.getByText('Müller').locator('visible=true')).toBeVisible()
    await expect(page.getByTestId('dashboard-card-error')).toContainText('Vergleich konnte nicht geladen werden')
    await expect(page.getByTestId('kpi-compare-range')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible()
    await expect(visibleDelta(page, 'kpi-delta-utilisation')).toHaveCount(0)
    await testInfo.attach('aut1978-compare-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
