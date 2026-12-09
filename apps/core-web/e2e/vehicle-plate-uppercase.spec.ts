import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_VEHICLES } from './helpers/de-vehicles'
import { mockCursorList } from './utils/cursor-list-mock'
import { trackErrors } from './utils/track-errors'

/** AUT-1749: the plate field shows upper-case letters while typing. */
test.describe('Vehicle plate input (AUT-1749)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN "w 777 ua" is typed THEN the field shows "W 777 UA"', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await mockCursorList(page, { path: '/api/vehicles', rows: [] })
    await new AutoCorePage(page, '').navigate('/vehicles')
    await page.getByRole('button', { name: DE_VEHICLES.list.addVehicle, exact: true }).click()
    const dialog = page.getByRole('dialog')
    const plate = dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.plate })
    await plate.fill('w 777 ua')
    await expect(plate).toHaveValue('W 777 UA')
    await testInfo.attach('aut1749-plate-uppercase-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
