import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'

/** Active site of the e2e session (`e2eAuthSession.activeSiteId`), so the report's site select shows its name. */
export const KPI_SITE = { id: 'e2e-site-id', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }

const TODAY = '2026-12-06'

/** Totals differ per month so a range mismatch between card and report is visible. */
const totalsFor = (from: string) => ({
  key: 'total', period: 'x', mechanic_id: null, mechanic_name: null, available_hours: '102.00', clocked_hours: '84.92',
  sold_hours: from.startsWith('2026-12') ? '92.20' : '455.80',
  labor_net_revenue: from.startsWith('2026-12') ? '11801.60' : '58342.40', parts_net_revenue: '100.00',
  utilisation_percent: from.startsWith('2026-12') ? '83.30' : '12.50',
  productivity_percent: from.startsWith('2026-12') ? '94.20' : '45.10',
  closed_orders: from.startsWith('2026-12') ? 8 : 27, average_net_revenue_per_order: '366.67', open_labor_entry_count: 0,
})

export const kpiReport = (from: string, to: string, groupBy: string) => ({
  data: [], totals: totalsFor(from),
  meta: { from, to, effective_to: to > TODAY ? TODAY : to, effective_at: `${TODAY}T08:00`, timezone: 'Europe/Vienna', groupBy, unassigned_mechanic_count: 0, unassigned_orders: [] },
  throughput: { periods: [], totals: { period: 'Gesamt', completed_orders: 0, avg_lead_time_hours: null, avg_ready_to_invoice_days: null }, longest_orders: [] },
  parts_turnover: { issued_cost: '0.00', workshop_issued_cost: '0.00', counter_issued_cost: '0.00', average_stock_value: '0.00', turnover: null, unvalued_stock_item_count: 0, slow_movers: [] },
})

/** Fixes "today" to 06.12.2026, mocks sites and the KPI endpoint and records every KPI request's query. */
export async function mockWorkshopKpiApi(page: Page, requests: URLSearchParams[]) {
  await page.clock.setFixedTime(new Date(`${TODAY}T08:00:00+01:00`))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [KPI_SITE] }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/), (route) => {
    const q = new URL(route.request().url()).searchParams
    requests.push(q)
    return route.fulfill({ json: kpiReport(q.get('from')!, q.get('to')!, q.get('groupBy') ?? 'mechanic') })
  })
}

/** Requests of the tested flow; other dashboard endpoints are not mocked and answer 502 without a backend. */
const FLOW_URL = /\/api\/(reports\/workshop-kpis|me\/sites)/

/** Collects page errors and failed or >=400 requests of the KPI/site endpoints (and console errors that are not network noise). */
export function collectBrowserErrors(page: Page): string[] {
  const errors: string[] = []
  const isNetworkNoise = (text: string) => text.startsWith('Failed to load resource')
  page.on('console', (message) => {
    const text = message.text()
    if (message.type() === 'error' && !isNetworkNoise(text)) errors.push(`console: ${text}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => {
    const url = request.url()
    if (FLOW_URL.test(url)) errors.push(`requestfailed: ${url}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && FLOW_URL.test(response.url())) errors.push(`${response.status()}: ${response.url()}`)
  })
  return errors
}
