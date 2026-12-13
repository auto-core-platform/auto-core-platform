import { test, expect } from '@playwright/test'
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'

/** AUT-1986: the footer appears only when mechanics without a site are missing from "Verfügbar". */
const report = {
  data: [kpiRow('m1', 'Florian Brandl')],
  totals: kpiRow('total', null),
  meta: {
    from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_mechanics: [], groupBy: 'mechanic', unassigned_orders: [],
  },
  parts_turnover: kpiEmptyTurnover,
}

for (const width of [375, 1280]) {
  test(`WHEN mechanics have no site THEN the notice names them and links to the employees at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 812 })
    const meta = { ...report.meta, unassigned_mechanic_count: 2, unassigned_mechanics: [{ id: 'e1', name: 'Lukas Hofer' }, { id: 'e2', name: 'Anna Berger' }] }
    await openMockedKpiReport(page, { ...report, meta })

    const notice = page.getByTestId('kpi-unassigned-mechanics')
    await expect(notice).toContainText('2 Mechaniker ohne Standort im Arbeitszeitmodell: Lukas Hofer, Anna Berger.')
    await expect(notice).not.toContainText('Europe/Vienna')
    const link = notice.getByRole('link', { name: /Arbeitszeit zuordnen/ })
    await expect(link).toHaveAttribute('href', '/hr/employees')
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await notice.scrollIntoViewIfNeeded()
    await testInfo.attach(`kpi-unassigned-mechanics-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN every mechanic has a site THEN no footer, time zone or notice is shown', async ({ page }, testInfo) => {
  const errors = collectFlowErrors(page)
  await openMockedKpiReport(page, report)

  await expect(page.getByRole('row', { name: /Florian Brandl/ })).toBeVisible()
  await expect(page.getByTestId('kpi-unassigned-mechanics')).toHaveCount(0)
  await expect(page.getByText(/Europe\/Vienna|Zeitzone|ohne Standort/)).toHaveCount(0)
  expect(errors, 'no console, page or API errors').toEqual([])
  await page.getByRole('row', { name: /Summe|Gesamt/ }).last().scrollIntoViewIfNeeded()
  await testInfo.attach('kpi-no-unassigned-mechanics-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})
