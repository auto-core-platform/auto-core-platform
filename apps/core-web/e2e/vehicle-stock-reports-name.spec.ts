import { test, expect, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

/** AUT-1729: the reports page has one name in the heading, the browser title and the route announcement. */
const META = { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 }
const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

test.describe('Vehicle stock reports name (AUT-1729)', () => {
  test('heading, title and route announcement use the same name at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await ensureDefaultScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => json(route, []))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => json(route, []))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
      json(route, { data: [], meta: META, summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} } }),
    )
    await page.goto('/vehicle-stock/reports')

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fahrzeug-Auswertungen')
    await expect(page.locator('p[aria-live="polite"]')).toHaveText('Navigiert zu Fahrzeug-Auswertungen')
    await expect(page).toHaveTitle('Fahrzeug-Auswertungen - Auto Core')

    await testInfo.attach('vehicle-reports-one-name-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
