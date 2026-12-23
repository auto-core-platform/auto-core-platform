import { test, expect } from '@playwright/test'
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'

/** AUT-1980: effective hourly rate (labor net / invoiced hours) and revenue per clocked hour. */
const rates = { effective_hourly_rate: '128.00', revenue_per_clocked_hour: '7.47' }
const noRates = { effective_hourly_rate: null, revenue_per_clocked_hour: null }
const mechanic = kpiRow('m1', 'Florian Brandl', { clocked_hours: '60.00', sold_hours: '3.50', labor_net_revenue: '448.00', fees_net_revenue: '0.00', ...rates })
const idle = kpiRow('m2', 'Ohne Stunden', { clocked_hours: '0.00', presence_utilisation_percent: '0.00', sold_hours: '0.00', labor_net_revenue: '0.00', fees_net_revenue: '0.00', ...noRates })
const totals = kpiRow('total', null, { clocked_hours: '60.00', sold_hours: '3.50', labor_net_revenue: '448.00', fees_net_revenue: '0.00', ...rates })

const reportOf = (data: unknown[]) => ({
  data, totals,
  meta: { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_orders: [], groupBy: 'mechanic' },
  parts_turnover: kpiEmptyTurnover,
})

for (const width of [1280, 375]) {
  test.describe(`AUT-1980 hourly rates (${width}px)`, () => {
    test('WHEN a mechanic has invoiced and clocked hours THEN both rates show per row and in the total', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await page.setViewportSize({ width, height: 900 })
      await openMockedKpiReport(page, reportOf([mechanic]))

      const wide = width >= 1280
      const row = wide ? page.getByRole('row', { name: /Florian Brandl/ }) : page.getByTestId('kpi-mechanic-card').filter({ hasText: 'Florian Brandl' })
      await expect(row).toContainText(/€\s128,00/)
      await expect(row).toContainText(/€\s7,47/)
      if (wide) await expect(page.getByRole('row', { name: /Summe Zeitraum/ })).toContainText(/€\s128,00/)
      await expect(page.getByTestId('kpi-rate-hint')).toBeVisible()
      await row.getByText(/€\s7,47/).scrollIntoViewIfNeeded()
      await page.waitForLoadState('networkidle')
      expect(errors, 'no console, page or API errors').toEqual([])
      await testInfo.attach(`aut1980-hourly-rates-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test('WHEN a mechanic has 0 hours THEN the rates show the placeholder, not NaN', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await page.setViewportSize({ width, height: 900 })
      await openMockedKpiReport(page, reportOf([mechanic, idle]))

      const row = width >= 1280 ? page.getByRole('row', { name: /Ohne Stunden/ }) : page.getByTestId('kpi-mechanic-card').filter({ hasText: 'Ohne Stunden' })
      await expect(row).toBeVisible()
      await expect(row).not.toContainText(/NaN|Infinity/)
      const placeholderCells = width >= 1280 ? row.getByRole('cell').filter({ hasText: /^—$/ }) : row.locator('dd').filter({ hasText: /^—$/ })
      await expect(placeholderCells).toHaveCount(2)
      await placeholderCells.last().scrollIntoViewIfNeeded()
      await page.waitForLoadState('networkidle')
      expect(errors, 'no console, page or API errors').toEqual([])
      await testInfo.attach(`aut1980-hourly-rates-zero-hours-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  })
}
// burn-in proof
