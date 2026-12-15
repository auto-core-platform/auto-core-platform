import { test, expect } from '@playwright/test'
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'

/** AUT-2437: zero/OK status lines are hidden on the KPI page; a non-zero cue stays one short line. */
const report = (unvalued: number) => ({
  data: [
    kpiRow('m1', 'Florian Brandl'),
    kpiRow('unassigned', null, { mechanic_id: null, sold_hours: '4.50', closed_orders: 2 }),
  ],
  totals: kpiRow('total', null),
  meta: {
    from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, groupBy: 'mechanic',
    unassigned_orders: [{ id: 'order-6', order_number: 'WO-2026-0006' }],
  },
  parts_turnover: { ...kpiEmptyTurnover, unvalued_stock_item_count: unvalued },
})

for (const width of [375, 1280]) {
  test(`WHEN no stock item is unvalued THEN no zero line, timezone footnote or long assign sentence shows at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 900 })
    await openMockedKpiReport(page, report(0))

    await expect(page.getByTestId('kpi-unvalued-stock')).toHaveCount(0)
    await expect(page.getByText(/Nicht bewertete Lagerpositionen/)).toHaveCount(0)
    await expect(page.getByText(/Zeitzone/)).toHaveCount(0)
    await expect(page.getByText(/Aufträge? ohne Mechaniker/)).toHaveCount(0)
    const row = width < 1280
      ? page.getByTestId('kpi-mechanic-card').filter({ hasText: 'Ohne Mechaniker' })
      : page.getByRole('row', { name: /Ohne Mechaniker/ })
    await expect(row.getByRole('link', { name: 'WO-2026-0006' })).toHaveAttribute('href', '/workshop/orders/order-6')
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    const turnover = page.getByTestId('kpi-parts-turnover')
    await expect(turnover).toBeVisible()
    await turnover.scrollIntoViewIfNeeded()
    await testInfo.attach(`kpi-compact-texts-zero-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    await row.scrollIntoViewIfNeeded()
    await testInfo.attach(`kpi-compact-texts-unassigned-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN some stock items are unvalued THEN one short cue shows', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openMockedKpiReport(page, report(3))
  await expect(page.getByTestId('kpi-unvalued-stock')).toHaveText('Nicht bewertete Lagerpositionen: 3')
  await page.getByTestId('kpi-unvalued-stock').scrollIntoViewIfNeeded()
  await testInfo.attach('kpi-compact-texts-unvalued-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
