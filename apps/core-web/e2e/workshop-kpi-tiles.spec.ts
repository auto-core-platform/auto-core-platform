import { test, expect } from '@playwright/test'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'

/** AUT-1977: core KPI tiles above the table, mechanic cards on narrow screens, load error shown in the tiles. */
const meta = { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_orders: [], groupBy: 'mechanic' }
const report = {
  data: [kpiRow('m1', 'Florian Brandl'), kpiRow('m2', 'Eva Huber')],
  totals: kpiRow('total', null),
  meta,
  parts_turnover: kpiEmptyTurnover,
}

for (const [width, height] of [[1440, 900], [768, 1024], [390, 844]] as const) {
  test(`WHEN the report opens at ${width}px THEN tiles show the totals and the layout does not scroll sideways`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    await openMockedKpiReport(page, report)

    await expect(page.getByTestId('kpi-tile-utilisation')).toContainText('69,41 %')
    await expect(page.getByTestId('kpi-tile-productivity')).toContainText('101,69 %')
    await expect(page.getByTestId('kpi-tile-sold')).toContainText('120,00 h')
    await expect(page.getByTestId('kpi-tile-orders')).toContainText('10')
    if (width < 1280) {
      const card = page.getByTestId('kpi-mechanic-card').first()
      await expect(card).toContainText('Auslastung')
      await expect(card).toContainText('Leistungsgrad')
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      const cardBox = await card.boundingBox()
      expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(width)
    } else {
      await expect(page.getByRole('columnheader').nth(2)).toHaveText('Auslastung')
    }
    await testInfo.attach(`kpi-tiles-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN the KPI load fails THEN the tiles show the error instead of 0 (390px)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openMockedKpiReport(page, report, 500)

  await expect(page.getByTestId('kpi-tile-utilisation')).toContainText('Nicht geladen')
  await expect(page.getByTestId('kpi-tile-orders')).toContainText('Nicht geladen')
  await testInfo.attach('kpi-tiles-error-de-390', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the period has no data THEN the empty message is visible at 390px', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openMockedKpiReport(page, { ...report, data: [] })

  await expect(page.getByTestId('kpi-mechanic-cards-empty')).toBeVisible()
  await expect(page.getByTestId('kpi-mechanic-cards-empty')).toContainText('Keine Daten für den ausgewählten Zeitraum')
  await testInfo.attach('kpi-cards-empty-de-390', { body: await page.screenshot(), contentType: 'image/png' })
})
