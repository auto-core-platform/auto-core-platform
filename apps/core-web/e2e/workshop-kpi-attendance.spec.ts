import { test, expect, type Page } from '@playwright/test'
import reportsDe from '../../../locales/de/reports.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1984: report shows attended hours from the time clock, order time per attendance and days without clock-in. */
const SITE = { id: 'site-main', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }
const mechanicRow = {
  key: 'm1', period: '2026-11-07–2026-12-06', mechanic_id: 'm1', mechanic_name: 'Mechaniker Eins', mechanic_inactive: false,
  available_hours: '170.00', attended_hours: '120.00', clocked_hours: '30.00', sold_hours: '28.00',
  labor_net_revenue: '2800.00', parts_net_revenue: '300.00', utilisation_percent: '17.65',
  presence_utilisation_percent: '25.00', productivity_percent: '93.33', missing_attendance_days: 3, closed_orders: 4,
  average_net_revenue_per_order: '775.00', open_labor_entry_count: 0,
}
const report = (rows: Array<typeof mechanicRow>) => ({
  data: rows,
  totals: { ...mechanicRow, key: 'total', mechanic_id: null, mechanic_name: null, ...(rows.length ? { missing_attendance_days: rows[0].missing_attendance_days } : {}) },
  meta: { from: '2026-11-07', to: '2026-12-06', effective_to: '2026-12-06', timezone: 'Europe/Vienna', groupBy: 'mechanic', unassigned_mechanic_count: 0 },
  parts_turnover: { issued_cost: '0.00', average_stock_value: '0.00', turnover: null, unvalued_stock_item_count: 0, slow_movers: [] },
})

async function openReport(page: Page, rows: Array<typeof mechanicRow>, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await page.clock.setFixedTime(new Date('2026-12-06T08:00:00+01:00'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill({ json: report(rows) }))
  await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
}

test.describe('AUT-1984: attendance in workshop KPIs', () => {
  test('WHEN a mechanic has target days without clock-in THEN present hours, time/present and the note show (375px)', async ({ page }, testInfo) => {
    await openReport(page, [mechanicRow], 375)
    const columns = reportsDe.workshopKpi.laborPerformance.columns

    const card = page.getByTestId('kpi-mechanic-card').first()
    await expect(card.getByText(columns.attended, { exact: true })).toBeVisible()
    await expect(card.getByText(columns.presenceUtilisation)).toBeVisible()
    await expect(card.getByText('120,00 h')).toBeVisible()
    await expect(card.getByText('25,00 %')).toBeVisible()
    const note = page.getByTestId('kpi-missing-attendance')
    await expect(note).toHaveText('3 Tage ohne Stempelung, kein Urlaub gebucht')
    await note.scrollIntoViewIfNeeded()
    await testInfo.attach('aut1984-kpi-attendance-missing-days-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the explanation is opened THEN it names the present-time rule (1280px)', async ({ page }, testInfo) => {
    await openReport(page, [mechanicRow], 1280)

    await expect(page.getByRole('columnheader', { name: reportsDe.workshopKpi.laborPerformance.columns.attended, exact: true })).toBeVisible()
    await page.getByTestId('kpi-rate-hint').click()
    await expect(page.getByText(reportsDe.workshopKpi.laborPerformance.attendanceInfo)).toBeVisible()
    await testInfo.attach('aut1984-kpi-attendance-hint-open-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN every target day has a clock-in THEN no missing-attendance note shows (375px)', async ({ page }, testInfo) => {
    await openReport(page, [{ ...mechanicRow, missing_attendance_days: 0 }], 375)

    await expect(page.getByTestId('kpi-mechanic-card').first().getByText('120,00 h')).toBeVisible()
    await expect(page.getByTestId('kpi-missing-attendance')).toHaveCount(0)
    await testInfo.attach('aut1984-kpi-attendance-no-missing-days-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the period has no data THEN the empty state shows without note (375px)', async ({ page }, testInfo) => {
    await openReport(page, [], 375)

    await expect(page.getByText(reportsDe.workshopKpi.laborPerformance.empty).first()).toBeVisible()
    await expect(page.getByTestId('kpi-missing-attendance')).toHaveCount(0)
    await testInfo.attach('aut1984-kpi-attendance-empty-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
