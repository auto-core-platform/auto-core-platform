import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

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
      utilisation_percent: null,
    }),
  ],
  totals: kpiRow('total', null, { available_hours: '170.00' }),
  meta: { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, groupBy: 'mechanic' },
  parts_turnover: {
    issued_cost: '0.00',
    average_stock_value: '0.00',
    turnover: null,
    unvalued_stock_item_count: 0,
    slow_movers: [],
  },
}

for (const width of [375, 1280]) {
  test(`WHEN the KPI report lists an inactive mechanic with bookings THEN only that row carries the inaktiv badge at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [site] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill({ json: report }))
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    const inactiveRow = page.getByRole('row', { name: /Alfred Ausgeschieden/ })
    await expect(inactiveRow).toContainText('inaktiv')
    await expect(page.getByRole('row', { name: /Florian Brandl/ })).not.toContainText('inaktiv')
    await testInfo.attach(`kpi-inactive-mechanic-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
