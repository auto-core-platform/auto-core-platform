import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'
import { mockCursorList } from './utils/cursor-list-mock'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { mockVehicleStockReports } from './utils/vehicle-stock-reports-mocks'
import deAgent from '../../../locales/de/agent.json' with { type: 'json' }
import deReports from '../../../locales/de/reports.json' with { type: 'json' }
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }

/** AUT-2456: page headers carry no explanatory subtitle; headings and page actions stay. */
const VIEWPORTS = [
  { width: 375, height: 800 },
  { width: 1280, height: 800 },
] as const

const SUBTITLES = {
  gewaehrleistung: /Nur Verbraucherkäufe mit bald endender Gewährleistung/,
  supervision: /Genehmigungswarteschlange für vorgeschlagene Agenten-Aktionen/,
  kpis: /Auslastung, Leistungsgrad und Lagerumschlag|Auslastung und Leistungsgrad\./,
  stockReports: /Standzeit und Rohertrag des Händlerbestands|Standzeit des Händlerbestands/,
}

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

for (const { width, height } of VIEWPORTS) {
  test.describe(`AUT-2456 page subtitles at ${width}px`, () => {
    test.use({ viewport: { width, height } })

    test('WHEN /vehicles/gewaehrleistung-due opens THEN no subtitle shows, the heading, info icon and filters stay', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
      await mockCursorList(page, { path: '/api/vehicle-stock/gewaehrleistung-due', rows: [] })
      await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate('/vehicles/gewaehrleistung-due')

      await expect(page.getByRole('heading', { level: 1, name: deVehicles.gewaehrleistungDue.title })).toBeVisible()
      await expect(page.getByText(SUBTITLES.gewaehrleistung)).toHaveCount(0)
      await page.getByRole('button', { name: deVehicles.gewaehrleistungDue.targetInfoAria }).click()
      await expect(page.getByRole('dialog').getByText(deVehicles.gewaehrleistungDue.targetInfo)).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('combobox').first()).toBeVisible()
      await testInfo.attach(`aut-2456-gewaehrleistung-due-no-subtitle-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN /agent/supervision opens THEN no subtitle shows, heading, safety hint and tabs stay', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await ensureDefaultScopeContextHandshake(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) => route.fulfill(json({ data: [], next_cursor: null })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => route.fulfill(json({ data: [] })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/agent-actions'), (route) => route.fulfill(json({ data: [] })))
      await page.goto('/agent/supervision')

      await expect(page.getByTestId('agent-supervision-page')).toBeVisible({ timeout: 60_000 })
      await expect(page.getByRole('heading', { level: 1, name: deAgent.header.title })).toBeVisible()
      await expect(page.getByText(SUBTITLES.supervision)).toHaveCount(0)
      await expect(page.getByTestId('agent-safety-info')).toBeVisible()
      await expect(page.getByRole('tab', { name: deAgent.tabs.approvals })).toBeVisible()
      await testInfo.attach(`aut-2456-agent-supervision-no-subtitle-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN /workshop/reports/kpis opens THEN no subtitle shows, heading, filters and export stay', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      const report = {
        data: [kpiRow('m1', 'Florian Brandl', { fees_net_revenue: '0.00' })],
        totals: kpiRow('total', null, { fees_net_revenue: '0.00' }),
        meta: { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_orders: [], groupBy: 'mechanic' },
        parts_turnover: kpiEmptyTurnover,
      }
      await openMockedKpiReport(page, report)

      await expect(page.getByRole('heading', { level: 1, name: deReports.workshopKpi.pageTitle })).toBeVisible()
      await expect(page.getByText(SUBTITLES.kpis)).toHaveCount(0)
      await expect(page.getByRole('button', { name: deReports.workshopKpi.exportCsv })).toBeVisible()
      await expect(page.getByLabel(deReports.workshopKpi.from).first()).toBeVisible()
      await testInfo.attach(`aut-2456-workshop-kpis-no-subtitle-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN /vehicle-stock/reports opens THEN no subtitle shows, heading, tabs and actions stay', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await ensureDefaultScopeContextHandshake(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
      await mockVehicleStockReports(page, { ageTotal: 0 })
      await page.goto('/vehicle-stock/reports')

      await expect(page.getByRole('heading', { level: 1, name: deVehicleStock.reports.title })).toBeVisible()
      await expect(page.getByText(SUBTITLES.stockReports)).toHaveCount(0)
      await expect(page.getByRole('tab', { name: 'Standzeit' })).toHaveAttribute('data-action-id', 'vehicleStockReports.showAge')
      await expect(page.getByRole('tab', { name: 'Rohertrag' })).toBeVisible()
      await testInfo.attach(`aut-2456-vehicle-stock-reports-no-subtitle-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}
