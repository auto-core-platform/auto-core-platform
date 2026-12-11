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

type Case = {
  title: string
  tree: unknown[]
  reject: { code: string; message: string; stockCount?: string }
  expected: string
  slug: string
  act: (page: Page) => Promise<void>
}

async function submitBinUnderBin(page: Page) {
  await page.getByLabel(FORM.name).fill('Fach 2')
  await page.getByLabel(FORM.code, { exact: true }).fill('F-2')
  await page.getByLabel(FORM.type).click()
  await page.getByRole('option', { name: DE_SETTINGS.storageLocations.types.bin, exact: true }).click()
  await page.getByLabel(FORM.parent).click()
  await page.getByRole('option', { name: /Fach 1/ }).click()
  await page.getByRole('button', { name: FORM.submit }).click()
}

async function deleteShelf(page: Page) {
  await page.getByRole('button', { name: 'Lagerort Regal A (R-A) löschen' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Löschen', exact: true }).click()
}

const CASES: Case[] = [
  {
    title: 'Fach unter Fach nennt den Grund',
    tree: [BIN],
    reject: { code: 'LOCATION_PARENT_TYPE_INVALID', message: 'x' },
    expected: deErrorCode('LOCATION_PARENT_TYPE_INVALID'),
    slug: 'bin-under-bin-rejected',
    act: submitBinUnderBin,
  },
  {
    title: 'Löschen mit Bestand nennt die Menge',
    tree: [SHELF],
    reject: { code: 'LOCATION_HAS_STOCK', message: 'x', stockCount: '3' },
    expected: deErrorCode('LOCATION_HAS_STOCK').replace('{{stockCount}}', '3'),
    slug: 'delete-with-stock-rejected',
    act: deleteShelf,
  },
  {
    title: 'Löschen mit Unterorten nennt den Grund',
    tree: [SHELF],
    reject: { code: 'LOCATION_HAS_CHILDREN', message: 'x' },
    expected: deErrorCode('LOCATION_HAS_CHILDREN'),
    slug: 'delete-with-children-rejected',
    act: deleteShelf,
  },
]

test.describe('AUT-2160: Lagerorte, abgelehnte Aktionen', () => {
  for (const c of CASES) {
    test(c.title, async ({ page }, testInfo) => {
      await openLocations(page, c.tree, c.reject)
      await c.act(page)
      const toast = page.locator('[data-sonner-toast]').filter({ hasText: c.expected })
      await expect(toast).toBeVisible()
      await expect(toast).toHaveAttribute('data-mounted', 'true')
      await expect(page.getByText(GENERIC)).toHaveCount(0)
      // Wait until the slide-in animation has finished and the toast lies inside the viewport.
      await expect
        .poll(async () => {
          const box = await toast.boundingBox()
          const viewport = page.viewportSize()
          return Boolean(box && viewport && box.y >= 0 && box.y + box.height <= viewport.height
            && box.x >= 0 && box.x + box.width <= viewport.width)
        })
        .toBe(true)
      await page.waitForTimeout(500)
      await testInfo.attach(`locations-${c.slug}-de`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    })
  }
})
