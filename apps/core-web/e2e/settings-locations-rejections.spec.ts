import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { deErrorCode } from './helpers/de-errors'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { waitForDeNamespace } from './helpers/wait-for-i18n'

/** AUT-2160: rejected location actions name their reason instead of the generic HTTP_400 copy. */
const FORM = DE_SETTINGS.storageLocations.form
const GENERIC = 'Die Anfrage konnte nicht verarbeitet werden.'
const SHELF = { id: 'loc-shelf', name: 'Regal A', code: 'R-A', type: 'shelf', parent_id: null, children: [] }
const BIN = { id: 'loc-bin', name: 'Fach 1', code: 'F-1', type: 'bin', parent_id: null, children: [] }

async function openLocations(page: Page, tree: unknown[], reject: { code: string; message: string; stockCount?: string }) {
  await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
  await mockSettingsBootstrap(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), (route) => route.fulfill({ json: tree }))
  await page.route(/\/api\/inventory\/locations(\/[^/?]+)?(\?.*)?$/, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: tree })
      : route.fulfill({ status: 400, json: { statusCode: 400, ...reject } }))
  await new AutoCorePage(page, 'Lagerorte').navigate('/settings/locations')
  await waitForDeNamespace(page, 'settings')
}

test.describe('AUT-2160: Lagerorte, abgelehnte Aktionen', () => {
  test('Fach unter Fach nennt den Grund', async ({ page }, testInfo) => {
    await openLocations(page, [BIN], { code: 'LOCATION_PARENT_TYPE_INVALID', message: 'x' })
    await page.getByLabel(FORM.name).fill('Fach 2')
    await page.getByLabel(FORM.code, { exact: true }).fill('F-2')
    await page.getByLabel(FORM.type).click()
    await page.getByRole('option', { name: DE_SETTINGS.storageLocations.types.bin, exact: true }).click()
    await page.getByLabel(FORM.parent).click()
    await page.getByRole('option', { name: /Fach 1/ }).click()
    await page.getByRole('button', { name: FORM.submit }).click()
    await expect(page.getByText(deErrorCode('LOCATION_PARENT_TYPE_INVALID'))).toBeVisible()
    await expect(page.getByText(GENERIC)).toHaveCount(0)
    await testInfo.attach('locations-bin-under-bin-rejected-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('Löschen mit Bestand nennt die Menge', async ({ page }, testInfo) => {
    await openLocations(page, [SHELF], { code: 'LOCATION_HAS_STOCK', message: 'x', stockCount: '3' })
    page.once('dialog', (d) => d.accept())
    await page.getByRole('button', { name: 'Lagerort Regal A (R-A) löschen' }).click()
    await expect(page.getByText(deErrorCode('LOCATION_HAS_STOCK').replace('{{stockCount}}', '3'))).toBeVisible()
    await expect(page.getByText(GENERIC)).toHaveCount(0)
    await testInfo.attach('locations-delete-with-stock-rejected-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('Löschen mit Unterorten nennt den Grund', async ({ page }, testInfo) => {
    await openLocations(page, [SHELF], { code: 'LOCATION_HAS_CHILDREN', message: 'x' })
    page.once('dialog', (d) => d.accept())
    await page.getByRole('button', { name: 'Lagerort Regal A (R-A) löschen' }).click()
    await expect(page.getByText(deErrorCode('LOCATION_HAS_CHILDREN'))).toBeVisible()
    await expect(page.getByText(GENERIC)).toHaveCount(0)
    await testInfo.attach('locations-delete-with-children-rejected-de', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
