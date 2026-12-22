import { test, expect } from '@playwright/test'
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'

/** AUT-3943: apprentices and non-productive staff with clocked time are listed and marked. */
const person = { mechanic_apprentice: false, mechanic_productive_percent: 100 }
const report = {
  data: [
    kpiRow('m1', 'Florian Brandl', person),
    kpiRow('a1', 'Lena Lehrling', {
      mechanic_apprentice: true,
      mechanic_productive_percent: 50,
      available_hours: '20.00',
      clocked_hours: '12.00',
      utilisation_percent: '60.00',
    }),
    kpiRow('w1', 'Max Meister', {
      mechanic_productive_percent: 0,
      available_hours: '0.00',
      clocked_hours: '2.00',
      utilisation_percent: null,
      attended_hours: null,
      presence_utilisation_percent: null,
      missing_attendance_days: null,
    }),
  ],
  totals: kpiRow('total', null, { available_hours: '190.00', clocked_hours: '132.00', utilisation_percent: '68.42' }),
  meta: { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_orders: [], groupBy: 'mechanic' },
  throughput: { periods: [], totals: { period: 'Gesamt', completed_orders: 0, avg_lead_time_hours: null, avg_ready_to_invoice_days: null }, longest_orders: [] },
  parts_turnover: kpiEmptyTurnover,
}

for (const width of [375, 1280]) {
  test(`WHEN an apprentice and a workshop manager clocked time THEN both are listed and marked at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 900 })
    await openMockedKpiReport(page, report)

    const row = (name: string) =>
      width >= 1280
        ? page.getByRole('row', { name: new RegExp(name) })
        : page.getByTestId('kpi-mechanic-card').filter({ hasText: name })
    await expect(row('Lena Lehrling')).toContainText('Lehrling 50 %')
    await expect(row('Max Meister')).toContainText('nicht produktiv')
    await expect(row('Florian Brandl')).not.toContainText('nicht produktiv')
    await row('Lena Lehrling').scrollIntoViewIfNeeded()
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach(`kpi-apprentice-and-manager-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
