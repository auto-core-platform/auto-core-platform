import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_COMMON } from './helpers/de-common'
import { DE_VEHICLES } from './helpers/de-vehicles'
import { expectListPeekForRecord } from './helpers/peek-list'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockVehicleListItem } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-1742: a created vehicle turns into a real, clickable row without a manual "Liste aktualisieren". */
type Vehicle = ReturnType<typeof createMockVehicleListItem>

async function fillAndSubmit(page: Page) {
  await new AutoCorePage(page, '').navigate('/vehicles')
  await page.getByRole('button', { name: DE_VEHICLES.list.addVehicle, exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.make }).fill('Skoda')
  await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.model }).fill('Octavia')
  await dialog.getByRole('spinbutton', { name: DE_VEHICLES.dialog.year }).fill('2020')
  await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()
}

test.describe('Vehicle create replaces the pending row (AUT-1742)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN a vehicle is created THEN the pending row becomes the server row and opens', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const rows: Vehicle[] = []
    const created = createMockVehicleListItem({ id: 'veh-new', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'W-1742' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await mockCursorList(page, { path: '/api/vehicles', rows })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      rows.unshift(created)
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-new'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(created) }),
    )

    await fillAndSubmit(page)

    const row = page.locator('[data-table-row="true"]', { hasText: 'Skoda Octavia' })
    await expect(row).toBeVisible()
    await expect(row).not.toHaveAttribute('aria-disabled', 'true', { timeout: 1000 })
    await testInfo.attach('aut1742-vehicle-created-real-row-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await row.click()
    await expectListPeekForRecord(page, 'veh-new', /Skoda Octavia/)
    await testInfo.attach('aut1742-vehicle-created-opened-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  for (const status of [400, 409]) {
    test(`WHEN the server answers ${status} THEN the row keeps the entered values with the error and Dismiss`, async ({ page }, testInfo) => {
      await mockCursorList(page, { path: '/api/vehicles', rows: [] })
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ message: 'refused' }) })
      })

      await fillAndSubmit(page)

      const alert = page.getByRole('alert').filter({ hasText: DE_VEHICLES.dialog.saveFailed })
      await expect(alert).toBeVisible()
      await expect(page.locator('[data-table-row="true"]', { hasText: 'Skoda Octavia' })).toBeVisible()
      await testInfo.attach(`aut1742-vehicle-create-error-${status}-de-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await alert.getByRole('button', { name: DE_COMMON.dataTable.loading.dismiss }).click()
      await expect(alert).toBeHidden()
    })
  }
})
