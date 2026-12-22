import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockVendor } from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import { DE_FINANCE } from './helpers/de-finance'
import { pageOverflow } from './utils/phone-layout'

/** AUT-2882: the new-bill form offers the legal entity when the tenant has several; the active site's is preset (synthetic data). */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const ENTITIES = [
  { id: 'le-werkstatt', name: 'Werkstatt GmbH', country_iso: 'DE', is_active: true },
  { id: 'le-autohaus', name: 'Autohaus GmbH', country_iso: 'DE', is_active: true },
  { id: 'le-wien', name: 'Wien GmbH', country_iso: 'AT', is_active: true },
]

async function mockForm(page: Page, entities: unknown[]) {
  const vendor = createMockVendor({ id: 'vendor-2882', name: 'Vermieter KG' })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill(json(entities)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill(json([{ id: 'e2e-site-id', code: 'AH', name: 'Autohaus Süd', legalEntityId: 'le-autohaus' }])),
  )
}

for (const width of [375, 1280]) {
  test.describe(`Purchase bill legal entity (AUT-2882, ${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
    })

    test(`WHEN the tenant has two legal entities THEN the select is preset to the active site's entity and lists the entities of its country (${width})`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      await mockForm(page, ENTITIES)
      await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/new')

      const select = page.getByRole('combobox', { name: 'Rechtsträger' })
      await expect(select).toContainText('Autohaus GmbH')
      const box = await select.boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(width < 600 ? 44 : 30)
      await select.click()
      await expect(page.getByRole('option', { name: 'Werkstatt GmbH' })).toBeVisible()
      await expect(page.getByRole('option', { name: 'Autohaus GmbH' })).toBeVisible()
      // The VAT rates follow the active site's country (AUT-2883): the Austrian entity is not offered.
      await expect(page.getByRole('option', { name: 'Wien GmbH' })).toHaveCount(0)
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`bill-new-legal-entity-select-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })

    test(`WHEN the tenant has one legal entity THEN no select is shown (${width})`, async ({ page }, testInfo) => {
      await mockForm(page, ENTITIES.slice(0, 1))
      await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/new')

      await expect(page.locator('#vendor-combobox')).toBeVisible()
      await expect(page.getByRole('combobox', { name: 'Rechtsträger' })).toHaveCount(0)
      await testInfo.attach(`bill-new-single-entity-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
