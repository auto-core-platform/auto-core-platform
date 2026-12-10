import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'

/** AUT-1977: core KPI tiles above the table, mechanic cards on narrow screens, load error shown in the tiles. */
const site = { id: 'site-1', code: 'WIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' }
const kpiRow = (key: string, name: string | null) => ({
  key, mechanic_id: name ? key : null, mechanic_name: name, mechanic_inactive: false, period: '2026-11-07 – 2026-12-06',
  available_hours: '170.00', clocked_hours: '118.00', sold_hours: '120.00', labor_net_revenue: '9000.00',
  parts_net_revenue: '3000.00', utilisation_percent: '69.41', productivity_percent: '101.69', closed_orders: 10,
  average_net_revenue_per_order: '1200.00', open_labor_entry_count: 0,
})
const report = {
  data: [kpiRow('m1', 'Florian Brandl'), kpiRow('m2', 'Eva Huber')],
  totals: kpiRow('total', null),
  meta: { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, groupBy: 'mechanic' },
  parts_turnover: { issued_cost: '0.00', average_stock_value: '0.00', turnover: null, unvalued_stock_item_count: 0, slow_movers: [] },
}

async function open(page: Page, width: number, height: number, status = 200) {
  await page.setViewportSize({ width, height })
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [site] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) =>
    status === 200 ? route.fulfill({ json: report }) : route.fulfill({ status, json: { message: 'boom' } }))
  await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
}

for (const [width, height] of [[1440, 900], [768, 1024], [390, 844]] as const) {
  test(`WHEN the report opens at ${width}px THEN tiles show the totals and the layout does not scroll sideways`, async ({ page }, testInfo) => {
    await open(page, width, height)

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
  await open(page, 390, 844, 500)

  await expect(page.getByTestId('kpi-tile-utilisation')).toContainText('Nicht geladen')
  await expect(page.getByTestId('kpi-tile-orders')).toContainText('Nicht geladen')
  await testInfo.attach('kpi-tiles-error-de-390', { body: await page.screenshot(), contentType: 'image/png' })
})
