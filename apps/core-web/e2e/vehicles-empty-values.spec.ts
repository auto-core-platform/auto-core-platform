import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockVehicleListItem } from './utils/mock-factories'

/** AUT-1763: an empty VIN, plate and customer show the same muted dash in the vehicle list. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

for (const width of [375, 1280]) {
  test.describe(`Vehicle list empty values at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN VIN, plate and customer are empty THEN the row shows dashes and no "k. A."', async ({ page }, testInfo) => {
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
        route.fulfill(
          json({
            data: [createMockVehicleListItem({ id: 'veh-empty', make: 'Fiat', model: 'Panda', vin: null, plate: null, customer: null } as never)],
            meta: { total: 1, page: 1, limit: 10, pageCount: 1 },
          }),
        ),
      )
      await new AutoCorePage(page, '').navigate('/vehicles')

      const row = page.locator('[data-table-row="true"]').first()
      await expect(row).toContainText('Fiat Panda')
      await expect(row.getByText('—').first()).toBeVisible()
      await expect(row).not.toContainText('k. A.')

      await testInfo.attach(`vehicles-empty-values-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
