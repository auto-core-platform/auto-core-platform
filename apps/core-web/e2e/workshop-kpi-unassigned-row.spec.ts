import { test, expect } from '@playwright/test'
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'

/** AUT-1974: invoiced work without a mechanic gets its own row so the rows add up to the total. */
const report = {
  data: [
    kpiRow('m1', 'Florian Brandl', { sold_hours: '0.00', labor_net_revenue: '0.00', parts_net_revenue: '0.00', closed_orders: 0, average_net_revenue_per_order: null }),
    kpiRow('unassigned', null, { mechanic_id: null, sold_hours: '4.50', labor_net_revenue: '576.00', parts_net_revenue: '320.00', closed_orders: 2, available_hours: '0.00', clocked_hours: '0.00', utilisation_percent: null, productivity_percent: null }),
  ],
  totals: kpiRow('total', null, { sold_hours: '4.50', labor_net_revenue: '576.00', parts_net_revenue: '320.00', closed_orders: 2 }),
  meta: {
    from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, groupBy: 'mechanic',
    unassigned_orders: [{ id: 'order-6', order_number: 'WO-2026-0006' }, { id: 'order-7', order_number: 'WO-2026-0007' }],
  },
  parts_turnover: kpiEmptyTurnover,
}

for (const width of [375, 1280]) {
  test(`WHEN invoiced orders have no mechanic THEN the report shows an Ohne-Mechaniker row with order links at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 812 })
    await openMockedKpiReport(page, report)

    const unassignedRow = width < 1280
      ? page.getByTestId('kpi-mechanic-card').filter({ hasText: 'Ohne Mechaniker' })
      : page.getByRole('row', { name: /Ohne Mechaniker/ })
    await expect(unassignedRow).toContainText('2 Aufträge ohne Mechaniker – zuordnen')
    await expect(unassignedRow.getByRole('link', { name: 'WO-2026-0006' })).toHaveAttribute('href', '/workshop/orders/order-6')
    await expect(unassignedRow.getByRole('link', { name: 'WO-2026-0007' })).toHaveAttribute('href', '/workshop/orders/order-7')
    const box = await unassignedRow.getByRole('link', { name: 'WO-2026-0006' }).boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await unassignedRow.getByRole('link', { name: 'WO-2026-0007' }).scrollIntoViewIfNeeded()
    await testInfo.attach(`kpi-unassigned-row-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN every invoiced order has a mechanic THEN no Ohne-Mechaniker row is shown', async ({ page }, testInfo) => {
  const errors = collectFlowErrors(page)
  await openMockedKpiReport(page, { ...report, data: [report.data[0]], meta: { ...report.meta, unassigned_orders: [] } })

  await expect(page.getByRole('row', { name: /Florian Brandl/ })).toBeVisible()
  await expect(page.getByText('Ohne Mechaniker')).toHaveCount(0)
  expect(errors, 'no console, page or API errors').toEqual([])
  await testInfo.attach('kpi-no-unassigned-row-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN more than five orders have no mechanic THEN "+n" expands to links for all of them', async ({ page }, testInfo) => {
  const errors = collectFlowErrors(page)
  const orders = Array.from({ length: 7 }, (_, index) => ({ id: `order-${index + 1}`, order_number: `WO-2026-000${index + 1}` }))
  await openMockedKpiReport(page, { ...report, meta: { ...report.meta, unassigned_orders: orders } })

  const unassignedRow = page.getByRole('row', { name: /Ohne Mechaniker/ })
  await expect(unassignedRow.getByRole('link')).toHaveCount(5)
  await unassignedRow.getByRole('button', { name: '+2' }).click()
  await expect(unassignedRow.getByRole('link')).toHaveCount(7)
  await expect(unassignedRow.getByRole('link', { name: 'WO-2026-0007' })).toHaveAttribute('href', '/workshop/orders/order-7')
  expect(errors, 'no console, page or API errors').toEqual([])
  await testInfo.attach('kpi-unassigned-row-expanded-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
