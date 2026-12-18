import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_VEHICLES } from './helpers/de-vehicles'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockVehicleListItem } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-2486: a vehicle without a plate is legitimate: no hint, no blocker, and the list says "ohne Kennzeichen". */
type Vehicle = ReturnType<typeof createMockVehicleListItem>

for (const width of [375, 1280]) {
  test.describe(`Create without plate at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN a vehicle is created without plate THEN there is no warning, no blocker and the row says "ohne Kennzeichen"', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const rows: Vehicle[] = []
      const created = createMockVehicleListItem({ id: 'veh-np', make: 'VW', model: 'Golf', year: 2021, plate: null, vin: null, customer: null })
      let postedPlate: unknown = 'not-posted'
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
      await mockCursorList(page, { path: '/api/vehicles', rows })
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        postedPlate = (route.request().postDataJSON() as { plate?: string }).plate
        rows.unshift(created)
        return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-np'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(created) }),
      )

      await new AutoCorePage(page, '').navigate('/vehicles')
      await page.getByRole('button', { name: DE_VEHICLES.list.addVehicle, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.make }).fill('VW')
      await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.model }).fill('Golf')
      await dialog.getByRole('spinbutton', { name: DE_VEHICLES.dialog.year }).fill('2021')

      // Anti-criterion: no blocker and no plate hint before submitting.
      const create = dialog.getByRole('button', { name: DE_VEHICLES.dialog.create })
      await expect(create).toBeEnabled()
      await expect(dialog.getByRole('alert')).toHaveCount(0)
      await expect(dialog).not.toContainText(/Warnung|Hinweis|fehlt|ohne Kennzeichen|Kennzeichen (ist|wird) (erforderlich|empfohlen)/i)
      await expect(dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.plate })).not.toHaveAttribute('aria-required', 'true')
      await testInfo.attach(`vehicles-create-no-plate-dialog-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await create.click()
      await expect(dialog).toBeHidden()
      expect(postedPlate === undefined || postedPlate === '' || postedPlate === null).toBe(true)

      const row = page.locator('[data-table-row="true"]', { hasText: 'VW Golf' })
      await expect(row).toBeVisible()
      await expect(row).toContainText('ohne Kennzeichen')
      await expect(row).not.toContainText('— —')
      await testInfo.attach(`vehicles-create-no-plate-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}
