import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { mockScopeContextHandshake } from '../utils/cursor-list-mock'

export const kpiSite = { id: 'site-1', code: 'WIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' }

export const kpiRow = (key: string, name: string | null, over: Record<string, unknown> = {}) => ({
  key,
  mechanic_id: name ? key : null,
  mechanic_name: name,
  mechanic_inactive: false,
  period: '2026-11-07 – 2026-12-06',
  available_hours: '170.00',
  attended_hours: '150.00',
  clocked_hours: '118.00',
  sold_hours: '120.00',
  labor_net_revenue: '9000.00',
  parts_net_revenue: '3000.00',
  utilisation_percent: '69.41',
  productivity_percent: '101.69',
  presence_utilisation_percent: '78.67',
  missing_attendance_days: 0,
  closed_orders: 10,
  average_net_revenue_per_order: '1200.00',
  open_labor_entry_count: 0,
  ...over,
})

export const kpiEmptyTurnover = {
  issued_cost: '0.00',
  workshop_issued_cost: '0.00',
  counter_issued_cost: '0.00',
  average_stock_value: '0.00',
  turnover: null,
  unvalued_stock_item_count: 0,
  slow_movers: [],
}

export type KpiTargetsMock = { utilisationTargetPercent: string | null; productivityTargetPercent: string | null }

/** Mocks the shell handshake, the KPI report and the site's KPI targets (none by default), then opens the report page. */
export async function openMockedKpiReport(page: Page, report: unknown, status = 200, targets: KpiTargetsMock = { utilisationTargetPercent: null, productivityTargetPercent: null }): Promise<void> {
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [kpiSite] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill({ json: { siteId: kpiSite.id, ...targets } }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/), (route) =>
    status === 200 ? route.fulfill({ json: report }) : route.fulfill({ status, json: { message: 'boom' } }))
  await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
}
