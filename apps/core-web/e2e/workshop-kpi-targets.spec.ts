import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'
import { createMockFinanceSettings, createMockListResponse } from './utils/mock-factories'

/** AUT-1979: target values per site give the KPI report a traffic light (text plus icon); without a target a note links to the setting. API mocked. */
const report = {
  data: [
    kpiRow('m1', 'Florian Brandl', { utilisation_percent: '44.12', productivity_percent: '101.69' }),
    kpiRow('m2', 'Lukas Hofer', { utilisation_percent: '17.65', productivity_percent: '92.00' }),
    kpiRow('m3', 'Anna Berger', { utilisation_percent: '16.47', productivity_percent: '75.00' }),
  ],
  totals: kpiRow('total', null, { utilisation_percent: '78.00', productivity_percent: '95.00' }),
  meta: { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_mechanics: [], groupBy: 'mechanic', unassigned_orders: [] },
  parts_turnover: kpiEmptyTurnover,
}

for (const width of [375, 1280]) {
  test(`WHEN targets are set THEN values under target are marked with text and deviation at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 900 })
    await openMockedKpiReport(page, report, 200, { utilisationTargetPercent: '85.00', productivityTargetPercent: '100.00' })

    const tile = page.getByTestId('kpi-tile-utilisation')
    await expect(tile.getByTestId('kpi-target-utilisation')).toHaveAttribute('data-state', 'near')
    await expect(tile).toContainText('Knapp unter Ziel · −7,0 Pp')
    await expect(page.getByTestId('kpi-tile-productivity').getByTestId('kpi-target-productivity')).toHaveAttribute('data-state', 'near')
    const rowScope = width >= 1280 ? page.getByRole('row', { name: /Florian Brandl/ }) : page.getByTestId('kpi-mechanic-card').filter({ hasText: 'Florian Brandl' })
    await expect(rowScope.getByTestId('kpi-target-utilisation')).toContainText('Unter Ziel · −40,9 Pp')
    await expect(page.getByTestId('kpi-target-missing')).toHaveCount(0)
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach(`kpi-targets-below-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test(`WHEN no target is set THEN no traffic light and a note links to the setting at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 900 })
    await openMockedKpiReport(page, report)

    const hint = page.getByTestId('kpi-target-missing')
    await expect(hint).toContainText('Kein Ziel hinterlegt.')
    const link = hint.getByRole('link', { name: 'Ziel festlegen' })
    await expect(link).toHaveAttribute('href', '/settings/labor')
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await expect(page.getByTestId('kpi-target-utilisation')).toHaveCount(0)
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach(`kpi-targets-missing-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

async function json(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

test('WHEN an admin saves targets in the settings THEN they are sent per site and a toast confirms', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 })
  await json(page, '/api/finance/settings', createMockFinanceSettings())
  await json(page, '/api/finance/revenue-groups', [])
  await json(page, '/api/brands', createMockListResponse([]))
  await json(page, '/api/inventory/locations/tree', [])
  await json(page, '/api/labor/price-groups', { data: [] })
  await json(page, '/api/labor/categories', { data: [], meta: { total: 0, topLevelCount: 0, childCount: 0 } })
  let saved: unknown
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), async (route) => {
    if (route.request().method() === 'PUT') {
      saved = route.request().postDataJSON()
      return route.fulfill({ json: { siteId: 'e2e-site-id', utilisationTargetPercent: '85.00', productivityTargetPercent: '100.00' } })
    }
    return route.fulfill({ json: { siteId: 'e2e-site-id', utilisationTargetPercent: null, productivityTargetPercent: null } })
  })
  await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/labor')

  const card = page.getByTestId('kpi-targets-card')
  await card.scrollIntoViewIfNeeded()
  await card.getByLabel('Ziel Auslastung (%)').fill('85')
  await card.getByLabel('Ziel Leistungsgrad (%)').fill('100')
  await card.getByRole('button', { name: 'Speichern' }).click()
  await expect(page.getByText('Zielwerte gespeichert.')).toBeVisible()
  expect(saved).toEqual({ utilisationTargetPercent: 85, productivityTargetPercent: 100 })
  await testInfo.attach('kpi-targets-saved-settings-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN a target is out of range THEN the field shows the error and nothing is sent', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 })
  await json(page, '/api/finance/settings', createMockFinanceSettings())
  await json(page, '/api/finance/revenue-groups', [])
  await json(page, '/api/brands', createMockListResponse([]))
  await json(page, '/api/inventory/locations/tree', [])
  await json(page, '/api/labor/price-groups', { data: [] })
  await json(page, '/api/labor/categories', { data: [], meta: { total: 0, topLevelCount: 0, childCount: 0 } })
  await json(page, '/api/reports/workshop-kpi-targets', { siteId: 'e2e-site-id', utilisationTargetPercent: null, productivityTargetPercent: null })
  await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/labor')

  const card = page.getByTestId('kpi-targets-card')
  await card.scrollIntoViewIfNeeded()
  await card.getByLabel('Ziel Auslastung (%)').fill('500')
  await expect(card.getByText('Zahl von 1 bis 200 eingeben.')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Speichern' })).toBeDisabled()
  await testInfo.attach('kpi-targets-invalid-settings-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
