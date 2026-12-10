import { test, expect, type Page } from '@playwright/test'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1968: KPIs stop at today; the dashboard card and the report say so. */
const SITE = { id: 'site-main', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }
const row = {
  key: 'total', period: 'x', mechanic_id: null, mechanic_name: null, available_hours: '102.00', clocked_hours: '84.92',
  sold_hours: '80.00', labor_net_revenue: '1000.00', parts_net_revenue: '100.00', utilisation_percent: '83.30',
  productivity_percent: '94.20', closed_orders: 3, average_net_revenue_per_order: '366.67', open_labor_entry_count: 0,
}
const report = (from: string, to: string, effectiveTo: string) => ({
  data: [], totals: row,
  meta: { from, to, effective_to: effectiveTo, timezone: 'Europe/Vienna', groupBy: 'mechanic', unassigned_mechanic_count: 0 },
  parts_turnover: { issued_cost: '0.00', workshop_issued_cost: '0.00', counter_issued_cost: '0.00', average_stock_value: '0.00', turnover: null, unvalued_stock_item_count: 0, slow_movers: [] },
})

async function mockApi(page: Page, requests: URLSearchParams[]) {
  await page.clock.setFixedTime(new Date('2026-12-06T08:00:00+01:00'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => {
    const q = new URL(route.request().url()).searchParams
    requests.push(q)
    return route.fulfill({ json: report(q.get('from')!, q.get('to')!, q.get('to')! > '2026-12-06' ? '2026-12-06' : q.get('to')!) })
  })
}


test.describe('AUT-1968: workshop KPIs up to today', () => {
  test('WHEN the dashboard opens on 06.12. THEN the card asks 01.-06.12. and compares with 01.-06.11.', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page, requests)
    await new AutoCorePage(page, '').navigate('/dashboard')

    const card = page.locator('div.rounded-xl').filter({ hasText: workshopDe.kpi.title }).last()
    await expect(card.getByText(/Vormonat 1\.–6\./).first()).toBeVisible()
    expect(requests.map((q) => `${q.get('from')}..${q.get('to')}`)).toEqual(
      expect.arrayContaining(['2026-12-01..2026-12-06', '2026-11-01..2026-11-06']),
    )
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach('aut1968-dashboard-kpi-card-until-today-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the report range ends in the future THEN it shows the until-today note (375px)', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    await page.setViewportSize({ width: 375, height: 800 })
    await mockApi(page, requests)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await page.locator('#workshop-report-to').fill('31.01.2027')

    await expect(page.getByTestId('kpi-until-today')).toHaveText('Kennzahlen bis heute (06.12.)')
    await testInfo.attach('aut1968-report-until-today-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-1976: parts turnover counts counter sales', () => {
  for (const width of [375, 1280]) {
    test(`WHEN the report has workshop and counter issues THEN the card shows the split (${width}px)`, async ({ page }, testInfo) => {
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
      await page.setViewportSize({ width, height: 900 })
      await mockApi(page, [])
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => {
        const q = new URL(route.request().url()).searchParams
        const base = report(q.get('from')!, q.get('to')!, q.get('to')!)
        return route.fulfill({
          json: {
            ...base,
            parts_turnover: {
              ...base.parts_turnover,
              issued_cost: '300.00',
              workshop_issued_cost: '100.00',
              counter_issued_cost: '200.00',
              average_stock_value: '1000.00',
              turnover: '0.30',
            },
          },
        })
      })
      await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

      const split = page.getByText(/davon Werkstatt:.*100,00.*Theke:.*200,00/)
      await expect(split).toBeVisible()
      await page.waitForLoadState('networkidle')
      expect(errors, 'no console, page or API errors').toEqual([])
      await split.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut1976-parts-turnover-split-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})
