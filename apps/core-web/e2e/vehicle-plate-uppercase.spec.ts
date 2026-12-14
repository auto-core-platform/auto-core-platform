import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_VEHICLES } from './helpers/de-vehicles'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockVehicleListItem } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-1749: the plate is upper-cased while typing, sent in canonical form and shown that way in the list. */
test.describe('Vehicle plate input (AUT-1749)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN a vehicle is saved with "w 777 ua" THEN the request carries "W 777 UA" and the list shows it', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const rows: ReturnType<typeof createMockVehicleListItem>[] = []
    let postedPlate: unknown = null
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await mockCursorList(page, { path: '/api/vehicles', rows })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      postedPlate = (route.request().postDataJSON() as { plate?: string }).plate
      const created = createMockVehicleListItem({ id: 'veh-777', make: 'Skoda', model: 'Kodiaq', year: 2022, plate: String(postedPlate) })
      rows.unshift(created)
      // The created vehicle is loaded once so it stays visible wherever the sort puts it (AUT-2289).
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-777'), (detail) => detail.fulfill({ json: created }))
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
    })

    const dialog = page.getByRole('dialog')

    await test.step('typing "w 777 ua" shows "W 777 UA" in the plate field', async () => {
      await new AutoCorePage(page, '').navigate('/vehicles')
      await page.getByRole('button', { name: DE_VEHICLES.list.addVehicle, exact: true }).click()
      const plate = dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.plate })
      await plate.fill('w 777 ua')
      await expect(plate).toHaveValue('W 777 UA')
      await testInfo.attach('aut1749-plate-uppercase-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })

    await test.step('saving sends "W 777 UA" and the list shows it', async () => {
      await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.make }).fill('Skoda')
      await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.model }).fill('Kodiaq')
      await dialog.getByRole('spinbutton', { name: DE_VEHICLES.dialog.year }).fill('2020')
      await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.plate }).fill('w 777 ua')
      await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()

      const row = page.locator('[data-table-row="true"]', { hasText: 'Skoda Kodiaq' })
      await expect(row).toContainText('W 777 UA')
      expect(postedPlate).toBe('W 777 UA')
      await testInfo.attach('aut1749-plate-saved-list-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })
    expect(errors).toEqual([])
  })
})
