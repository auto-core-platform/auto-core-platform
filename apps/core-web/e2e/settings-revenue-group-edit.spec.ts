import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockRevenueGroup } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

/** AUT-2169: revenue groups can be edited (name, account) and deactivated from the row actions. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const rg = deSettings.revenueGroups
const ROUTE = '/api/finance/revenue-groups'

const seedGroups = () => [
  createMockRevenueGroup({ id: 1, name: 'Ersatzteile 20%', tax_rate: 20, account_number: '4000', is_default: true }),
  createMockRevenueGroup({ id: 2, name: 'Parts / Goods 20%', tax_rate: 20, account_number: '4000', is_default: false, catalog_item_count: 12, margin_rule_count: 2 }),
]

async function open(page: import('@playwright/test').Page, groups: ReturnType<typeof seedGroups>, patched: unknown[], failPatch = false) {
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/legal-entities']) {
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

for (const width of [375, 1280] as const) {
  test.describe(`Default revenue group switch at ${width}px (AUT-3465)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('the row action makes a group the default and frees the old one', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const patched: unknown[] = []
      const groups = seedGroups()
      await open(page, groups, patched)
      // The server moves the flag: only one group stays default.
      await page.route(AutoCorePage.apiRouteMatcher(`${ROUTE}/2`), (route) => {
        patched.push(route.request().postDataJSON())
        groups.forEach((group) => { group.is_default = group.id === 2 })
        return route.fulfill(json(groups[1]))
      })
      const setDefault = page.getByRole('button', { name: rg.table.setDefaultAria.replace('{{name}}', 'Parts / Goods 20%') })
      expect((await setDefault.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`revenue-group-set-default-action-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await setDefault.click()
      await expect(page.getByText(rg.toast.defaultSet)).toBeVisible()
      expect(patched).toEqual([{ is_default: true }])
      await expect(setDefault).toHaveCount(0)
      await expect(page.getByRole('button', { name: rg.table.deactivateAria.replace('{{name}}', 'Ersatzteile 20%') })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await testInfo.attach(`revenue-group-default-switched-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('creating with the default checkbox moves the default to the new group', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posted: unknown[] = []
      const groups = seedGroups()
      await open(page, groups, [])
      await page.route(AutoCorePage.apiRouteMatcher(`${ROUTE}/tax-rates`), (route) => route.fulfill(json({ allowed_tax_rates: [20] })))
      await page.route(AutoCorePage.apiRouteMatcher(ROUTE), (route) => {
        if (route.request().method() !== 'POST') return route.fulfill(json(groups))
        posted.push(route.request().postDataJSON())
        groups.forEach((group) => { group.is_default = false })
        groups.push(createMockRevenueGroup({ id: 3, name: 'Teile neu', tax_rate: 20, account_number: '4006', is_default: true }))
        return route.fulfill(json({ ...groups[2], warnings: [] }, 201))
      })
      await page.getByRole('button', { name: rg.addDialog.trigger, exact: true }).click()
      await page.getByLabel(rg.addDialog.name).fill('Teile neu')
      await page.getByLabel(rg.addDialog.accountNumber).fill('4006')
      await page.getByLabel(rg.addDialog.defaultCheckbox).check()
      await page.getByRole('button', { name: rg.addDialog.create }).click()
      await expect(page.getByText(rg.toast.created)).toBeVisible()
      expect(posted).toEqual([expect.objectContaining({ name: 'Teile neu', is_default: true })])
      await expect(page.getByRole('button', { name: rg.table.setDefaultAria.replace('{{name}}', 'Ersatzteile 20%') })).toBeVisible()
      await expect(page.getByRole('button', { name: rg.table.setDefaultAria.replace('{{name}}', 'Teile neu') })).toHaveCount(0)
      await testInfo.attach(`revenue-group-created-as-default-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('a failed switch keeps the old default and shows a message', async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 409, urlSuffix: `${ROUTE}/2` })
      await open(page, seedGroups(), [], true)
      await page.getByRole('button', { name: rg.table.setDefaultAria.replace('{{name}}', 'Parts / Goods 20%') }).click()
      await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
      await expect(page.getByRole('button', { name: rg.table.deactivateAria.replace('{{name}}', 'Ersatzteile 20%') })).toHaveCount(0)
      await testInfo.attach(`revenue-group-set-default-failed-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}

const margin = deSettings.marginRules

const ruleUsing = (group: { id: number; name: string }) => ({
  id: 'rule-1', tenant_id: 'tenant-1', name: 'Regel', priority: 10, brand_id: null, brand: null,
  revenue_group_id: group.id, revenue_group: group, cost_min: null, cost_max: null, markup_percent: 30,
  use_supplier_rrp: false, rounding: 'NONE', is_active: true,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
})

async function openMarginRules(page: import('@playwright/test').Page, rules: unknown[]) {
  await mockCommonSettingsApi(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(ROUTE), (route) => route.fulfill(json(seedGroups().map((g, i) => (i === 1 ? { ...g, is_active: false } : g)))))
  await page.route(/\/api\/margin-rules(\/threshold)?(\?.*)?$/, (route) =>
    route.fulfill(json(route.request().url().includes('threshold') ? { thresholdPercent: 10 } : rules)))
  await new AutoCorePage(page, '').navigate('/settings/margin-rules')
}

for (const width of [375, 1280] as const) {
  test.describe(`Margin rule picker without inactive groups at ${width}px (AUT-2169)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('a new rule cannot pick the deactivated group', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openMarginRules(page, [])
      await page.getByRole('button', { name: margin.createButton }).first().click()
      await page.getByRole('combobox', { name: margin.form.revenueGroup }).click()
      await expect(page.getByRole('option', { name: 'Ersatzteile 20%' })).toBeVisible()
      await expect(page.getByRole('option', { name: 'Parts / Goods 20%' })).toHaveCount(0)
      await testInfo.attach(`margin-rule-picker-without-inactive-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('a rule that already uses the group still shows it', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openMarginRules(page, [ruleUsing({ id: 2, name: 'Parts / Goods 20%' })])
      await expect(page.getByText('Parts / Goods 20%').first()).toBeVisible()
      await page.getByRole('button', { name: margin.editAria.replace('{{name}}', 'Regel') }).first().click()
      await expect(page.getByRole('combobox', { name: margin.form.revenueGroup })).toContainText('Parts / Goods 20%')
      await testInfo.attach(`margin-rule-keeps-inactive-group-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}
