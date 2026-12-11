import { test, expect } from '@playwright/test'
import reportsDe from '../../../locales/de/reports.json' with { type: 'json' }
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'

/** AUT-1984: report shows attended hours from the time clock, order time per attendance and days without clock-in. */
const attendance = {
  available_hours: '170.00', attended_hours: '120.00', clocked_hours: '30.00', sold_hours: '28.00',
  labor_net_revenue: '2800.00', parts_net_revenue: '300.00', fees_net_revenue: '0.00', utilisation_percent: '17.65',
  presence_utilisation_percent: '25.00', productivity_percent: '93.33', missing_attendance_days: 3, closed_orders: 4,
  average_net_revenue_per_order: '775.00', effective_hourly_rate: null, revenue_per_clocked_hour: null,
}
const meta = { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_orders: [], groupBy: 'mechanic' }
const reportOf = (data: unknown[], totals: unknown) => ({ data, totals, meta, parts_turnover: kpiEmptyTurnover, open_labor_entries: [] })
const mechanic = kpiRow('m1', 'Mechaniker Eins', attendance)
const columns = reportsDe.workshopKpi.laborPerformance.columns
const hints = reportsDe.workshopKpi.laborPerformance.hints

const emptyTotals = kpiRow('total', null, {
  available_hours: '0.00', attended_hours: '0.00', clocked_hours: '0.00', sold_hours: '0.00', labor_net_revenue: '0.00',
  parts_net_revenue: '0.00', fees_net_revenue: '0.00', utilisation_percent: null, presence_utilisation_percent: null,
  productivity_percent: null, missing_attendance_days: 0, closed_orders: 0, average_net_revenue_per_order: null,
  effective_hourly_rate: null, revenue_per_clocked_hour: null,
})

test.describe('AUT-1984: attendance in workshop KPIs', () => {
  test('WHEN a mechanic has target days without clock-in THEN present hours, time/present and the note show (375px)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 900 })
    await openMockedKpiReport(page, reportOf([mechanic], kpiRow('total', null, attendance)))

    const card = page.getByTestId('kpi-mechanic-card').first()
    await expect(card.getByText(columns.attended, { exact: true })).toBeVisible()
    await expect(card.getByText(columns.presenceUtilisation)).toBeVisible()
    await expect(card.getByText('120,00 h')).toBeVisible()
    await expect(card.getByText('25,00 %')).toBeVisible()
    const note = page.getByTestId('kpi-missing-attendance')
    await expect(note).toHaveText('3 Tage ohne Stempelung, kein Urlaub gebucht')
    await note.scrollIntoViewIfNeeded()
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach('aut1984-kpi-attendance-missing-days-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the explanation is opened THEN it explains time per attendance (1280px)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await openMockedKpiReport(page, reportOf([mechanic], kpiRow('total', null, attendance)))

    await expect(page.getByRole('columnheader', { name: new RegExp(`^${columns.attended}\\b`) })).toBeVisible()
    await page.getByTestId('kpi-hint-presenceUtilisation').click()
    await expect(page.getByText(hints.presenceUtilisation)).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach('aut1984-kpi-attendance-hint-open-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN the cards explanation is opened THEN it explains the attendance figures (375px)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 900 })
    await openMockedKpiReport(page, reportOf([mechanic], kpiRow('total', null, attendance)))

    await page.getByTestId('kpi-cards-hint').click()
    await expect(page.getByText(hints.presenceUtilisation)).toBeVisible()
    await expect(page.getByText(hints.attended)).toBeVisible()
    await expect(page.getByText(hints.missingDays)).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach('aut1984-kpi-attendance-cards-hint-open-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN every target day has a clock-in THEN no missing-attendance note shows (375px)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 900 })
    const none = { ...attendance, missing_attendance_days: 0 }
    await openMockedKpiReport(page, reportOf([kpiRow('m1', 'Mechaniker Eins', none)], kpiRow('total', null, none)))

    await expect(page.getByTestId('kpi-mechanic-card').first().getByText('120,00 h')).toBeVisible()
    await expect(page.getByTestId('kpi-missing-attendance')).toHaveCount(0)
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach('aut1984-kpi-attendance-no-missing-days-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the period has no data THEN the empty state shows without note (375px)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 900 })
    await openMockedKpiReport(page, reportOf([], emptyTotals))

    const empty = page.getByTestId('kpi-mechanic-cards-empty')
    await expect(empty).toContainText(reportsDe.workshopKpi.laborPerformance.empty)
    await expect(page.getByTestId('kpi-missing-attendance')).toHaveCount(0)
    await empty.scrollIntoViewIfNeeded()
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach('aut1984-kpi-attendance-empty-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the API sends no attendance (no hr.attendance.read) THEN columns and note are hidden (1280px)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    const hidden = { ...attendance, attended_hours: null, presence_utilisation_percent: null, missing_attendance_days: null }
    await openMockedKpiReport(page, reportOf([kpiRow('m1', 'Mechaniker Eins', hidden)], kpiRow('total', null, hidden)))

    await expect(page.getByRole('columnheader', { name: new RegExp(columns.clocked.replace(/[()]/g, '.')) })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: new RegExp(`^${columns.attended}\\b`) })).toHaveCount(0)
    await expect(page.getByRole('columnheader', { name: columns.missingDays })).toHaveCount(0)
    await expect(page.getByTestId('kpi-missing-attendance')).toHaveCount(0)
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await page.getByRole('columnheader', { name: new RegExp(columns.openTimes) }).scrollIntoViewIfNeeded()
    await testInfo.attach('aut1984-kpi-attendance-hidden-without-permission-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
