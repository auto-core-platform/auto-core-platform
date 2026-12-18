import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { createMockBay, createMockListResponse } from './utils/mock-factories'

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

const lift = createMockBay({ id: 'bay-lift', name: 'Bühne 1', kind: 'LIFT', sortOrder: 0 })

/** Mocks the bay list and records every POST body; `failCreate` answers the create with a 500. */
async function mockBays(page: Page, options: { failCreate?: boolean } = {}) {
  const bays = [lift]
  const posted: unknown[] = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      posted.push(request.postDataJSON())
      if (options.failCreate) return route.fulfill(json({ message: 'boom' }, 500))
      const body = request.postDataJSON() as { name: string; kind: 'LIFT' | 'ALIGNMENT' | 'WASH' | 'OTHER' }
      const created = createMockBay({ id: 'bay-new', name: body.name, kind: body.kind, sortOrder: bays.length })
      bays.push(created)
      return route.fulfill(json(created, 201))
    }
    return route.fulfill(json(createMockListResponse(bays)))
  })
  return posted
}

async function openCreateDialog(page: Page) {
  await new AutoCorePage(page, DE_SETTINGS.tabs.bays).navigate('/settings/bays')
  await page.getByRole('button', { name: DE_SETTINGS.bays.createButton }).click()
  return page.getByRole('dialog', { name: DE_SETTINGS.bays.dialog.title })
}

for (const width of [1280, 375]) {
  test.describe(`AUT-2153 bay kind at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN an alignment rig is created THEN the kind is sent without a sort order and the bay is listed with its kind', async ({ page }, testInfo) => {
      const posted = await mockBays(page)
      const dialog = await openCreateDialog(page)

      await expect(dialog.getByLabel(DE_SETTINGS.bays.dialog.kind)).toBeVisible()
      await expect(dialog.getByText('Sortierreihenfolge')).toHaveCount(0)
      await dialog.getByLabel(DE_SETTINGS.bays.dialog.name).fill('Achsmessstand 1')
      await dialog.getByRole('combobox', { name: DE_SETTINGS.bays.dialog.kind }).click()
      await page.getByRole('option', { name: DE_SETTINGS.bays.kinds.ALIGNMENT }).click()
      await testInfo.attach(`bay-create-kind-chosen-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await dialog.getByRole('button', { name: DE_SETTINGS.bays.dialog.create }).click()

      await expect(dialog).toHaveCount(0)
      expect(posted).toEqual([{ name: 'Achsmessstand 1', kind: 'ALIGNMENT', isActive: true }])
      await expect(page.getByText('Achsmessstand 1').first()).toBeVisible()
      await expect(page.getByRole('combobox', { name: DE_SETTINGS.bays.columns.kind }).last()).toContainText(
        DE_SETTINGS.bays.kinds.ALIGNMENT,
      )
      await testInfo.attach(`bay-list-with-kind-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN creating the bay fails THEN an error toast shows and the dialog stays open', async ({ page }, testInfo) => {
      await mockBays(page, { failCreate: true })
      const dialog = await openCreateDialog(page)

      await dialog.getByLabel(DE_SETTINGS.bays.dialog.name).fill('Waschplatz 1')
      await dialog.getByRole('button', { name: DE_SETTINGS.bays.dialog.create }).click()

      const toast = page.locator('[data-sonner-toast][data-type="error"]')
      await expect(toast).toBeVisible()
      await expect(toast).toHaveCSS('opacity', '1')
      await expect(dialog).toBeVisible()
      await testInfo.attach(`bay-create-failed-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}

test('AUT-2617: the bay dialog shows no subtitle under the title', async ({ page }, testInfo) => {
  await mockBays(page)
  const dialog = await openCreateDialog(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Einen physischen Werkstatt-Arbeitsplatz hinzufügen.')).toHaveCount(0)
  await expect(dialog.getByLabel(DE_SETTINGS.bays.dialog.name)).toBeVisible()
  await testInfo.attach('bay-dialog-no-subtitle-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
