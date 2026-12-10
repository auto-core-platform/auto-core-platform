import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'

/** AUT-1974: invoiced work without a mechanic gets its own row so the rows add up to the total. */
const site = { id: 'site-1', code: 'WIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' }

const kpiRow = (key: string, name: string | null, over: Record<string, unknown> = {}) => ({
  key,
  mechanic_id: name ? key : null,
  mechanic_name: name,
  mechanic_inactive: false,
  period: '2026-11-07 – 2026-12-06',
  available_hours: '170.00',
  clocked_hours: '118.00',
  sold_hours: '120.00',
  labor_net_revenue: '9000.00',
  parts_net_revenue: '3000.00',
  utilisation_percent: '69.41',
  productivity_percent: '101.69',
  closed_orders: 10,
  average_net_revenue_per_order: '1200.00',
  open_labor_entry_count: 0,
  ...over,
})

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
  parts_turnover: {
    issued_cost: '0.00',
    average_stock_value: '0.00',
    turnover: null,
    unvalued_stock_item_count: 0,
    slow_movers: [],
  },
}

/** Collects console errors, page errors and failed API responses of the flow. */
function collectFlowErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      errors.push(`http ${response.status()}: ${response.url()}`)
    }
  })
  return errors
}

for (const width of [375, 1280]) {
  test(`WHEN invoiced orders have no mechanic THEN the report shows an Ohne-Mechaniker row with order links at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 812 })
    await mockScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [site] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill({ json: report }))
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    const unassignedRow = page.getByRole('row', { name: /Ohne Mechaniker/ })
    await expect(unassignedRow).toContainText('2 Aufträge ohne Mechaniker – zuordnen')
    await expect(unassignedRow.getByRole('link', { name: 'WO-2026-0006' })).toHaveAttribute('href', '/workshop/orders/order-6')
    await expect(unassignedRow.getByRole('link', { name: 'WO-2026-0007' })).toHaveAttribute('href', '/workshop/orders/order-7')
    const box = await unassignedRow.getByRole('link', { name: 'WO-2026-0006' }).boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await unassignedRow.scrollIntoViewIfNeeded()
    await testInfo.attach(`kpi-unassigned-row-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN every invoiced order has a mechanic THEN no Ohne-Mechaniker row is shown', async ({ page }, testInfo) => {
  const errors = collectFlowErrors(page)
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [site] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) =>
    route.fulfill({ json: { ...report, data: [report.data[0]], meta: { ...report.meta, unassigned_orders: [] } } }),
  )
  await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

  await expect(page.getByRole('row', { name: /Florian Brandl/ })).toBeVisible()
  await expect(page.getByText('Ohne Mechaniker')).toHaveCount(0)
  expect(errors, 'no console, page or API errors').toEqual([])
  await testInfo.attach('kpi-no-unassigned-row-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
