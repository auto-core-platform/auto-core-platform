import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { deErrorCode } from './helpers/de-errors'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { waitForDeNamespace } from './helpers/wait-for-i18n'

/** AUT-2565: location codes allow only A-Z, 0-9 and "-", are upper-cased while typing and fail at the field. */
const FORM = DE_SETTINGS.storageLocations.form

async function openLocations(page: Page, posted: unknown[] = []) {
  await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
  await mockSettingsBootstrap(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), (route) => route.fulfill({ json: [] }))
  await page.route(/\/api\/inventory\/locations(\/[^/?]+)?(\?.*)?$/, (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [] })
    posted.push(route.request().postDataJSON())
    return route.fulfill({ status: 201, json: { id: 'new-loc', ...route.request().postDataJSON() } })
  })
  await new AutoCorePage(page, 'Lagerorte').navigate('/settings/locations')
  await waitForDeNamespace(page, 'settings')
}

const submit = (page: Page) => page.getByRole('button', { name: FORM.submit })

for (const width of [375, 1280] as const) {
  test.describe(`AUT-2565 Lagerort-Code (${width}px)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('leeres Formular: Anlegen deaktiviert, Grund steht darunter', async ({ page }, testInfo) => {
      await openLocations(page)
      await expect(submit(page)).toBeDisabled()
      await expect(page.getByTestId('disabled-reason')).toHaveText('Fehlt: Name, Kürzel')
      await testInfo.attach(`location-empty-form-disabled-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('Code „vie-bin-01“ wird als „VIE-BIN-01“ gesendet', async ({ page }, testInfo) => {
      const posted: unknown[] = []
      await openLocations(page, posted)
      await page.getByLabel(FORM.name).fill('Fach 1')
      await page.getByLabel(FORM.code, { exact: true }).fill('vie-bin-01')
      await expect(page.getByLabel(FORM.code, { exact: true })).toHaveValue('VIE-BIN-01')
      await expect(submit(page)).toBeEnabled()
      await testInfo.attach(`location-code-uppercased-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await submit(page).click()
      await expect.poll(() => posted).toEqual([expect.objectContaining({ code: 'VIE-BIN-01' })])
    })

    test('Code mit Umlaut, Sonderzeichen oder Leerzeichen: Meldung am Feld, Anlegen deaktiviert', async ({ page }, testInfo) => {
      const posted: unknown[] = []
      await openLocations(page, posted)
      await page.getByLabel(FORM.name).fill('Fach 3')
      await page.getByLabel(FORM.code, { exact: true }).fill('qa24 r8 fach 3 ä!')
      await expect(page.getByRole('alert').filter({ hasText: deErrorCode('LOCATION_CODE_INVALID_CHARS') })).toBeVisible()
      await expect(submit(page)).toBeDisabled()
      await expect(page.getByTestId('disabled-reason')).toBeVisible()
      await testInfo.attach(`location-code-invalid-chars-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(posted).toEqual([])
    })
  })
}
