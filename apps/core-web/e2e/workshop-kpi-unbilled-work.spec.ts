import { test, expect, type Page } from '@playwright/test'
import reportsDe from '../../../locales/de/reports.json' with { type: 'json' }
import { e2eCappedCountBody, e2eCursorPageBody } from './utils/cursor-list-mock'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1983: finished but not yet invoiced work is visible on the workshop KPI report. */
const SITE = { id: 'e2e-site-id', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }
const row = {
  key: 'total', period: 'x', mechanic_id: null, mechanic_name: null, available_hours: '102.00', clocked_hours: '84.92',
  sold_hours: '80.00', labor_net_revenue: '1000.00', parts_net_revenue: '100.00', utilisation_percent: '83.30',
  productivity_percent: '94.20', closed_orders: 3, average_net_revenue_per_order: '366.67', open_labor_entry_count: 0,
}

const OTHER_SITE = { ...SITE, id: 'site-other', code: 'GRAZ', name: 'Graz' }

/** Collects console errors, page errors and failed API responses of the flow. */
function watchProblems(page: Page): string[] {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
  })
  return problems
}

async function mockApi(page: Page, unbilledWork: { order_count: number; labor_hours: string; estimated_net: string }) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/capped-count'), (route) => route.fulfill({ json: e2eCappedCountBody(0) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices'), (route) => route.fulfill({ json: e2eCursorPageBody([]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE, OTHER_SITE] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill({ json: { siteId: 'site-1', utilisationTargetPercent: null, productivityTargetPercent: null } }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/), (route) => {
    const q = new URL(route.request().url()).searchParams
    return route.fulfill({
      json: {
        data: [], totals: row,
        meta: { from: q.get('from'), to: q.get('to'), effective_to: q.get('to'), timezone: 'Europe/Vienna', groupBy: 'mechanic', unassigned_mechanic_count: 0 },
        parts_turnover: { issued_cost: '0.00', average_stock_value: '0.00', turnover: null, unvalued_stock_item_count: 0, slow_movers: [] },
        unbilled_work: unbilledWork,
      },
    })
  })
}

test.describe('AUT-1983: finished, not invoiced work on the workshop KPI report', () => {
  test('WHEN a completed order has no invoice THEN count, hours and net estimate show with a link to the backlog (375px)', async ({ page }, testInfo) => {
    const problems = watchProblems(page)
    await page.setViewportSize({ width: 375, height: 800 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/billable-orders'), (route) =>
      route.fulfill({
        json: {
          total: 1, sales_order_total: 0, workshop_order_total: 1, sales_orders: [],
          workshop_orders: [{ id: 'wo-5', order_number: 'WO-2026-0005', customer_name: 'Muster GmbH', completed_at: '2026-12-05T10:00:00.000Z' }],
        },
      }),
    )
    await mockApi(page, { order_count: 1, labor_hours: '0.90', estimated_net: '115.00' })
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    const card = page.getByTestId('kpi-unbilled-work')
    await expect(card.getByTestId('kpi-unbilled-work-summary')).toContainText('1 Auftrag · 0,90 h')
    const link = card.getByRole('link', { name: reportsDe.workshopKpi.unbilledWork.link })
    await expect(link).toHaveAttribute('href', '/sales/invoices?view=backlog')
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach('aut1983-unbilled-work-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await link.click()
    await expect(page).toHaveURL(/\/sales\/invoices\?view=backlog/)
    await expect(page.getByTestId('invoice-tab-backlog')).toHaveAttribute('data-state', 'active')
    const backlog = page.getByTestId('invoice-backlog')
    await expect(backlog).toContainText('WO-2026-0005')
    await backlog.scrollIntoViewIfNeeded()
    await testInfo.attach('aut1983-unbilled-work-backlog-target-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN nothing is waiting for an invoice THEN the empty text shows (375px)', async ({ page }, testInfo) => {
    const problems = watchProblems(page)
    await page.setViewportSize({ width: 375, height: 800 })
    await mockApi(page, { order_count: 0, labor_hours: '0.00', estimated_net: '0.00' })
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    const card = page.getByTestId('kpi-unbilled-work')
    await expect(card.getByText(reportsDe.workshopKpi.unbilledWork.empty)).toBeVisible()
    await expect(card.getByRole('link')).toHaveCount(0)
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach('aut1983-unbilled-work-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN the report site is not the active site THEN the count shows without a link to the active site backlog (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockApi(page, { order_count: 2, labor_hours: '1.50', estimated_net: '200.00' })
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await page.locator('#workshop-report-site').click()
    await page.getByRole('option', { name: 'Graz' }).click()

    const card = page.getByTestId('kpi-unbilled-work')
    await expect(card.getByTestId('kpi-unbilled-work-summary')).toContainText('2 Aufträge · 1,50 h')
    await expect(card.getByRole('link')).toHaveCount(0)
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach('aut1983-unbilled-work-other-site-no-link-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
