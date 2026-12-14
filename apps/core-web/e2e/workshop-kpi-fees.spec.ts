import { test, expect, type Page } from '@playwright/test'
import deReports from '../../../locales/de/reports.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1973: fees (coolant, small material) are their own KPI column, not part of "Teile netto". */
const SITE = { id: 'site-main', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }
const row = {
  key: 'total', period: '2026-12', mechanic_id: null, mechanic_name: null, mechanic_inactive: false,
  available_hours: '102.00', clocked_hours: '84.92', sold_hours: '3.50', labor_net_revenue: '350.00',
  parts_net_revenue: '289.00', fees_net_revenue: '31.00', utilisation_percent: '3.40',
  productivity_percent: '4.10', closed_orders: 1, average_net_revenue_per_order: '670.00', open_labor_entry_count: 0,
}
const report = {
  data: [{ ...row, key: 'm1', mechanic_id: 'm1', mechanic_name: 'Grok Bot' }],
  totals: row,
  meta: { from: '2026-12-01', to: '2026-12-06', effective_to: '2026-12-06', timezone: 'Europe/Vienna', groupBy: 'mechanic', unassigned_mechanic_count: 0 },
  parts_turnover: { issued_cost: '0.00', average_stock_value: '0.00', turnover: null, unvalued_stock_item_count: 0, slow_movers: [] },
}

/** Collects console errors, page errors and failed or >=400 responses of the tested flow. */
function collectBrowserErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => errors.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()}: ${response.url()}`)
  })
  return errors
}

async function openReport(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 })
  await page.clock.setFixedTime(new Date('2026-12-06T08:00:00+01:00'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill({ json: { siteId: 'site-1', utilisationTargetPercent: null, productivityTargetPercent: null } }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/), (route) => route.fulfill({ json: report }))
  await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
}

test.describe('AUT-1973: workshop KPI fees column', () => {
  for (const width of [375, 1280]) {
    test(`WHEN the report has fee revenue THEN fees show next to labor and parts (${width}px)`, async ({ page }, testInfo) => {
      const browserErrors = collectBrowserErrors(page)
      await openReport(page, width)

      const columns = deReports.workshopKpi.laborPerformance.columns
      // Below xl the report is a card list, from xl on a table; both show labor, parts and fees.
      const total = width < 1280
        ? page.getByTestId('kpi-mechanic-card').last()
        : page.getByRole('row').filter({ hasText: '350,00' }).last()
      if (width < 1280) await expect(total).toContainText(columns.feesNet)
      await expect(total).toContainText('350,00')
      await expect(total).toContainText('289,00')
      await expect(total).toContainText('31,00')
      if (width >= 1280) await expect(page.getByRole('columnheader', { name: columns.feesNet })).toBeVisible()
      await total.scrollIntoViewIfNeeded()
      expect(browserErrors).toEqual([])
      await testInfo.attach(`aut1973-kpi-fees-column-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }
})
