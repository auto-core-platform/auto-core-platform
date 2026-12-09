import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { createMockAccountingProfile, createMockLegalEntity } from './utils/mock-factories'

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function mockSetupData(page: Page, opts: { complete: boolean }) {
  const entity = createMockLegalEntity({
    seller_readiness: opts.complete
      ? { is_ready: true, missing_fields: [] }
      : { is_ready: false, missing_fields: ['vat_id', 'iban'] },
  })
  const profile = createMockAccountingProfile({
    legal_entity_id: entity.id,
    tenant_id: entity.tenant_id,
    is_enabled: opts.complete,
    export_missing_fields: opts.complete ? [] : ['advisor_number'],
  })
  const site = {
    id: 'site-1',
    tenant_id: entity.tenant_id,
    legal_entity_id: entity.id,
    code: 'GRZ',
    name: 'Graz',
    is_active: true,
    _count: { memberships: opts.complete ? 2 : 0, bays: 0, storageLocations: 0 },
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill(json([entity])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/accounting-profile`), (route) =>
    route.fulfill(json(profile)),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(json([site])))
  return entity
}

test.describe('Settings overview setup status (AUT-1660)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN a legal entity is incomplete THEN the overview shows hints with direct links (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const entity = await mockSetupData(page, { complete: false })
      await new AutoCorePage(page, 'Settings').navigate('/settings')

      const hint = page.getByTestId('settings-hint-legalEntitiesIncomplete')
      await expect(hint).toHaveText('1 Rechtsträger unvollständig')
      await expect(hint).toHaveAttribute('href', `/settings/legal-entities?entity=${entity.id}`)
      await expect(page.getByTestId('settings-hint-sitesWithoutMembers')).toBeVisible()
      await expect(page.getByTestId('settings-hint-accountingInactive')).toBeVisible()
      await expect(page.getByTestId('settings-setup-progress')).toContainText('Einrichtung: 1 von 4 erledigt')
      await expect(page.getByText(DE_SETTINGS.descriptions.legalEntities)).toBeVisible()
      await testInfo.attach(`settings-overview-incomplete-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })

      await hint.click()
      await expect(page).toHaveURL(/\/settings\/legal-entities\?entity=/)
    })
  }

  test('WHEN all data is complete THEN no hints remain and every step is done', async ({ page }, testInfo) => {
    await mockSetupData(page, { complete: true })
    await new AutoCorePage(page, 'Settings').navigate('/settings')

    await expect(page.getByTestId('settings-setup-progress')).toContainText('Einrichtung: 4 von 4 erledigt')
    await expect(page.locator('[data-testid^="settings-hint-"]')).toHaveCount(0)
    await testInfo.attach('settings-overview-complete-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
