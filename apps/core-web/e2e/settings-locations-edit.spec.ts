import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { trackFlowErrors } from './helpers/flow-errors'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'

const S = DE_SETTINGS.storageLocations

type Loc = Record<string, unknown> & { id: string; parent_id: string | null; is_active: boolean }

const flat = (): Loc[] => [
  { id: 'wh-1', name: 'Hauptlager', code: 'WH-1', type: 'warehouse', parent_id: null, is_active: true },
  { id: 'wh-2', name: 'Zweitlager', code: 'WH-2', type: 'warehouse', parent_id: null, is_active: true },
  { id: 'shelf-1', name: 'Regal Tippfehler', code: 'R-1', type: 'shelf', parent_id: 'wh-1', is_active: true },
]

function toTree(rows: Loc[], includeInactive: boolean, parentId: string | null = null): unknown[] {
  return rows
    .filter((row) => row.parent_id === parentId && (includeInactive || row.is_active))
    .map((row) => ({ ...row, children: toTree(rows, includeInactive, row.id) }))
}

/** In-memory location store: PATCH/DELETE mutate it, the tree hides inactive rows unless asked. */
async function mockLocations(page: Page, options: { patchError?: string; stockedBin?: boolean } = {}) {
  const rows = flat()
  if (options.stockedBin) {
    rows.push({
      id: 'bin-1', name: 'Fach mit Ware', code: 'F-1', type: 'bin', parent_id: 'shelf-1', is_active: true,
      _count: { children: 0, stocks: 3, countableStocks: 3 },
    })
  }
  const patches: Array<Record<string, unknown>> = []
  const deleted: string[] = []
  await mockSettingsBootstrap(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), (route) => {
    const includeInactive = new URL(route.request().url()).searchParams.get('includeInactive') === 'true'
    return route.fulfill({ json: toTree(rows, includeInactive) })
  })
  await page.route(/\/api\/inventory\/locations\/(?!tree)[^/?]+(\?.*)?$/, async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop() as string
    const row = rows.find((item) => item.id === id)
    if (route.request().method() === 'PATCH') {
      if (options.patchError) return route.fulfill({ status: 400, json: { message: options.patchError } })
      const body = route.request().postDataJSON() as Record<string, unknown>
      patches.push(body)
      if (row) {
        if (body.name !== undefined) row.name = body.name
        if (body.code !== undefined) row.code = body.code
        if (body.parentId !== undefined) row.parent_id = body.parentId as string
        if (body.isActive !== undefined) row.is_active = body.isActive as boolean
      }
      return route.fulfill({ json: row })
    }
    if (route.request().method() === 'DELETE') {
      deleted.push(id)
      rows.splice(rows.indexOf(row as Loc), 1)
      return route.fulfill({ json: {} })
    }
    return route.fallback()
  })
  return { patches, deleted }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
})

test.describe('AUT-2163: Lagerorte bearbeiten, deaktivieren, löschen', () => {
  test('WHEN name and parent of a shelf are changed THEN PATCH carries them and the tree shows the new name (de, 1280)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    const { patches } = await mockLocations(page)
    await page.goto('/settings/locations')

    await page.getByRole('button', { name: /Regal Tippfehler .* bearbeiten/ }).click()
    const dialog = page.getByRole('dialog', { name: S.edit.title })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel(S.form.name, { exact: true }).fill('Regal 1')
    await dialog.getByRole('combobox', { name: S.form.parent }).click()
    await page.getByRole('option', { name: /Zweitlager/ }).click()
    await testInfo.attach('aut-2163-edit-dialog-filled-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: S.edit.save }).click()

    await expect(page.getByText(S.toast.updated)).toBeVisible()
    await expect(dialog).toHaveCount(0)
    expect(patches).toEqual([{ name: 'Regal 1', code: 'R-1', parentId: 'wh-2', isActive: true }])
    await expect(page.getByRole('button', { name: /^Regal 1 R-1/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Regal Tippfehler/ })).toHaveCount(0)
    await testInfo.attach('aut-2163-shelf-renamed-moved-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
  })

  test('WHEN a location is deactivated THEN it shows as Inaktiv and the create card no longer offers it as parent (de, 375)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const { patches } = await mockLocations(page)
    await page.goto('/settings/locations')

    await page.getByRole('button', { name: /Zweitlager .* bearbeiten/ }).click()
    const dialog = page.getByRole('dialog', { name: S.edit.title })
    await dialog.getByRole('checkbox', { name: S.edit.active }).click()
    await dialog.getByRole('button', { name: S.edit.save }).click()

    await expect(page.getByText(S.toast.updated)).toBeVisible()
    expect(patches[0]).toMatchObject({ isActive: false })
    await expect(page.getByText(S.inactive)).toBeVisible()

    await page.getByRole('combobox', { name: S.form.type }).click()
    await page.getByRole('option', { name: S.types.shelf }).click()
    await page.getByRole('combobox', { name: S.form.parent }).click()
    await expect(page.getByRole('option', { name: /Hauptlager/ })).toBeVisible()
    await expect(page.getByRole('option', { name: /Zweitlager/ })).toHaveCount(0)
    await testInfo.attach('aut-2163-deactivated-hidden-from-parent-select-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
  })

  test('WHEN delete is clicked THEN an app dialog asks first; cancel keeps the row, confirm sends DELETE (de, 375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { deleted } = await mockLocations(page)
    let nativeDialogs = 0
    page.on('dialog', (native) => { nativeDialogs += 1; void native.dismiss() })
    await page.goto('/settings/locations')

    await page.getByRole('button', { name: /Regal Tippfehler .* löschen/ }).click()
    const confirm = page.getByRole('alertdialog', { name: S.deleteTitle })
    await expect(confirm).toBeVisible()
    await testInfo.attach('aut-2163-delete-app-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.getByRole('button', { name: S.cancel }).click()
    expect(deleted).toEqual([])
    await expect(page.getByRole('button', { name: /^Regal Tippfehler R-1/ })).toBeVisible()

    await page.getByRole('button', { name: /Regal Tippfehler .* löschen/ }).click()
    await confirm.getByRole('button', { name: S.deleteAction }).click()
    await expect(page.getByText(S.toast.deleted)).toBeVisible()
    expect(deleted).toEqual(['shelf-1'])
    expect(nativeDialogs).toBe(0)
  })

  test('WHEN the API rejects the change THEN the error toast shows and the dialog stays open (de, 1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockLocations(page, { patchError: 'Code already in use at this site' })
    await page.goto('/settings/locations')

    await page.getByRole('button', { name: /Regal Tippfehler .* bearbeiten/ }).click()
    const dialog = page.getByRole('dialog', { name: S.edit.title })
    await dialog.getByLabel(S.form.code, { exact: true }).fill('WH-2')
    await dialog.getByRole('button', { name: S.edit.save }).click()

    await expect(page.locator('[data-sonner-toast]')).toContainText('Die Anfrage konnte nicht verarbeitet werden.')
    await expect(dialog).toBeVisible()
    await testInfo.attach('aut-2163-edit-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const [width, height] of [[375, 812], [1280, 800]] as const) {
    test(`AUT-2555: WHEN a bin with stock is deactivated THEN the hint shows and saving works (de, ${width})`, async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page)
      await page.setViewportSize({ width, height })
      const { patches } = await mockLocations(page, { stockedBin: true })
      await page.goto('/settings/locations')

      await page.getByRole('button', { name: /Fach mit Ware .* bearbeiten/ }).click()
      const dialog = page.getByRole('dialog', { name: S.edit.title })
      await expect(dialog.getByRole('status')).toHaveCount(0)
      await dialog.getByRole('checkbox', { name: S.edit.active }).click()
      await expect(dialog.getByRole('status')).toHaveText('Im Fach liegt noch Bestand (3 Positionen).')
      await testInfo.attach(`aut-2555-deactivate-stock-hint-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: S.edit.save }).click()
      await expect(page.getByText(S.toast.updated)).toBeVisible()
      expect(patches[0]).toMatchObject({ isActive: false })
      expect(flowErrors.consoleErrors).toEqual([])
    })
  }
})
