import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { collectBrowserErrors, mockWorkshopKpiApi } from './fixtures/workshop-kpi'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2240: the dashboard workshop card shows labour revenue, billed hours and billed orders. All API calls are mocked, "today" is 06.12.2026. */

const STOCK_AGE = AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age')

async function openDashboard(page: Page, width: number, permissionsOverride?: string[]) {
  await page.setViewportSize({ width, height: 900 })
  if (permissionsOverride) {
    await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), permissionsOverride)
  }
  await mockWorkshopKpiApi(page, [])
  await page.route(STOCK_AGE, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' } }) }),
  )
  await page.goto('/dashboard')
  const card = page.locator('div.rounded-xl').filter({ hasText: workshopDe.kpi.title }).last()
  await expect(card.getByText(workshopDe.kpi.soldHours)).toBeVisible()
  return card
}

async function attachCard(page: Page, testInfo: TestInfo, card: ReturnType<Page['locator']>, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await card.scrollIntoViewIfNeeded()
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const width of [390, 768]) {
  test(`dashboard workshop card shows revenue, hours and orders without overflow at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    const card = await openDashboard(page, width)

    await expect(card.getByText(workshopDe.kpi.laborRevenue)).toBeVisible()
    await expect(card.getByText(/11\.801,60/)).toBeVisible()
    await expect(card.getByText(/58\.342,40/)).toBeVisible()
    await expect(card.getByText(workshopDe.kpi.closedOrders)).toBeVisible()
    await attachCard(page, testInfo, card, `dashboard-workshop-kpi-revenue-de-${width}`)
    expect(errors).toEqual([])
  })
}

test('role without revenue right sees hours and orders but no amounts at 390px', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page)
  const card = await openDashboard(page, 390, ['report.workshop_kpi.read', 'workshop.order.read'])

  await expect(card.getByText(workshopDe.kpi.closedOrders)).toBeVisible()
  await expect(card.getByText(/92,2 h/)).toBeVisible()
  await expect(card.getByText(workshopDe.kpi.laborRevenue)).toHaveCount(0)
  await expect(card.getByText('€')).toHaveCount(0)
  await attachCard(page, testInfo, card, 'dashboard-workshop-kpi-no-revenue-de-390')
  expect(errors).toEqual([])
})
