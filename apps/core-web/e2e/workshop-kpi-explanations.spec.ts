import { test, expect, type Page } from '@playwright/test'
import seeded from './fixtures/workshop-kpi-ui-audit-seed.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'

/** AUT-1985: every KPI column explains itself (formula + source), "Gebucht" is "Gestempelt (Aufträge)", page description shown. */

const SITE = { id: 'site-main', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }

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
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill({ json: seeded.report }))
}

test.describe('AUT-1985: KPI explanations', () => {
  test('WHEN the report opens THEN the description is visible and "Gebucht" is renamed (1280)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    await expect(page.getByText(/Auslastung, Leistungsgrad und Lagerumschlag\./)).toBeVisible()
    const table = page.getByRole('table').first()
    await expect(table.getByRole('columnheader', { name: /Gestempelt \(Aufträge\)/ })).toBeVisible()
    await expect(table.getByText('Gebucht')).toHaveCount(0)
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach('aut1985-kpi-description-renamed-column-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN keyboard focus reaches the Auslastung tile info icon THEN the formula shows (375)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 900 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    const hint = page.getByTestId('kpi-tile-utilisation-hint')
    await hint.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: /Erklärung: Auslastung/ })).toContainText('gestempelte Zeit ÷ verfügbare Zeit')
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach('aut1985-kpi-utilisation-formula-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the table column hints are opened THEN Auslastung, Leistungsgrad and Lagerumschlag formulas show (1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    await page.getByTestId('kpi-hint-utilisation').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: /Erklärung: Auslastung/ })).toContainText('gestempelte Zeit ÷ verfügbare Zeit')
    await page.keyboard.press('Escape')
    await page.getByTestId('kpi-hint-productivity').click()
    await expect(page.getByText('Leistungsgrad = fakturierte Stunden ÷ gestempelte Zeit.')).toBeVisible()
    await testInfo.attach('aut1985-kpi-productivity-formula-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.press('Escape')
    await page.getByTestId('kpi-hint-turnover').click()
    await expect(page.getByText(/Umschlag = Verbrauchskosten/)).toBeVisible()
  })
})
