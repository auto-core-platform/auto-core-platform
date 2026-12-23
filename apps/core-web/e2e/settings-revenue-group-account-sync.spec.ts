import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockAccountingProfile, createMockLegalEntity, createMockRevenueGroup } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

/** AUT-3466: a new revenue account reaches the accounting profile that decides what invoices book. */
const rg = deSettings.revenueGroups
const ENTITY = createMockLegalEntity({ id: 'le-1', name: 'Default Workshop', country_iso: 'AT' })
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const rule = (revenueAccount: string) => ({
  sourceCategoryKey: 'revenue_group:11',
  sourceCategoryLabel: 'Reifen 20 %',
  taxMode: 'STANDARD' as const,
  taxRate: '20.00',
  revenueAccount,
  taxTreatment: 'automatic' as const,
})

async function open(page: Page, role: 'ADMIN' | 'ACCOUNTING' = 'ADMIN') {
  const group = createMockRevenueGroup({ id: 11, name: 'Reifen 20 %', tax_rate: 20, account_number: '4005' })
  let profile = createMockAccountingProfile({ legal_entity_id: ENTITY.id, mapping_rules: [rule('4005')] })
  const profilePatches: unknown[] = []
  if (role !== 'ADMIN') {
    await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill(json({
        userId: 'user-1', email: 'u@example.com', tenantId: 'tenant-1', activeRole: role, activeSiteId: 'site-1',
        defaultLocale: 'de', preferredLocale: null, customFieldsEnabled: false,
        memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
      })),
    )
  }
  await ensureDefaultScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) => route.fulfill(json([group])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups/11'), (route) => {
    Object.assign(group, route.request().postDataJSON())
    return route.fulfill(json(group))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill(json([ENTITY])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${ENTITY.id}/accounting-profile`), (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON()
      profilePatches.push(body)
      profile = { ...profile, version: profile.version + 1, mapping_rules: body.mappingRules }
    }
    return route.fulfill(json(profile))
  })
  await new AutoCorePage(page, '').navigate('/settings/revenue-groups')
  return { profilePatches }
}

async function changeAccount(page: Page) {
  await page.getByRole('button', { name: rg.table.editAria.replace('{{name}}', 'Reifen 20 %') }).click()
  await page.getByLabel(rg.addDialog.accountNumber).fill('4006')
}

const applyLabel = rg.profileSync.apply.replace('{{names}}', `${ENTITY.name} (Profil 4005)`)
const deviating = rg.table.deviatingAt.replace('{{entity}}', ENTITY.name).replace('{{account}}', '4005')

for (const width of [375, 1280] as const) {
  test.describe(`Revenue account and accounting profile at ${width}px (AUT-3466)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('the preselected option writes the new account to the profile', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { profilePatches } = await open(page)
      await changeAccount(page)
      await expect(page.getByRole('checkbox', { name: applyLabel })).toBeChecked()
      await testInfo.attach(`revenue-group-account-sync-dialog-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByRole('button', { name: rg.editDialog.save }).click()
      await expect.poll(() => profilePatches.length).toBe(1)
      expect(profilePatches[0]).toEqual({ expectedVersion: 1, mappingRules: [rule('4006')] })
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByText(rg.table.assigned)).toHaveCount(1)
      await testInfo.attach(`revenue-group-account-synced-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('without the option the row shows the differing profile account', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { profilePatches } = await open(page)
      await changeAccount(page)
      await page.getByRole('checkbox', { name: applyLabel }).click()
      await page.getByRole('button', { name: rg.editDialog.save }).click()
      await expect(page.getByText(deviating)).toBeVisible()
      await expect(page.getByText(rg.table.assigned)).toHaveCount(0)
      await expect(page.getByRole('link', { name: rg.table.openMappingAria.replace('{{entity}}', ENTITY.name) })).toBeVisible()
      await testInfo.attach(`revenue-group-account-deviating-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(profilePatches).toEqual([])
      expect(errors).toEqual([])
    })

    test('a role without the profile right is told the profile stays unchanged', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { profilePatches } = await open(page, 'ACCOUNTING')
      await changeAccount(page)
      await expect(page.getByText(rg.profileSync.blocked)).toBeVisible()
      await expect(page.getByRole('checkbox')).toHaveCount(0)
      await testInfo.attach(`revenue-group-account-no-profile-right-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByRole('button', { name: rg.editDialog.save }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(profilePatches).toEqual([])
      expect(errors).toEqual([])
    })
  })
}
