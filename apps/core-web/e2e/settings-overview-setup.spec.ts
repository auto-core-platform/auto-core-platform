import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import enSettings from '../../../locales/en/settings.json' with { type: 'json' }
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { createMockLegalEntity } from './utils/mock-factories'
import { mockSetupStatus, routeSetupStatus, SETUP_STEP_IDS } from './utils/tenant-setup-mock'

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function mockSetupData(page: Page, opts: { complete: boolean }) {
  const entity = createMockLegalEntity({
    seller_readiness: opts.complete
      ? { is_ready: true, missing_fields: [] }
      : { is_ready: false, missing_fields: ['vat_id', 'iban'] },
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
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(json([site])))
  await routeSetupStatus(
    page,
    opts.complete
      ? mockSetupStatus(SETUP_STEP_IDS)
      : mockSetupStatus(['site'], {
          incompleteLegalEntityIds: [entity.id],
          unmappedLegalEntityIds: [entity.id],
          unmappedTaxRates: ['13.00'],
          sitesWithoutMembers: 1,
        }),
  )
  return entity
}

test.describe('Settings overview setup status (AUT-1660)', () => {
  for (const { language, width } of [
    { language: 'de', width: 1280 },
    { language: 'en', width: 1280 },
  ] as const) {
    test(`WHEN a legal entity is incomplete THEN the overview shows hints with direct links (${language} ${width}px)`, async ({ page }, testInfo) => {
      const copy = language === 'de' ? DE_SETTINGS : enSettings
      await page.addInitScript(
        ({ key, value }) => window.localStorage.setItem(key, value),
        { key: UI_LANGUAGE_STORAGE_KEY, value: language },
      )
      await page.setViewportSize({ width, height: 900 })
      const entity = await mockSetupData(page, { complete: false })
      await new AutoCorePage(page, 'Settings').navigate('/settings')

      const hint = page.getByTestId('settings-hint-legalEntitiesIncomplete')
      await expect(hint).toHaveText(language === 'de' ? '1 Rechtsträger unvollständig' : '1 legal entity incomplete')
      await expect(hint).toHaveAttribute('href', `/settings/legal-entities?entity=${entity.id}`)
      await expect(page.getByTestId('settings-hint-sitesWithoutMembers')).toBeVisible()
      await expect(page.getByTestId('settings-hint-accountingIncomplete')).toBeVisible()
      await expect(page.getByTestId('settings-setup-progress')).toContainText(language === 'de' ? 'Einrichtung: 1 von 7 erledigt' : 'Setup: 1 of 7 done')
      await expect(page.getByText(copy.descriptions.legalEntities)).toBeVisible()
      await testInfo.attach(`settings-overview-incomplete-${language}-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })

      await hint.click()
      await expect(page).toHaveURL(new RegExp(`/settings/legal-entities/${entity.id}/invoice-data$`))
    })
  }
})

test.describe('Settings hub tiles keep their description (AUT-2617)', () => {
  test('WHEN the hub opens THEN each tile shows its description once (de 1280px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockSetupData(page, { complete: true })
    await new AutoCorePage(page, 'Settings').navigate('/settings')

    await expect(page.getByText(DE_SETTINGS.descriptions.legalEntities)).toHaveCount(1)
    await expect(page.getByText(DE_SETTINGS.descriptions.sites)).toHaveCount(1)
    await testInfo.attach('settings-hub-tile-descriptions-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
