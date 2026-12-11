import { test, expect, type Page } from '@playwright/test'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1987: the dashboard card links to the exact range/site; the report keeps its state in the URL. */
const SITE = { id: 'site-main', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }
const row = {
  key: 'total', period: 'x', mechanic_id: null, mechanic_name: null, available_hours: '102.00', clocked_hours: '84.92',
  sold_hours: '80.00', labor_net_revenue: '1000.00', parts_net_revenue: '100.00', utilisation_percent: '83.30',
  productivity_percent: '94.20', closed_orders: 3, average_net_revenue_per_order: '366.67', open_labor_entry_count: 0,
}

async function mockApi(page: Page, requests: URLSearchParams[]) {
  await page.clock.setFixedTime(new Date('2026-12-06T08:00:00+01:00'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => {
    const q = new URL(route.request().url()).searchParams
    requests.push(q)
    return route.fulfill({
      json: {
        data: [], totals: row,
        meta: { from: q.get('from'), to: q.get('to'), effective_to: q.get('to'), timezone: 'Europe/Vienna', groupBy: q.get('groupBy'), unassigned_mechanic_count: 0, unassigned_orders: [] },
        parts_turnover: { issued_cost: '0.00', average_stock_value: '0.00', turnover: null, unvalued_stock_item_count: 0, slow_movers: [] },
      },
    })
  })
}

test.describe('AUT-1987: KPI report range in the URL', () => {
  test('WHEN the card link is clicked THEN the report opens the card range and site and keeps it on reload', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    await page.setViewportSize({ width: 375, height: 900 })
    await mockApi(page, requests)
    await new AutoCorePage(page, '').navigate('/dashboard')

    await page.getByRole('link', { name: workshopDe.kpi.reportLink }).click()
    await expect(page).toHaveURL(/from=2026-12-01&to=2026-12-06&siteId=[^&]+&groupBy=mechanic/)
    await expect(page.locator('#workshop-report-to')).toHaveValue('06.12.2026')
    expect(requests.some((q) => q.get('from') === '2026-12-01' && q.get('to') === '2026-12-06')).toBe(true)

    await page.reload()
    await expect(page.locator('#workshop-report-from')).toHaveValue('01.12.2026')
    await testInfo.attach('aut1987-report-from-card-link-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the previous-month value is clicked THEN the report opens the previous range', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page, requests)
    await new AutoCorePage(page, '').navigate('/dashboard')

    await page.getByRole('link', { name: /Vormonat 1\.–6\./ }).first().click()
    await expect(page).toHaveURL(/from=2026-11-01&to=2026-11-06/)
    await expect(page.locator('#workshop-report-from')).toHaveValue('01.11.2026')
    await testInfo.attach('aut1987-report-previous-month-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the report is opened without parameters THEN it shows rolling 30 days', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    await page.setViewportSize({ width: 375, height: 900 })
    await mockApi(page, requests)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await expect(page.locator('#workshop-report-from')).toHaveValue('07.11.2026')
    await testInfo.attach('aut1987-report-default-range-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
