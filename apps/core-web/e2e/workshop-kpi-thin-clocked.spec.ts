import { test, expect } from '@playwright/test'
import reportsDe from '../../../locales/de/reports.json' with { type: 'json' }
import reportsEn from '../../../locales/en/reports.json' with { type: 'json' }
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'

/** AUT-2592: Leistungsgrad and Erlös/Std. gestempelt show "—" with a hint under 1 h clocked time (DE and EN). */
const thin = {
  available_hours: '8.00', attended_hours: '0.03', clocked_hours: '0.03', sold_hours: '3.40',
  labor_net_revenue: '355.58', parts_net_revenue: '0.00', fees_net_revenue: '0.00', utilisation_percent: '0.38',
  presence_utilisation_percent: '100.00', productivity_percent: null, missing_attendance_days: 1, closed_orders: 1,
  average_net_revenue_per_order: '355.58', effective_hourly_rate: '104.58', revenue_per_clocked_hour: null,
}
const meta = { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_orders: [], groupBy: 'mechanic' }
const report = {
  data: [kpiRow('m1', 'Mechaniker Eins', thin)], totals: kpiRow('total', null, thin), meta,
  parts_turnover: kpiEmptyTurnover, open_labor_entries: [],
}
const LOCALES = [
  { lang: 'de', texts: reportsDe.workshopKpi, hint: /Zu wenig gestempelte Zeit/, subtitle: 'Auslastung und Leistungsgrad.', presence: 'Gestempelt/Anwesend', note: '1 Tag ohne Stempelung', unit: 'Prozentpunkte' },
  { lang: 'en', texts: reportsEn.workshopKpi, hint: /Too little clocked time/, subtitle: 'Utilisation and productivity.', presence: 'Clocked/present', note: '1 day without clock-in', unit: 'percentage points' },
] as const

test.use({ hasTouch: true })

for (const locale of LOCALES) {
  for (const width of [375, 1280]) {
    test(`WHEN clocked time is 0,03 h THEN Leistungsgrad shows — and a tap opens the hint, no outlier (${locale.lang} ${width}px)`, async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      if (locale.lang === 'en') await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
      await page.setViewportSize({ width, height: 900 })
      await openMockedKpiReport(page, report)

      const tile = page.getByTestId('kpi-tile-productivity')
      await expect(tile).toContainText('—')
      const trigger = tile.getByRole('button', { name: locale.hint })
      const box = await trigger.boundingBox()
      if (width === 375) {
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(44)
      }
      await trigger.tap()
      await expect(page.getByRole('dialog', { name: locale.hint })).toBeVisible()
      await expect(page.getByText(/\d{1,3}(\.\d{3})+,\d{2} %/)).toHaveCount(0)
      await expect(page.getByText(locale.subtitle)).toBeVisible()
      await expect(page.getByTestId('kpi-missing-attendance')).toHaveText(locale.note)
      expect(locale.texts.pageDescription).not.toMatch(/Lagerumschlag|turnover/i)
      expect(locale.texts.laborPerformance.columns.presenceUtilisation).toBe(locale.presence)
      expect(locale.texts.compare.ppUnit).toBe(locale.unit)
      await page.waitForLoadState('networkidle')
      expect(errors, 'no console, page or API errors').toEqual([])
      await testInfo.attach(`aut2592-kpi-thin-clocked-${locale.lang}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
}
