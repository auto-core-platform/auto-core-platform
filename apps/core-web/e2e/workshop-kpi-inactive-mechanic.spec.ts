import { test, expect } from '@playwright/test'
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'

/** AUT-1969: a mechanic who left shows only with real bookings, flagged "inaktiv", without target hours. */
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
  meta: { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_orders: [], groupBy: 'mechanic' },
  throughput: { periods: [], totals: { period: 'Gesamt', completed_orders: 0, avg_lead_time_hours: null, avg_ready_to_invoice_hours: null }, longest_orders: [] },
  parts_turnover: kpiEmptyTurnover,
}

for (const width of [375]) {
  test(`WHEN the KPI report lists an inactive mechanic with bookings THEN only that row carries the inaktiv badge at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 812 })
    await openMockedKpiReport(page, report)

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
