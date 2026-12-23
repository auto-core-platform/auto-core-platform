import { readFile } from 'node:fs/promises'
import { test, expect, type Page, type TestInfo } from '@playwright/test'
import seeded from './fixtures/workshop-kpi-ui-audit-seed.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { collectBrowserErrors } from './fixtures/workshop-kpi'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'

/** AUT-1981: mechanic x week/month matrix for one metric, with row/column sums and cell details. */

const SITE = { id: 'site-main', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }
const WEEKS = ['2026-W44', '2026-W45', '2026-W46']
// Days each week covers inside the report range 26.10.–15.11. (the API's period_start/period_end).
const WEEK_DAYS: Record<string, [string, string]> = {
  '2026-W44': ['2026-10-26', '2026-11-01'],
  '2026-W45': ['2026-11-02', '2026-11-08'],
  '2026-W46': ['2026-11-09', '2026-11-15'],
}
const base = seeded.report.totals

function cell(mechanic: string, id: string | null, period: string, available: number, clocked: number, sold: number) {
  return {
    ...base,
    key: `${id ?? 'unassigned'}:${period}`,
    period,
    period_start: WEEK_DAYS[period][0],
    period_end: WEEK_DAYS[period][1],
    period_partial: false,
    mechanic_id: id,
    mechanic_name: mechanic || null,
    available_hours: available.toFixed(2),
    clocked_hours: clocked.toFixed(2),
    sold_hours: sold.toFixed(2),
    utilisation_percent: ((clocked / available) * 100).toFixed(2),
    productivity_percent: clocked ? ((sold / clocked) * 100).toFixed(2) : null,
  }
}

const MATRIX_ROWS = [
  ...WEEKS.map((week, index) => cell('Grok Bot', 'm-grok', week, 40, 30 + index, 28 + index)),
  ...WEEKS.map((week, index) => cell('Anna Test', 'm-anna', week, 40, 36, 30 - index)),
]

function matrixReport() {
  const sums = MATRIX_ROWS.reduce(
    (total, row) => ({ available: total.available + Number(row.available_hours), clocked: total.clocked + Number(row.clocked_hours), sold: total.sold + Number(row.sold_hours) }),
    { available: 0, clocked: 0, sold: 0 },
  )
  return {
    ...seeded.report,
    meta: { ...seeded.report.meta, from: '2026-10-26', to: '2026-11-15', groupBy: 'mechanic', period: 'week' },
    data: MATRIX_ROWS,
    totals: {
      ...base,
      key: 'total',
      available_hours: sums.available.toFixed(2),
      clocked_hours: sums.clocked.toFixed(2),
      sold_hours: sums.sold.toFixed(2),
      utilisation_percent: ((sums.clocked / sums.available) * 100).toFixed(2),
    },
  }
}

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

async function mockApi(page: Page, report: unknown = matrixReport()) {
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill({ json: { siteId: 'site-1', utilisationTargetPercent: null, productivityTargetPercent: null } }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/), (route) => {
    const period = new URL(route.request().url()).searchParams.get('period')
    return route.fulfill({ json: period === 'week' || period === 'month' ? report : seeded.report })
  })
}

async function choose(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label }).click()
  await page.getByRole('option', { name: option }).click()
}

async function attach(locator: ReturnType<Page['locator']>, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await locator.screenshot(), contentType: 'image/png' })
}

test.describe('AUT-1981: Mechaniker × Woche matrix', () => {
  for (const width of [1280, 375]) {
    test(`WHEN rows are mechanics and periods are weeks THEN the matrix shows one metric with sums (${width})`, async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await page.setViewportSize({ width, height: 900 })
      await mockApi(page)
      await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
      await choose(page, 'Perioden', 'Woche')

      const matrix = page.getByTestId('kpi-matrix')
      await expect(matrix).toBeVisible()
      await expect(matrix.getByRole('columnheader', { name: 'KW 44 · 26.10.–1.11.' })).toBeVisible()
      await expect(matrix.locator('tbody tr')).toHaveCount(2)
      await expect(matrix.getByTestId('kpi-matrix-column-sum')).toHaveCount(3)
      // Grok Bot: clocked 93 of 120 available hours; Auslastung is recomputed from the summed hours.
      await expect(matrix.locator('tbody tr').first().getByTestId('kpi-matrix-row-sum')).toHaveText('77,50 %')
      await expect(matrix.getByTestId('kpi-matrix-grand-sum')).toHaveText('83,75 %')
      await choose(page, 'Kennzahl', 'Fakturierte Std.')
      await expect(matrix.getByTestId('kpi-matrix-grand-sum')).toHaveText('174,00')
      const box = await matrix.locator('tbody button').first().boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
      await page.waitForLoadState('networkidle')
      expect(errors, 'no console, page or API errors').toEqual([])
      await attach(page.getByTestId('kpi-matrix'), testInfo, `aut1981-kpi-matrix-week-sold-de-${width}`)
    })
  }

  test('WHEN a cell is clicked THEN its details open', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await choose(page, 'Perioden', 'Woche')
    await page.getByRole('button', { name: 'Details Grok Bot KW 44 · 26.10.–1.11.' }).click()
    const dialog = page.getByTestId('kpi-matrix-details')
    await expect(dialog).toContainText('Grok Bot · KW 44 · 26.10.–1.11.')
    await expect(dialog).toContainText('Fakturiert')
    await attach(dialog, testInfo, 'aut1981-kpi-matrix-cell-details-de-1280')
  })

  test('WHEN a week cell has 0,03 h clocked and 3,4 h sold THEN Leistungsgrad shows — with no outlier (AUT-2592)', async ({ page }, testInfo) => {
    const thin = { ...cell('Grok Bot', 'm-grok', '2026-W44', 40, 0.03, 3.4), productivity_percent: null }
    const base = matrixReport()
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page, { ...base, data: [thin] })
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await choose(page, 'Perioden', 'Woche')
    await choose(page, 'Kennzahl', 'Leistungsgrad')
    const matrix = page.getByTestId('kpi-matrix')
    await expect(matrix.getByTestId('kpi-matrix-row-sum')).toContainText('—')
    await expect(matrix.getByTestId('kpi-matrix-grand-sum')).toContainText('—')
    await expect(matrix.getByText(/\d{1,3}(\.\d{3})+,\d{2} %/)).toHaveCount(0)
    await attach(page.getByTestId('kpi-matrix-card'), testInfo, 'aut2592-kpi-matrix-thin-clocked-de-1280')
  })

  test('WHEN the period has no data THEN the empty state is shown', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page, { ...matrixReport(), data: [] })
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await choose(page, 'Perioden', 'Woche')
    await expect(page.getByText('Keine Daten für den ausgewählten Zeitraum.').first()).toBeVisible()
    await attach(page.getByTestId('kpi-matrix-card'), testInfo, 'aut1981-kpi-matrix-empty-de-1280')
  })

  test('WHEN the matrix is exported THEN the CSV has one column per week and the sums', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = collectBrowserErrors(page)
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await choose(page, 'Perioden', 'Woche')
    await expect(page.getByTestId('kpi-matrix')).toBeVisible()
    await page.getByRole('button', { name: 'CSV exportieren' }).click()
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Arbeitsleistung (CSV)' }).click()])
    expect(download.suggestedFilename()).toMatch(/^workshop-kpis_work_(?:[A-Za-z0-9-]+_)?\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/)
    const content = await readFile((await download.path()) as string, 'utf8')
    const lines = content.split('\r\n')
    expect(lines[0]).toContain('Mechaniker;2026-W44;2026-W45;2026-W46;Summe')
    expect(lines[1].startsWith('Grok Bot;')).toBe(true)
    expect(lines[3].startsWith('Summe;')).toBe(true)
    expect(errors).toEqual([])
    await testInfo.attach('aut1981-kpi-matrix-csv-export-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN a credit note makes figures negative THEN all three CSV files carry calculable numbers (AUT-3941)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = collectBrowserErrors(page)
    const negative = { sold_hours: '-5.00', labor_net_revenue: '-500.00', effective_hourly_rate: '-67.42' }
    const weekly = matrixReport()
    const ranged = {
      ...seeded.report,
      data: [{ ...cell('=Grok Bot', 'm-grok', '2026-W44', 40, 30, 28), ...negative }],
      totals: { ...seeded.report.totals, ...negative, labor_net_revenue: '22195.20' },
      parts_turnover: { ...seeded.report.parts_turnover, issued_cost: '-500.00', average_stock_value: '22195.20' },
    }
    await mockApi(page, { ...weekly, data: [{ ...weekly.data[0], ...negative }] })
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/), (route) =>
      new URL(route.request().url()).searchParams.get('period') === 'week' ? route.fallback() : route.fulfill({ json: ranged }),
    )
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    async function exportCsv(item: string, attachment: string) {
      await page.getByRole('button', { name: 'CSV exportieren' }).click()
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: item }).click()])
      const body = await readFile((await download.path()) as string)
      await testInfo.attach(attachment, { body, contentType: 'text/csv' })
      return body.toString('utf8')
    }

    await expect(page.getByRole('button', { name: 'CSV exportieren' })).toBeEnabled()
    const work = await exportCsv('Arbeitsleistung (CSV)', 'aut3941-kpi-work-csv-de')
    expect(work).toContain(';-5,00;-500,00;')
    expect(work).toContain(';22195,20;')
    expect(work).toContain(';-67,42;')
    expect(work).toContain("\r\n'=Grok Bot;")
    const stock = await exportCsv('Lager (CSV)', 'aut3941-kpi-stock-csv-de')
    expect(stock).toContain('\r\n-500,00;22195,20;')

    await choose(page, 'Perioden', 'Woche')
    await choose(page, 'Kennzahl', 'Fakturierte Std.')
    await expect(page.getByTestId('kpi-matrix')).toBeVisible()
    const matrix = await exportCsv('Arbeitsleistung (CSV)', 'aut3941-kpi-matrix-csv-de')
    expect(matrix).toContain('Grok Bot;-5,00;')

    for (const file of [work.replace("'=Grok Bot", ''), stock, matrix]) expect(file).not.toContain("'")
    expect(errors).toEqual([])
    await testInfo.attach('aut3941-kpi-negative-figures-exported-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN the stock export is chosen THEN the file has only stock columns and its own name', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const errors = collectBrowserErrors(page)
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await choose(page, 'Perioden', 'Woche')
    await expect(page.getByTestId('kpi-matrix')).toBeVisible()
    await page.getByRole('button', { name: 'CSV exportieren' }).click()
    const stockItem = page.getByRole('menuitem', { name: 'Lager (CSV)' })
    await expect(page.getByRole('menuitem', { name: 'Arbeitsleistung (CSV)' })).toBeVisible()
    expect((await stockItem.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await testInfo.attach('aut1989-kpi-export-menu-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    const [download] = await Promise.all([page.waitForEvent('download'), stockItem.click()])
    expect(download.suggestedFilename()).toMatch(/^workshop-kpis_stock_(?:[A-Za-z0-9-]+_)?\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/)
    const lines = (await readFile((await download.path()) as string, 'utf8')).split('\r\n')
    expect(lines[0]).toContain('Abgangskosten (EUR);Durchschnittlicher Lagerwert (EUR);Lagerumschlag')
    expect(lines.join('\n')).not.toContain('Auslastung')
    expect(lines.join('\n')).not.toContain('Datentyp')
    expect(errors).toEqual([])
    await testInfo.attach('aut1989-kpi-stock-export-done-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
