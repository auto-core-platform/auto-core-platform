import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { deErrorCode } from './helpers/de-errors'
import { DE_SETTINGS } from './helpers/de-settings'
import { createMockBay, createMockListResponse } from './utils/mock-factories'

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

const activeBay = createMockBay({ id: 'bay-active', name: 'Bühne 1', sortOrder: 1 })
const inactiveBay = createMockBay({ id: 'bay-inactive', name: 'Bühne 3', sortOrder: 3, isActive: false })

async function mockBays(page: Page, deleteStatus: number) {
  const calls: string[] = []
  let deleted = false
  await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) =>
    route.fulfill(json(createMockListResponse(deleted ? [activeBay] : [activeBay, inactiveBay]))),
  )
  await page.route(/\/api\/bays\/bay-inactive$/, (route) => {
    calls.push(route.request().method())
    if (deleteStatus === 200) deleted = true
    return route.fulfill(
      deleteStatus === 200 ? json({ id: inactiveBay.id, deleted: true }) : json({ message: 'in use' }, deleteStatus),
    )
  })
  return calls
}

async function openRowMenu(page: Page, name: string) {
  await new AutoCorePage(page, DE_SETTINGS.tabs.bays).navigate('/settings/bays')
  await page.getByRole('button', { name: `Aktionen für ${name}` }).first().click()
}

for (const [width, height] of [
  [1280, 800],
  [768, 1024],
  [375, 812],
] as const) {
  test.describe(`AUT-2151 bay delete at ${width}px`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1280 })

    test('WHEN the row menu of an active bay is opened THEN it offers Deaktivieren but no Löschen', async ({ page }, testInfo) => {
      await mockBays(page, 200)
      await openRowMenu(page, 'Bühne 1')

      await expect(page.getByRole('menuitem', { name: DE_SETTINGS.legalEntities.table.deactivate, exact: true })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: DE_SETTINGS.bays.delete })).toHaveCount(0)
      await testInfo.attach(`bay-active-menu-no-delete-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN Löschen of an inactive bay is chosen THEN a confirmation comes first, cancel keeps it and confirm deletes it', async ({ page }, testInfo) => {
      const calls = await mockBays(page, 200)
      const dialog = page.getByRole('alertdialog', { name: DE_SETTINGS.bays.deleteConfirm.title })

      await openRowMenu(page, 'Bühne 3')
      await page.getByRole('menuitem', { name: DE_SETTINGS.bays.delete }).click()
      await expect(dialog).toContainText('„Bühne 3“')
      expect(calls).toEqual([])
      await testInfo.attach(`bay-delete-confirm-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: 'Abbrechen' }).click()
      await expect(dialog).toBeHidden()
      expect(calls).toEqual([])

      await page.getByRole('button', { name: 'Aktionen für Bühne 3' }).first().click()
      await page.getByRole('menuitem', { name: DE_SETTINGS.bays.delete }).click()
      await dialog.getByRole('button', { name: DE_SETTINGS.bays.deleteConfirm.confirm }).click()
      await expect.poll(() => calls).toEqual(['DELETE'])
      const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: DE_SETTINGS.bays.toast.deleted })
      await expect(toast).toBeVisible()
      await expect(toast).toHaveCSS('opacity', '1')
      await expect(page.getByText('Bühne 3')).toHaveCount(0)
      await testInfo.attach(`bay-deleted-toast-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the delete is rejected THEN an error toast shows', async ({ page }, testInfo) => {
      await mockBays(page, 409)
      await openRowMenu(page, 'Bühne 3')
      await page.getByRole('menuitem', { name: DE_SETTINGS.bays.delete }).click()
      await page
        .getByRole('alertdialog', { name: DE_SETTINGS.bays.deleteConfirm.title })
        .getByRole('button', { name: DE_SETTINGS.bays.deleteConfirm.confirm })
        .click()

      const toast = page
        .locator('[data-sonner-toast][data-type="error"]')
        .filter({ hasText: deErrorCode('HTTP_409') })
      await expect(toast).toBeVisible()
      await expect(toast).toHaveCSS('opacity', '1')
      await testInfo.attach(`bay-delete-failed-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
