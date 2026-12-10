import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1980: effective hourly rate (labor net / invoiced hours) and revenue per clocked hour. */
const SITE = { id: 'site-main', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }
const base = {
  period: '2026-11-07–2026-12-06', mechanic_inactive: false, available_hours: '160.00', parts_net_revenue: '0.00',
  utilisation_percent: '37.50', productivity_percent: '5.83', closed_orders: 1, average_net_revenue_per_order: '448.00',
  open_labor_entry_count: 0,
}
const mechanic = {
  ...base, key: 'm1', mechanic_id: 'm1', mechanic_name: 'Florian Brandl', clocked_hours: '60.00', sold_hours: '3.50',
  labor_net_revenue: '448.00', effective_hourly_rate: '128.00', revenue_per_clocked_hour: '7.47',
}
const idle = {
  ...base, key: 'm2', mechanic_id: 'm2', mechanic_name: 'Ohne Stunden', clocked_hours: '0.00', sold_hours: '0.00',
  labor_net_revenue: '0.00', effective_hourly_rate: null, revenue_per_clocked_hour: null,
}
const totals = {
  ...base, key: 'total', mechanic_id: null, mechanic_name: null, clocked_hours: '60.00', sold_hours: '3.50',
  labor_net_revenue: '448.00', effective_hourly_rate: '128.00', revenue_per_clocked_hour: '7.47',
}

async function mockApi(page: Page, data: unknown[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) =>
    route.fulfill({
      json: {
        data, totals,
        meta: { from: '2026-11-07', to: '2026-12-06', effective_to: '2026-12-06', timezone: 'Europe/Vienna', groupBy: 'mechanic', unassigned_mechanic_count: 0 },
        parts_turnover: { issued_cost: '0.00', average_stock_value: '0.00', turnover: null, unvalued_stock_item_count: 0, slow_movers: [] },
      },
    }),
  )
}

for (const width of [1280, 375]) {
  test.describe(`AUT-1980 hourly rates (${width}px)`, () => {
    test('WHEN a mechanic has invoiced and clocked hours THEN both rates show per row and in the total', async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await mockApi(page, [mechanic])
      await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

      const row = page.getByRole('row', { name: /Florian Brandl/ })
      await expect(row).toContainText(/€\s128,00/)
      await expect(row).toContainText(/€\s7,47/)
      await expect(page.getByRole('row', { name: /Gesamt/ })).toContainText(/€\s128,00/)
      await expect(page.getByTestId('kpi-rate-hint')).toBeVisible()
      await row.getByText(/€\s7,47/).scrollIntoViewIfNeeded()
      await testInfo.attach(`aut1980-hourly-rates-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test('WHEN a mechanic has 0 hours THEN the rates show the placeholder, not NaN', async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await mockApi(page, [mechanic, idle])
      await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

      const row = page.getByRole('row', { name: /Ohne Stunden/ })
      await expect(row).toBeVisible()
      await expect(row).not.toContainText(/NaN|Infinity/)
      await row.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut1980-hourly-rates-zero-hours-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  })
}
