import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'

/** AUT-1969: a mechanic who left shows only with real bookings, flagged "inaktiv", without target hours. */
const site = { id: 'site-1', code: 'WIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' }

const kpiRow = (key: string, name: string | null, over: Record<string, unknown> = {}) => ({
  key,
  mechanic_id: name ? key : null,
  mechanic_name: name,
  mechanic_inactive: false,
  period: '2026-11-07 – 2026-12-06',
  available_hours: '170.00',
  clocked_hours: '118.00',
  sold_hours: '120.00',
  labor_net_revenue: '9000.00',
  parts_net_revenue: '3000.00',
  utilisation_percent: '69.41',
  productivity_percent: '101.69',
  closed_orders: 10,
  average_net_revenue_per_order: '1200.00',
  open_labor_entry_count: 0,
  ...over,
})

const report = {
  data: [
    kpiRow('m1', 'Florian Brandl'),
    kpiRow('m2', 'Alfred Ausgeschieden', {
      mechanic_inactive: true,
      available_hours: '0.00',
      clocked_hours: '4.00',
      sold_hours: '0.00',
      labor_net_revenue: '0.00',
      parts_net_revenue: '0.00',
      utilisation_percent: null,
      productivity_percent: null,
      closed_orders: 0,
      average_net_revenue_per_order: null,
    }),
  ],
  totals: kpiRow('total', null, { available_hours: '170.00', clocked_hours: '122.00', utilisation_percent: '71.76' }),
  meta: { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, groupBy: 'mechanic' },
  parts_turnover: {
    issued_cost: '0.00',
    average_stock_value: '0.00',
    turnover: null,
    unvalued_stock_item_count: 0,
    slow_movers: [],
  },
}

/** Collects console errors, page errors and failed API responses of the flow. */
function collectFlowErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      errors.push(`http ${response.status()}: ${response.url()}`)
    }
  })
  return errors
}

for (const width of [375, 1280]) {
  test(`WHEN the KPI report lists an inactive mechanic with bookings THEN only that row carries the inaktiv badge at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 812 })
    await mockScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [site] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill({ json: report }))
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    const wide = width >= 1280
    const inactiveRow = wide ? page.getByRole('row', { name: /Alfred Ausgeschieden/ }) : page.getByTestId('kpi-mechanic-card').filter({ hasText: 'Alfred Ausgeschieden' })
    const activeRow = wide ? page.getByRole('row', { name: /Florian Brandl/ }) : page.getByTestId('kpi-mechanic-card').filter({ hasText: 'Florian Brandl' })
    await expect(inactiveRow).toContainText('inaktiv')
    await expect(activeRow).not.toContainText('inaktiv')
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach(`kpi-inactive-mechanic-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
