import { test, expect, type Page } from '@playwright/test'
import reportsDe from '../../../locales/de/reports.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1983: finished but not yet invoiced work is visible on the workshop KPI report. */
const SITE = { id: 'site-main', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }
const row = {
  key: 'total', period: 'x', mechanic_id: null, mechanic_name: null, available_hours: '102.00', clocked_hours: '84.92',
  sold_hours: '80.00', labor_net_revenue: '1000.00', parts_net_revenue: '100.00', utilisation_percent: '83.30',
  productivity_percent: '94.20', closed_orders: 3, average_net_revenue_per_order: '366.67', open_labor_entry_count: 0,
}

async function mockApi(page: Page, unbilledWork: { order_count: number; labor_hours: string; estimated_net: string }) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => {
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
    await page.setViewportSize({ width: 375, height: 800 })
    await mockApi(page, { order_count: 1, labor_hours: '0.90', estimated_net: '115.00' })
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    const card = page.getByTestId('kpi-unbilled-work')
    await expect(card.getByTestId('kpi-unbilled-work-summary')).toContainText('1 Auftrag · 0,90 h')
    const link = card.getByRole('link', { name: reportsDe.workshopKpi.unbilledWork.link })
    await expect(link).toHaveAttribute('href', '/sales/invoices')
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach('aut1983-unbilled-work-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await link.click()
    await expect(page).toHaveURL(/\/sales\/invoices/)
  })

  test('WHEN nothing is waiting for an invoice THEN the empty text shows (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockApi(page, { order_count: 0, labor_hours: '0.00', estimated_net: '0.00' })
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    const card = page.getByTestId('kpi-unbilled-work')
    await expect(card.getByText(reportsDe.workshopKpi.unbilledWork.empty)).toBeVisible()
    await expect(card.getByRole('link')).toHaveCount(0)
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach('aut1983-unbilled-work-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
