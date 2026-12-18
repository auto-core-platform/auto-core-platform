import { test, expect } from '@playwright/test'
import reportsDe from '../../../locales/de/reports.json' with { type: 'json' }
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'

/** AUT-2592: Leistungsgrad and Erlös/Std. gestempelt show "—" with a hint under 1 h clocked time. */
const thin = {
  available_hours: '8.00', attended_hours: '0.03', clocked_hours: '0.03', sold_hours: '3.40',
  labor_net_revenue: '355.58', parts_net_revenue: '0.00', fees_net_revenue: '0.00', utilisation_percent: '0.38',
  presence_utilisation_percent: '100.00', productivity_percent: null, missing_attendance_days: 0, closed_orders: 1,
  average_net_revenue_per_order: '355.58', effective_hourly_rate: '104.58', revenue_per_clocked_hour: null,
}
const meta = { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_orders: [], groupBy: 'mechanic' }
const report = {
  data: [kpiRow('m1', 'Mechaniker Eins', thin)], totals: kpiRow('total', null, thin), meta,
  parts_turnover: kpiEmptyTurnover, open_labor_entries: [],
}

for (const width of [375, 1280]) {
  test(`WHEN clocked time is 0,03 h THEN Leistungsgrad shows — with a hint and no outlier (${width}px)`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 900 })
    await openMockedKpiReport(page, report)

    const tile = page.getByTestId('kpi-tile-productivity')
    await expect(tile).toContainText('—')
    await tile.getByRole('button', { name: /Zu wenig gestempelte Zeit/ }).hover()
    await expect(page.getByRole('tooltip').first()).toContainText(reportsDe.workshopKpi.thinClocked)
    await expect(page.getByText(/\d{2}\.\d{3},\d{2} %/)).toHaveCount(0)
    await expect(page.getByText(reportsDe.workshopKpi.pageDescription)).toBeVisible()
    expect(reportsDe.workshopKpi.pageDescription).not.toContain('Lagerumschlag')
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach(`aut2592-kpi-thin-clocked-dash-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
