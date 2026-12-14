import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { expectNoPageScroll } from './utils/phone-layout'

/**
 * AUT-2493: the tyre-set API omits customer data without customer.read (TECH). The detail page shows the set
 * by TS number and plate, with no customer link, phone, e-mail or stray separator.
 */
const tyreSetForTech = {
  id: 'tyre-set-1',
  number: 'TS-000042',
  vehicleId: 'veh-1',
  siteId: 'site-1',
  locationId: 'loc-1',
  locationCode: 'RACK-A',
  label: 'Winter 18"',
  season: 'WINTER',
  tyreCount: 4,
  rimType: 'ALLOY',
  brand: null,
  model: null,
  dimension: '225/45 R18',
  dotCodes: [],
  treadDepthMm: null,
  conditionNotes: null,
  status: 'IN_STORAGE',
  storedSince: '2026-01-01',
  plannedSwapOn: '2026-03-01',
  binLabel: 'R3-F2-07',
  vehiclePlate: 'W-TEST-1',
  events: [],
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Tyre set detail as TECH (AUT-2493, ${viewport.width}px)`, () => {
    test.use({ viewport })

    test('WHEN TECH opens a tyre set THEN number and plate show and no customer data renders', async ({ page }, testInfo) => {
      await page.addInitScript(() => {
        localStorage.setItem('e2e-active-role', 'TECH')
        localStorage.setItem('e2e-active-site-id', 'site-1')
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
        route.fulfill({ json: [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }] }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), (route) => route.fulfill({ json: tyreSetForTech }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/veh-1'), (route) => route.fulfill({ json: { data: [] } }))

      await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/tyre-set-1')
      await waitForDeNamespace(page, 'inventory')
      await expect(page.getByRole('heading', { name: 'Winter 18"', exact: true })).toBeVisible({ timeout: 15_000 })

      const records = page.getByTestId('tyre-set-linked-records')
      await expect(records.getByRole('link', { name: 'W-TEST-1' })).toBeVisible()
      await expect(page.getByText('TS-000042').first()).toBeVisible()
      await expect(page.locator('a[href^="/customers/"]')).toHaveCount(0)
      await expect(page.locator('a[href^="tel:"]')).toHaveCount(0)
      await expect(records.locator('[aria-hidden="true"]')).toHaveCount(0)
      await expectNoPageScroll(page)
      await testInfo.attach(`tyre-set-detail-tech-no-customer-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
