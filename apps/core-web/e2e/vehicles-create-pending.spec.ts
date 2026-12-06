import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_VEHICLES } from './helpers/de-vehicles'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockVehicleListItem } from './utils/mock-factories'

/** AUT-1742: a created vehicle turns into a real, clickable row without a manual "Liste aktualisieren". */
test.describe('Vehicle create replaces the pending row (AUT-1742)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN a vehicle is created THEN the pending row becomes the server row and opens', async ({ page }, testInfo) => {
    const rows: ReturnType<typeof createMockVehicleListItem>[] = []
    await mockCursorList(page, { path: '/api/vehicles', rows })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      const body = route.request().postDataJSON() as { make: string; model: string; year: number }
      const created = createMockVehicleListItem({ id: 'veh-new', make: body.make, model: body.model, year: body.year, plate: 'W-1742' })
      rows.unshift(created)
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
    })

    await new AutoCorePage(page, '').navigate('/vehicles')
    await page.getByRole('button', { name: DE_VEHICLES.list.addVehicle, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.make }).fill('Skoda')
    await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.model }).fill('Octavia')
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()

    const row = page.locator('[data-table-row="true"]', { hasText: 'Skoda Octavia' })
    await expect(row).toBeVisible()
    await expect(row).not.toHaveAttribute('aria-disabled', 'true', { timeout: 1500 })
    await testInfo.attach('aut1742-vehicle-created-real-row-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await row.click()
    await expect(page).not.toHaveURL(/\/vehicles$/)
  })
})
