import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { waitForDeNamespace } from './helpers/wait-for-i18n'

/** AUT-2161: the parent select offers only allowed types and marks the parent as required per type. */
const FORM = DE_SETTINGS.storageLocations.form
const TYPES = DE_SETTINGS.storageLocations.types
const BIN = { id: 'loc-bin', name: 'Fach 1', code: 'F-1', type: 'bin', parent_id: 'loc-shelf', children: [] }
const SHELF = { id: 'loc-shelf', name: 'Regal A', code: 'R-A', type: 'shelf', parent_id: 'loc-wh', children: [BIN] }
const WH = { id: 'loc-wh', name: 'Hauptlager', code: 'WH-1', type: 'warehouse', parent_id: null, children: [SHELF] }

async function open(page: Page, tree: unknown[]) {
  await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
  await mockSettingsBootstrap(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), (route) => route.fulfill({ json: tree }))
  await new AutoCorePage(page, 'Lagerorte').navigate('/settings/locations')
  await waitForDeNamespace(page, 'settings')
}

async function chooseType(page: Page, type: string) {
  await page.getByLabel(FORM.type).click()
  await page.getByRole('option', { name: type, exact: true }).click()
}

for (const viewport of [{ name: 'desktop', width: 1280, height: 900 }, { name: '375', width: 375, height: 812 }]) {
  test.describe(`AUT-2161 Lagerort-Elternauswahl (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('Fach bietet nur Lager, Gang und Regal und nennt den Pflicht-Elternort', async ({ page }, testInfo) => {
      await open(page, [WH])
      await chooseType(page, TYPES.bin)
      await page.getByLabel(FORM.parent).click()
      await expect(page.getByRole('option', { name: /Fach 1/ })).toHaveCount(0)
      await expect(page.getByRole('option', { name: /Regal A/ })).toBeVisible()
      await expect(page.getByRole('option', { name: /Hauptlager/ })).toBeVisible()
      await expect(page.getByRole('option', { name: FORM.parentNone })).toHaveCount(0)
      await testInfo.attach(`locations-parent-bin-options-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('Regal ohne Elternort kann nicht abgesendet werden', async ({ page }, testInfo) => {
      await open(page, [WH])
      await chooseType(page, TYPES.shelf)
      await expect(page.getByText('Pflicht. Erlaubt: Gang, Lager.')).toBeVisible()
      await expect(page.getByRole('button', { name: FORM.submit })).toBeDisabled()
      await testInfo.attach(`locations-parent-shelf-required-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('Lager braucht keinen Elternort', async ({ page }, testInfo) => {
      await open(page, [])
      await page.getByLabel(FORM.name).fill('Neu')
      await page.getByLabel(FORM.code, { exact: true }).fill('N-1')
      await expect(page.getByLabel(FORM.parent)).toBeDisabled()
      await expect(page.getByRole('button', { name: FORM.submit })).toBeEnabled()
      await testInfo.attach(`locations-parent-warehouse-root-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
