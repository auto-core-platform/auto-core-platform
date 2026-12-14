import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1970: "Offene Zeiten" counts forgotten entries started before the range and lists them. */
const SITE = { id: 'site-main', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }
const PERIOD = '2026-11-07 – 2026-12-06'
const row = (key: string, name: string | null, count: number) => ({
  key, period: PERIOD, mechanic_id: name ? key : null, mechanic_name: name, mechanic_inactive: false,
  available_hours: '160.00', clocked_hours: '12.00', sold_hours: '10.00', labor_net_revenue: '500.00', parts_net_revenue: '50.00', fees_net_revenue: '0.00', effective_hourly_rate: null, revenue_per_clocked_hour: null,
  utilisation_percent: '7.50', productivity_percent: '83.33', closed_orders: 1, average_net_revenue_per_order: '550.00',
  open_labor_entry_count: count,
})
const entry = { id: 'le-1', period: PERIOD, mechanic_id: 'florian', mechanic_name: 'Florian Brandl', started_at: '2026-10-01T08:00:00.000Z',
  task_title: 'Bremsbeläge', workshop_order_id: 'order-3', order_number: 'WO-2026-0003' }

async function mockApi(page: Page, openEntries: unknown[], count: number) {
  await page.clock.setFixedTime(new Date('2026-12-06T10:00:00+01:00'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill({ json: { siteId: 'site-1', utilisationTargetPercent: null, productivityTargetPercent: null } }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/), (route) =>
    route.fulfill({
      json: {
        data: [row('florian', 'Florian Brandl', count)], totals: row('total', null, count),
        meta: { from: '2026-11-07', to: '2026-12-06', effective_to: '2026-12-06', timezone: 'Europe/Vienna', groupBy: 'mechanic', unassigned_mechanic_count: 0 },
        parts_turnover: { issued_cost: '0.00', average_stock_value: '0.00', turnover: null, unvalued_stock_item_count: 0, slow_movers: [] },
        open_labor_entries: openEntries,
      },
    }))
}

function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    // Unmocked shell calls fail with "Failed to load resource"; they are not part of this flow.
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.url().includes('/api/reports/') && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

test.describe('AUT-1970: open time entries in the KPI report', () => {
  for (const width of [1280, 375]) {
    test(`WHEN an entry started before the range is still open THEN the count opens the list with start and order link (${width}px)`, async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      await page.setViewportSize({ width, height: 900 })
      await mockApi(page, [entry], 1)
      await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

      const trigger = page.getByRole('button', { name: '1 offene Zeit anzeigen' }).first()
      await expect(trigger).toBeVisible()
      expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await trigger.click()

      const link = page.getByRole('link', { name: /WO-2026-0003 · Bremsbeläge/ })
      await expect(link).toHaveAttribute('href', '/workshop/orders/order-3')
      await expect(page.getByText('läuft seit 01.10.2026, 10:00')).toBeVisible()
      await expect(page.getByText('über 24 h')).toBeVisible()
      expect(errors).toEqual([])
      await testInfo.attach(`aut1970-open-entries-popover-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN no entry is open THEN the cell shows a plain 0 without trigger', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page, [], 0)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    const openCell = page.getByRole('row', { name: /Florian Brandl/ }).getByRole('cell').last()
    await expect(openCell).toHaveText('0')
    await expect(page.getByRole('button', { name: /offene Zeit(en)? anzeigen/ })).toHaveCount(0)
    await openCell.scrollIntoViewIfNeeded()
    await testInfo.attach('aut1970-open-entries-none-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
