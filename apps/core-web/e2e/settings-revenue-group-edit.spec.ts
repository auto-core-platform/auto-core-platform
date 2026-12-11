import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockRevenueGroup } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

/** AUT-2169: revenue groups can be edited (name, account) and deactivated from the row actions. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const rg = deSettings.revenueGroups
const ROUTE = '/api/finance/revenue-groups'

const seedGroups = () => [
  createMockRevenueGroup({ id: 1, name: 'Ersatzteile 20%', account_number: '4000', is_default: true }),
  createMockRevenueGroup({ id: 2, name: 'Parts / Goods 20%', account_number: '4000', is_default: false, catalog_item_count: 12, margin_rule_count: 2 }),
]

async function open(page: import('@playwright/test').Page, groups: ReturnType<typeof seedGroups>, patched: unknown[], failPatch = false) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher(ROUTE), (route) => route.fulfill(json(groups)))
  await page.route(AutoCorePage.apiRouteMatcher(`${ROUTE}/2`), async (route) => {
    const body = route.request().postDataJSON()
    patched.push(body)
    if (failPatch) return route.fulfill(json({ message: 'A revenue group with this name already exists' }, 409))
    Object.assign(groups[1], body)
    return route.fulfill(json(groups[1]))
  })
  await new AutoCorePage(page, '').navigate('/settings/revenue-groups')
}

for (const width of [375, 1280] as const) {
  test.describe(`Revenue group edit and deactivate at ${width}px (AUT-2169)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('edit renames the group and corrects the account', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const patched: unknown[] = []
      await open(page, seedGroups(), patched)
      const edit = page.getByRole('button', { name: rg.table.editAria.replace('{{name}}', 'Parts / Goods 20%') })
      expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await edit.click()
      await page.getByLabel(rg.addDialog.name).fill('Ersatzteile 19%')
      await page.getByLabel(rg.addDialog.accountNumber).fill('4010')
      await testInfo.attach(`revenue-group-edit-dialog-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByRole('button', { name: rg.editDialog.save }).click()
      await expect.poll(() => patched.length).toBe(1)
      expect(patched[0]).toEqual({ name: 'Ersatzteile 19%', account_number: '4010' })
      await expect(page.getByText('Ersatzteile 19%')).toBeVisible()
      await testInfo.attach(`revenue-group-edited-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('deactivate names the usage, then marks the group inactive', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const patched: unknown[] = []
      await open(page, seedGroups(), patched)
      await expect(page.getByRole('button', { name: rg.table.deactivateAria.replace('{{name}}', 'Ersatzteile 20%') })).toHaveCount(0)
      await page.getByRole('button', { name: rg.table.deactivateAria.replace('{{name}}', 'Parts / Goods 20%') }).click()
      await expect(page.getByText('12 Artikel und 2 Margenregeln', { exact: false })).toBeVisible()
      await testInfo.attach(`revenue-group-deactivate-confirm-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByRole('button', { name: rg.deactivate.confirm, exact: true }).click()
      await expect.poll(() => patched.length).toBe(1)
      expect(patched[0]).toEqual({ is_active: false })
      await expect(page.getByText(rg.table.inactiveBadge)).toBeVisible()
      await expect(page.getByRole('button', { name: rg.table.activate })).toBeVisible()
      await testInfo.attach(`revenue-group-deactivated-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('a rejected save keeps the dialog open and shows an alert', async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 409, urlSuffix: `${ROUTE}/2` })
      const patched: unknown[] = []
      await open(page, seedGroups(), patched, true)
      await page.getByRole('button', { name: rg.table.editAria.replace('{{name}}', 'Parts / Goods 20%') }).click()
      await page.getByLabel(rg.addDialog.name).fill('Ersatzteile 20%')
      await page.getByRole('button', { name: rg.editDialog.save }).click()
      await expect(page.getByRole('alert')).toBeVisible()
      await expect(page.getByRole('button', { name: rg.editDialog.save })).toBeVisible()
      await testInfo.attach(`revenue-group-edit-rejected-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}

test('an inactive group is marked in the list and can be reactivated', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const patched: unknown[] = []
  const groups = seedGroups()
  groups[1].is_active = false
  await open(page, groups, patched)
  await expect(page.getByText(rg.table.inactiveBadge)).toBeVisible()
  await testInfo.attach('revenue-group-inactive-row-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  await page.getByRole('button', { name: rg.table.activate }).click()
  await expect.poll(() => patched.length).toBe(1)
  expect(patched[0]).toEqual({ is_active: true })
  await expect(page.getByText(rg.table.inactiveBadge)).toHaveCount(0)
  await testInfo.attach('revenue-group-reactivated-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})
