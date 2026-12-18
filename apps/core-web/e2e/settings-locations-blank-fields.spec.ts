import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { deErrorCode } from './helpers/de-errors'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { waitForDeNamespace } from './helpers/wait-for-i18n'

/** AUT-2162: whitespace-only name/code is rejected with field errors and the form keeps the inputs. */
const FORM = DE_SETTINGS.storageLocations.form
const BLANK = {
  statusCode: 400,
  code: 'LOCATION_VALIDATION_FAILED',
  message: ['name must not be blank', 'code must not be blank'],
  field_issues: [
    { field: 'name', code: 'LOCATION_FIELD_BLANK' },
    { field: 'code', code: 'LOCATION_FIELD_BLANK' },
  ],
}

async function openLocations(page: Page) {
  await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
  await mockSettingsBootstrap(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), (route) => route.fulfill({ json: [] }))
  await page.route(/\/api\/inventory\/locations(\/[^/?]+)?(\?.*)?$/, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.fulfill({ status: 400, json: BLANK }))
  await new AutoCorePage(page, 'Lagerorte').navigate('/settings/locations')
  await waitForDeNamespace(page, 'settings')
}

for (const width of [375, 1280] as const) {
  test(`Leerzeichen-Name und -Code zeigen Feldfehler und behalten die Eingaben (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await openLocations(page)
    await page.getByLabel(FORM.name).fill('   ')
    await page.getByLabel(FORM.code, { exact: true }).fill('   ')
    await page.getByRole('button', { name: FORM.submit }).click()
    await expect(page.getByRole('alert').filter({ hasText: deErrorCode('LOCATION_FIELD_BLANK') })).toHaveCount(2)
    await expect(page.getByLabel(FORM.name)).toHaveValue('   ')
    await expect(page.getByLabel(FORM.code, { exact: true })).toHaveValue('   ')
    await testInfo.attach(`location-blank-fields-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-2637: WHEN the location form opens THEN the name has focus and the second field is called "Kürzel"', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 })
    await openLocations(page)
    await expect(page.getByLabel(FORM.name)).toBeFocused()
    await expect(page.getByLabel('Kürzel', { exact: true })).toBeVisible()
    await expect(page.getByText('Code (eindeutig)')).toHaveCount(0)
    await expect(page.getByText('Fehlt: Name, Kürzel')).toBeVisible()
    await testInfo.attach('location-create-focus-kuerzel-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
