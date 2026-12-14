import { test, expect, type Page, type TestInfo } from '@playwright/test'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import seeded from './fixtures/workshop-kpi-ui-audit-seed.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-2087: the KPI report and the dashboard card with the values the UI audit seed produces.
 * The API answers are captured from a real `npm run db:seed:ui-audit` run (see `capturedWith` in the
 * fixture); the backend e2e `ui-audit-labor.e2e-spec.ts` checks the same values against the database.
 */

// The capture day, so the report's default range (last 30 days) and the card's months match the fixture.
const CAPTURE_TIME = new Date('2026-12-06T10:00:00+01:00')
const SITE = { id: 'site-main', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }
const MECHANICS = seeded.report.data.map((row) => row.mechanic_name)

async function mockSeededApi(page: Page) {
  await page.clock.setFixedTime(CAPTURE_TIME)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill({ json: { siteId: 'site-1', utilisationTargetPercent: null, productivityTargetPercent: null } }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/), (route) => {
    const from = new URL(route.request().url()).searchParams.get('from')
    const body =
      from === seeded.currentMonth.meta.from
        ? seeded.currentMonth
        : from === seeded.previousMonth.meta.from
          ? seeded.previousMonth
          : seeded.report
    return route.fulfill({ json: body })
  })
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

test.describe('AUT-2087: workshop KPIs with UI audit seed data', () => {
  test('the captured seed answers have values above zero for every mechanic', () => {
    for (const report of [seeded.report, seeded.previousMonth]) {
      expect(report.data.map((row) => row.mechanic_name)).toEqual(MECHANICS)
      for (const row of report.data) {
        expect(Number(row.utilisation_percent)).toBeGreaterThan(0)
        expect(Number(row.productivity_percent)).toBeGreaterThan(0)
        expect(Number(row.sold_hours)).toBeGreaterThan(0)
      }
    }
    for (const report of [seeded.currentMonth, seeded.previousMonth]) {
      expect(Number(report.totals.utilisation_percent)).toBeGreaterThan(0)
      expect(Number(report.totals.productivity_percent)).toBeGreaterThan(0)
    }
  })

  test('WHEN the KPI report opens on seeded data THEN every mechanic row shows utilisation, efficiency and sold hours', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockSeededApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

    for (const mechanic of MECHANICS) {
      const row = page.getByRole('row', { name: new RegExp(mechanic!) })
      await expect(row).toBeVisible()
      await expect(row).not.toContainText('—')
    }
    await attach(page, testInfo, 'aut2087-workshop-kpis-seeded-de-1280')
  })

  test('WHEN the dashboard opens on seeded data THEN the KPI card shows this and last month', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockSeededApi(page)
    await new AutoCorePage(page, '').navigate('/dashboard')

    const card = page.locator('div.rounded-xl').filter({ hasText: workshopDe.kpi.title }).last()
    await expect(card.getByText(workshopDe.kpi.utilisation)).toBeVisible()
    await expect(card.getByText(workshopDe.kpi.productivity)).toBeVisible()
    await expect(card).not.toContainText('—')
    await card.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'aut2087-dashboard-kpi-card-seeded-de-1280')
    await testInfo.attach('aut2087-dashboard-kpi-card-only-de-1280', {
      body: await card.screenshot(),
      contentType: 'image/png',
    })
  })
})
