import { test, expect } from '@playwright/test'
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { mockVehicleStockReports } from './utils/vehicle-stock-reports-mocks'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

/** AUT-1729: the reports page has one name in the menu, the heading, the browser title and the route announcement. */
const NAME = 'Fahrzeug-Auswertungen'

test.describe('Vehicle stock reports name (AUT-1729)', () => {
  test('menu, heading, title and route announcement use the same name at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await ensureDefaultScopeContextHandshake(page)
    await mockVehicleStockReports(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await page.goto('/vehicle-stock/reports')

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(NAME)
    await expect(page.locator('p[aria-live="polite"]')).toHaveText(`Navigiert zu ${NAME}`)
    await expect(page).toHaveTitle(`${NAME} - Auto Core`)
    await testInfo.attach('vehicle-reports-one-name-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('navigation', { name: deNav.phoneNav.aria }).getByRole('button', { name: deNav.phoneNav.more }).click()
    const entry = page.getByRole('dialog').getByRole('link', { name: NAME, exact: true })
    await entry.scrollIntoViewIfNeeded()
    await expect(entry).toBeVisible()
    await testInfo.attach('vehicle-reports-menu-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
