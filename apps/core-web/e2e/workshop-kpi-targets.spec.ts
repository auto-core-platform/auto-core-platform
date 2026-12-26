import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'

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
    await expect(tile).toContainText('Knapp unter Ziel · −7,0 Prozentpunkte')
    await expect(page.getByTestId('kpi-tile-productivity').getByTestId('kpi-target-productivity')).toHaveAttribute('data-state', 'near')
    const rowScope = width >= 1280 ? page.getByRole('row', { name: /Florian Brandl/ }) : page.getByTestId('kpi-mechanic-card').filter({ hasText: 'Florian Brandl' })
    await expect(rowScope.getByTestId('kpi-target-utilisation')).toContainText('Unter Ziel · −40,9 Prozentpunkte')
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
    await expect(link).toHaveAttribute('href', '/settings/labor?siteId=e2e-site-id#kpi-targets')
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await expect(page.getByTestId('kpi-target-utilisation')).toHaveCount(0)
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await hint.scrollIntoViewIfNeeded()
    await testInfo.attach(`kpi-targets-missing-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
}

async function json(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

const noTargets = { siteId: 'e2e-site-id', utilisationTargetPercent: null, productivityTargetPercent: null }

/** Opens Settings > Arbeit as an admin with two sites; all APIs of the tab are mocked, so any API error is a real regression. */
async function openLaborSettings(page: Page, url = '/settings/labor', width = 375) {
  await page.setViewportSize({ width, height: 900 })
  await mockLaborSettingsApi(page)
  await new AutoCorePage(page, DE_SETTINGS.page.title).navigate(url)
}

async function mockLaborSettingsApi(page: Page) {
  await mockCommonSettingsApi(page)
  await json(page, '/api/me/sites', [
    { id: 'e2e-site-id', code: 'WIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' },
    { id: 'site-2', code: 'GRZ', name: 'Graz', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' },
  ])
  await json(page, '/api/saved-views', [])
  await json(page, '/api/stock-transfers/open-steps', { count: 0 })
  await json(page, '/api/inventory/locations/tree', [])
  await json(page, '/api/labor/packages', { items: [], nextCursor: null })
  await json(page, '/api/labor/price-groups', { data: [] })
  await json(page, '/api/parts-price-groups', [])
  await json(page, '/api/labor/categories', { data: [], meta: { total: 0, topLevelCount: 0, childCount: 0 } })
  await json(page, '/api/labor/operations', { data: [], meta: { total: 0, page: 1, limit: 25, totalPages: 1 } })
}

test('WHEN an admin saves targets in the settings THEN they are sent for the named site and a toast confirms', async ({ page }, testInfo) => {
  const errors = collectFlowErrors(page)
  let saved: unknown
  let savedSite: string | null = null
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), async (route) => {
    if (route.request().method() === 'PUT') {
      saved = route.request().postDataJSON()
      savedSite = new URL(route.request().url()).searchParams.get('siteId')
      return route.fulfill({ json: { siteId: savedSite, utilisationTargetPercent: '85.00', productivityTargetPercent: '100.00' } })
    }
    return route.fulfill({ json: noTargets })
  })
  await openLaborSettings(page, '/settings/labor?siteId=site-2')

  const card = page.getByTestId('kpi-targets-card')
  await card.scrollIntoViewIfNeeded()
  await expect(card.getByTestId('kpi-targets-site')).toHaveText('Gilt nur für den Standort: Graz')
  await card.getByLabel('Ziel Auslastung (%)').fill('85')
  await card.getByLabel('Ziel Leistungsgrad (%)').fill('100')
  await card.getByRole('button', { name: 'Speichern' }).click()
  await expect(page.getByText('Zielwerte gespeichert.')).toBeVisible()
  expect(saved).toEqual({ utilisationTargetPercent: 85, productivityTargetPercent: 100 })
  expect(savedSite).toBe('site-2')
  await page.waitForLoadState('networkidle')
  expect(errors, 'no console, page or API errors').toEqual([])
  await card.scrollIntoViewIfNeeded()
  await testInfo.attach('kpi-targets-saved-settings-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN a target is out of range THEN the field shows the error and nothing is sent', async ({ page }, testInfo) => {
  const errors = collectFlowErrors(page)
  let puts = 0
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => {
    if (route.request().method() === 'PUT') puts += 1
    return route.fulfill({ json: noTargets })
  })
  await openLaborSettings(page)

  const card = page.getByTestId('kpi-targets-card')
  await card.scrollIntoViewIfNeeded()
  await expect(card.getByTestId('kpi-targets-site')).toHaveText('Gilt nur für den Standort: Wien')
  await card.getByLabel('Ziel Auslastung (%)').fill('500')
  await expect(card.getByText('Zahl von 1 bis 200 eingeben.')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Speichern' })).toBeDisabled()
  expect(puts).toBe(0)
  await page.waitForLoadState('networkidle')
  expect(errors, 'no console, page or API errors').toEqual([])
  await testInfo.attach('kpi-targets-invalid-settings-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

async function expectTargetsCardInView(page: Page) {
  const card = page.getByTestId('kpi-targets-card')
  await expect(card).toBeVisible()
  await expect.poll(async () => {
    const box = await card.boundingBox()
    const height = page.viewportSize()?.height ?? 0
    return box !== null && box.y >= 0 && box.y < height
  }).toBe(true)
  const focusInOtherForm = await page.evaluate(() => {
    const active = document.activeElement
    return active !== null && active !== document.body && active.closest('form') !== null
  })
  expect(focusInOtherForm, 'scrolling to the hash must not move focus into a form').toBe(false)
  return card
}

for (const width of [375, 1280]) {
  test(`WHEN Ziel festlegen is clicked THEN the targets form is in view and the site stays chosen at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 900 })
    await openMockedKpiReport(page, report)
    await mockLaborSettingsApi(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill({ json: noTargets }))
    await page.reload() // the settings mocks list the active site; the report page cached the single mock site

    await page.getByTestId('kpi-target-missing').getByRole('link', { name: 'Ziel festlegen' }).click()
    await expect(page).toHaveURL(/\/settings\/labor\?siteId=e2e-site-id#kpi-targets$/)
    const card = await expectTargetsCardInView(page)
    await expect(card.getByTestId('kpi-targets-site')).toHaveText('Gilt nur für den Standort: Wien')
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach(`kpi-targets-anchor-click-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })

  test(`WHEN /settings/labor#kpi-targets is opened directly THEN the targets form is in view for the active site at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill({ json: noTargets }))
    await openLaborSettings(page, '/settings/labor#kpi-targets', width)

    const card = await expectTargetsCardInView(page)
    await expect(card.getByTestId('kpi-targets-site')).toHaveText('Gilt nur für den Standort: Wien')
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach(`kpi-targets-anchor-direct-active-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })

  test(`WHEN /settings/labor?siteId=site-2#kpi-targets is opened directly THEN the targets form is in view and focus stays put at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill({ json: noTargets }))
    await openLaborSettings(page, '/settings/labor?siteId=site-2#kpi-targets', width)

    const card = await expectTargetsCardInView(page)
    await expect(card.getByTestId('kpi-targets-site')).toHaveText('Gilt nur für den Standort: Graz')
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach(`kpi-targets-anchor-direct-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
