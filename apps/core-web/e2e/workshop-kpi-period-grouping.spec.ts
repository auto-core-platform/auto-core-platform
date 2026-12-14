import { test, expect, type Page, type TestInfo } from '@playwright/test'
import seeded from './fixtures/workshop-kpi-ui-audit-seed.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'

/** AUT-1971: with week/month grouping no period row is called "Gesamt"; the sum is a tfoot row. */

const SITE = { id: 'site-main', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }
const TOTAL_PERIOD = '2026-11-01 – 2026-11-30'

type PeriodSpan = { period: string; start: string; end: string; partial: boolean }

const WEEK_SPANS: PeriodSpan[] = [
  { period: '2026-W44', start: '2026-11-01', end: '2026-11-01', partial: true },
  { period: '2026-W45', start: '2026-11-02', end: '2026-11-08', partial: false },
  { period: '2026-W46', start: '2026-11-09', end: '2026-11-15', partial: false },
  { period: '2026-W47', start: '2026-11-16', end: '2026-11-22', partial: false },
  { period: '2026-W48', start: '2026-11-23', end: '2026-11-29', partial: false },
  { period: '2026-W49', start: '2026-11-30', end: '2026-11-30', partial: true },
]
const MONTH_SPANS: PeriodSpan[] = [{ period: '2026-11', start: '2026-11-01', end: '2026-11-30', partial: false }]

function periodReport(groupBy: 'week' | 'month', spans: PeriodSpan[]) {
  const base = seeded.report.totals
  return {
    ...seeded.report,
    meta: { ...seeded.report.meta, from: '2026-11-01', to: '2026-11-30', groupBy },
    data: spans.map(({ period, start, end, partial }, index) => ({
      ...base, key: period, period, period_start: start, period_end: end, period_partial: partial,
      mechanic_id: null, mechanic_name: null, sold_hours: String(100 + index),
    })),
    totals: { ...base, period: TOTAL_PERIOD, period_start: '2026-11-01', period_end: '2026-11-30', period_partial: false },
  }
}

/** Collects console errors, page errors and failed API responses of the flow. */
function collectFlowErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) errors.push(`http ${response.status()}: ${response.url()}`)
  })
  return errors
}

async function mockApi(page: Page) {
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill({ json: { siteId: 'site-1', utilisationTargetPercent: null, productivityTargetPercent: null } }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/), (route) => {
    const groupBy = new URL(route.request().url()).searchParams.get('groupBy')
    const body =
      groupBy === 'week'
        ? periodReport('week', WEEK_SPANS)
        : groupBy === 'month'
          ? periodReport('month', MONTH_SPANS)
          : seeded.report
    return route.fulfill({ json: body })
  })
}

async function selectGroupBy(page: Page, option: string) {
  await page.getByRole('combobox', { name: 'Gruppierung' }).click()
  await page.getByRole('option', { name: option }).click()
}

async function attach(locator: ReturnType<Page['locator']>, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await locator.screenshot(), contentType: 'image/png' })
}

test.describe('AUT-1971: KPI grouping labels', () => {
  for (const width of [1280, 375]) {
    test(`WHEN grouped by week THEN periods label the rows and the sum is a footer row (${width})`, async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await page.setViewportSize({ width, height: 900 })
      await mockApi(page)
      await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
      await selectGroupBy(page, 'Woche')

      if (width < 1280) {
        // Below 1280px the cards replace the table; the period labels each card and the sum sits in the tiles.
        const cards = page.getByTestId('kpi-mechanic-card')
        await expect(cards).toHaveCount(6)
        await expect(cards.first()).toContainText('KW 44 · nur 1.11.')
        await expect(cards.getByText('Gesamt')).toHaveCount(0)
        await expect(page.getByTestId('kpi-tile-utilisation')).toBeVisible()
      } else {
        const table = page.getByRole('table').first()
        await expect(table.getByText('KW 44 · nur 1.11.')).toBeVisible()
        await expect(table.getByText('Gesamt')).toHaveCount(0)
        await expect(table.locator('tbody tr')).toHaveCount(6)
        await expect(table.locator('tfoot').getByRole('rowheader')).toContainText('Summe Zeitraum')
        await table.locator('tfoot').scrollIntoViewIfNeeded()
      }
      await page.waitForLoadState('networkidle')
      expect(errors, 'no console, page or API errors').toEqual([])
      await attach(width < 1280 ? page.getByTestId('kpi-mechanic-cards') : page.getByRole('region', { name: 'Scrollbare Tabelle' }).first(), testInfo, `aut1971-kpi-week-sum-footer-de-${width}`)
    })
  }

  test('WHEN grouped by month with one period THEN the sum is not repeated', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await selectGroupBy(page, 'Monat')

    const table = page.getByRole('table').first()
    await expect(table.getByText('KW 44')).toHaveCount(0)
    await expect(table.getByText('November 2026')).toBeVisible()
    await expect(table.locator('tbody tr')).toHaveCount(1)
    await expect(table.locator('tfoot')).toHaveCount(0)
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await attach(page.getByRole('region', { name: 'Scrollbare Tabelle' }).first(), testInfo, 'aut1971-kpi-month-single-period-de-1280')
  })

  test('WHEN grouped by mechanic THEN the sum is a footer row labelled Summe Zeitraum', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    const table = page.getByRole('table').first()
    await expect(table.locator('tfoot').getByRole('rowheader')).toContainText('Summe Zeitraum')
    await expect(table.getByText('Gesamt')).toHaveCount(0)
    await attach(page.getByRole('region', { name: 'Scrollbare Tabelle' }).first(), testInfo, 'aut1971-kpi-mechanic-sum-footer-de-1280')
  })
})

test.describe('AUT-1972: KPI period labels', () => {
  for (const width of [1280, 375]) {
    test(`WHEN grouped by week THEN rows read KW with dates and cut-short weeks name their days (${width})`, async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await page.setViewportSize({ width, height: 900 })
      await mockApi(page)
      await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
      await selectGroupBy(page, 'Woche')

      const scope = width < 1280 ? page.getByTestId('kpi-mechanic-cards') : page.getByRole('table').first()
      await expect(scope.getByText('KW 47 · 16.–22.11.')).toBeVisible()
      await expect(scope.getByText('KW 44 · nur 1.11.')).toBeVisible()
      await expect(scope.getByText('KW 49 · nur 30.11.')).toBeVisible()
      await expect(scope.getByText('2026-W47')).toHaveCount(0)
      await page.waitForLoadState('networkidle')
      expect(errors, 'no console, page or API errors').toEqual([])
      await attach(
        width < 1280 ? page.getByTestId('kpi-mechanic-cards') : page.getByRole('region', { name: 'Scrollbare Tabelle' }).first(),
        testInfo,
        `aut1972-kpi-week-labels-cut-short-de-${width}`,
      )
    })
  }

  test('WHEN grouped by month THEN the row reads the month name', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await selectGroupBy(page, 'Monat')

    const table = page.getByRole('table').first()
    await expect(table.getByText('November 2026')).toBeVisible()
    await expect(table.getByText('2026-11', { exact: true })).toHaveCount(0)
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await attach(page.getByRole('region', { name: 'Scrollbare Tabelle' }).first(), testInfo, 'aut1972-kpi-month-label-de-1280')
  })
})
