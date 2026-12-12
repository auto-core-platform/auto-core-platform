import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1729: the reports page has one name in the heading, the browser title and the route announcement. */
const EMPTY_LIST = { data: [], meta: { total: 0, page: 1, limit: 20, pageCount: 1 } }

test.describe('Vehicle stock reports name (AUT-1729)', () => {
  test('heading, title and route announcement use the same name at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.route(/\/api\/vehicle-stock(\/|\?|$)/, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(EMPTY_LIST) })
    })
    await new AutoCorePage(page, '').navigate('/vehicle-stock/reports')

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fahrzeug-Auswertungen')
    await expect(page.locator('p[aria-live="polite"]')).toHaveText('Navigiert zu Fahrzeug-Auswertungen')
    await expect(page).toHaveTitle('Fahrzeug-Auswertungen - Auto Core')

    await testInfo.attach('vehicle-reports-one-name-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
