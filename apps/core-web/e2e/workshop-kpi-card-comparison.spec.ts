import { test, expect, type Page, type TestInfo } from '@playwright/test'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import workshopEn from '../../../locales/en/workshop.json' with { type: 'json' }
import reportsDe from '../../../locales/de/reports.json' with { type: 'json' }
import reportsEn from '../../../locales/en/reports.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { collectBrowserErrors, kpiReport, mockWorkshopKpiApi } from './fixtures/workshop-kpi'

/** AUT-2873: the report opened from the dashboard card compares with the same range as the card. "Today" is 06.12.2026. */

/** Month to date, the card's previous-month range, and everything else (the old "previous period" 26.–30.11.). */
const FIGURES: Record<string, [utilisation: string, productivity: string, laborNet: string, soldHours: string]> = {
  '2026-12-01': ['82.60', '102.80', '11800.00', '92.20'],
  '2026-11-01': ['83.20', '102.50', '9150.40', '71.50'],
  other: ['82.50', '111.10', '8920.00', '69.70'],
}

type ComparisonMock = 'ok' | 'error' | 'empty'

async function mockApi(page: Page, requests: URLSearchParams[], comparison: ComparisonMock = 'ok') {
  await mockWorkshopKpiApi(page, requests)
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/), (route) => {
    const q = new URL(route.request().url()).searchParams
    requests.push(q)
    const from = q.get('from')!
    const isComparison = from !== '2026-12-01'
    if (isComparison && comparison === 'error') return route.fulfill({ status: 500, json: { message: 'boom' } })
    const report = kpiReport(from, q.get('to')!, q.get('groupBy') ?? 'mechanic')
    const [utilisation, productivity, laborNet, soldHours] = FIGURES[from] ?? FIGURES.other
    const none = isComparison && comparison === 'empty'
    return route.fulfill({
      json: {
        ...report,
        totals: {
          ...report.totals,
          utilisation_percent: none ? null : utilisation,
          productivity_percent: none ? null : productivity,
          labor_net_revenue: none ? null : laborNet,
          sold_hours: none ? null : soldHours,
        },
      },
    })
  })
}

const card = (page: Page, title: string) => page.locator('div.rounded-xl').filter({ hasText: title }).last()
const delta = (page: Page, metric: string) => page.getByTestId(`kpi-tile-${metric}`).getByTestId(`kpi-delta-${metric}`)

async function openReportFromCard(page: Page, texts = workshopDe) {
  await new AutoCorePage(page, '').navigate('/dashboard')
  await page.getByRole('link', { name: texts.kpi.reportLink }).click()
  await expect(page).toHaveURL(/compare=month/)
}

async function choose(page: Page, selectId: string, option: string) {
  await page.locator(`#${selectId}`).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

test.describe('AUT-2873: dashboard card and report compare the same ranges', () => {
  test('WHEN the card link is clicked THEN the report shows the card comparison range and differences (375px)', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    const errors = collectBrowserErrors(page)
    await page.setViewportSize({ width: 375, height: 900 })
    await mockApi(page, requests)
    await new AutoCorePage(page, '').navigate('/dashboard')

    const kpiCard = card(page, workshopDe.kpi.title)
    await expect(kpiCard.getByRole('link', { name: 'vs. 83,2 %' })).toBeVisible()
    await expect(kpiCard.getByRole('link', { name: 'vs. 102,5 %' })).toBeVisible()
    await expect(kpiCard.getByTestId('kpi-as-of')).toContainText('Vormonat 1.–5.')
    await kpiCard.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'aut2873-card-previous-month-de-375')

    await kpiCard.getByRole('link', { name: workshopDe.kpi.reportLink }).click()
    await expect(page).toHaveURL(/from=2026-12-01&to=2026-12-05&.*compare=month/)
    await expect(page.locator('#workshop-report-compare')).toHaveText(reportsDe.workshopKpi.compare.month)
    const label = page.locator('#workshop-report-compare > span')
    expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect(page.getByTestId('kpi-compare-range')).toContainText('01.11.2026')
    await expect(page.getByTestId('kpi-compare-range')).toContainText('05.11.2026')
    // 82,6 − 83,2 and 102,8 − 102,5: the directions the card shows.
    await expect(delta(page, 'utilisation')).toHaveText('▼ −0,6 Prozentpunkte')
    await expect(delta(page, 'productivity')).toHaveText('▲ +0,3 Prozentpunkte')
    await expect(delta(page, 'laborNet')).toHaveText(/^▲ \+€\s2\.649,60$/)
    expect(requests.some((q) => q.get('from') === '2026-11-01' && q.get('to') === '2026-11-05')).toBe(true)
    await attach(page, testInfo, 'aut2873-report-same-comparison-de-375')
    expect(errors).toEqual([])
  })

  test('WHEN Vorperiode is chosen THEN both options exist and the choice survives a reload', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    const errors = collectBrowserErrors(page)
    await page.setViewportSize({ width: 375, height: 900 })
    await mockApi(page, requests)
    await openReportFromCard(page)

    await page.locator('#workshop-report-compare').click()
    await expect(page.getByRole('option', { name: reportsDe.workshopKpi.compare.previous, exact: true })).toBeVisible()
    await expect(page.getByRole('option', { name: reportsDe.workshopKpi.compare.month })).toBeVisible()
    for (const option of await page.getByRole('option').all()) {
      // Polled: the list scales in when it opens.
      await expect.poll(async () => (await option.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)
    }
    // Viewport only: a full-page capture resizes the window and closes the open list.
    await testInfo.attach('aut2873-compare-options-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('option', { name: reportsDe.workshopKpi.compare.previous, exact: true }).click()

    await expect(page).toHaveURL(/compare=previous/)
    await expect(delta(page, 'productivity')).toHaveText('▼ −8,3 Prozentpunkte')
    await page.reload()
    await expect(page.locator('#workshop-report-compare')).toHaveText(reportsDe.workshopKpi.compare.previous)
    await expect(page.getByTestId('kpi-compare-range')).toContainText('26.11.2026')
    await attach(page, testInfo, 'aut2873-compare-previous-after-reload-de-375')
    expect(errors).toEqual([])
  })

  test('WHEN Perioden and Kennzahl are chosen THEN the address keeps them over a reload', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page, [])
    await openReportFromCard(page)

    await choose(page, 'workshop-report-period', reportsDe.workshopKpi.matrix.periodOptions.week)
    await choose(page, 'workshop-report-metric', reportsDe.workshopKpi.matrix.metrics.sold)
    await expect(page).toHaveURL(/period=week&metric=sold/)
    await page.reload()
    await expect(page.locator('#workshop-report-period')).toHaveText(reportsDe.workshopKpi.matrix.periodOptions.week)
    await expect(page.locator('#workshop-report-metric')).toHaveText(reportsDe.workshopKpi.matrix.metrics.sold)
    await expect(page.locator('#workshop-report-compare')).toHaveText(reportsDe.workshopKpi.compare.month)
    await attach(page, testInfo, 'aut2873-period-metric-after-reload-de-1280')
  })

  test('WHEN the comparison request fails THEN the report says so and keeps the comparison', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 })
    await mockApi(page, [], 'error')
    await openReportFromCard(page)

    await expect(page.getByTestId('dashboard-card-error').filter({ hasText: reportsDe.workshopKpi.compare.failed })).toBeVisible()
    await expect(page.locator('#workshop-report-compare')).toHaveText(reportsDe.workshopKpi.compare.month)
    await expect(delta(page, 'utilisation')).toHaveCount(0)
    await attach(page, testInfo, 'aut2873-compare-error-de-375')
  })

  test('WHEN last month has no figures THEN the report shows the range without differences', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 })
    await mockApi(page, [], 'empty')
    await openReportFromCard(page)

    await expect(page.getByTestId('kpi-tile-utilisation')).toContainText('82,60 %')
    await expect(page.getByTestId('kpi-compare-range')).toContainText('01.11.2026')
    await expect(delta(page, 'utilisation')).toHaveCount(0)
    await attach(page, testInfo, 'aut2873-compare-empty-de-375')
  })

  test('WHEN the report opens from the card in English THEN the comparison is named in English', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 })
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await mockApi(page, [])
    await openReportFromCard(page, workshopEn)

    await expect(page.locator('#workshop-report-compare')).toHaveText(reportsEn.workshopKpi.compare.month)
    await expect(page.getByTestId('kpi-compare-range')).toContainText('Compared with')
    await attach(page, testInfo, 'aut2873-report-same-comparison-en-375')
  })
})
