import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { waitForDeNamespace } from './helpers/wait-for-i18n'

/** AUT-2562: name and code are shown once; the code badge only appears when the name does not already contain it. */
const TOTE = { id: 'loc-tote', name: 'VIE-TOTE-01', code: 'VIE-TOTE-01', type: 'staging_tote', parent_id: 'loc-wh', children: [] }
const SHELF = { id: 'loc-shelf', name: 'Regal A12', code: 'A1', type: 'shelf', parent_id: 'loc-wh', children: [] }
const WH = { id: 'loc-wh', name: 'Hauptlager', code: 'WH-1', type: 'warehouse', parent_id: null, children: [TOTE, SHELF] }

for (const viewport of [{ name: '1280', width: 1280, height: 900 }, { name: '375', width: 375, height: 812 }]) {
  test.describe(`AUT-2562 Lagerorte kompakt (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('WHEN name and code are equal THEN the code appears once; a code that is only part of a word stays visible', async ({ page }, testInfo) => {
      await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
      await mockSettingsBootstrap(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), (route) => route.fulfill({ json: [WH] }))
      await new AutoCorePage(page, 'Lagerorte').navigate('/settings/locations')
      await waitForDeNamespace(page, 'settings')

      await expect(page.getByText('VIE-TOTE-01', { exact: true })).toHaveCount(1)
      await expect(page.getByText('Regal A12', { exact: true })).toBeVisible()
      await expect(page.getByText('A1', { exact: true })).toBeVisible()
      await testInfo.attach(`locations-name-code-once-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
