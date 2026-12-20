import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_INVENTORY } from './helpers/de-inventory'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockInventoryItem } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import type { InventoryPriceOperationDto } from '../src/api/inventory-price-operations'

/**
 * AUT-2452: the price-change banner on /inventory names the part (name, brand, part number) and never shows the
 * technical catalog key. Demo data only, every API response is mocked.
 */
const TECHNICAL_KEY = 'TECDOC-BOSCH-TDQA1120R1FIL-ea14af88'
const SECOND_KEY = 'TECDOC-MAHLE-OC1051-0b7c19d2'
const ACCEPTED_AT = '2026-12-01T10:00:00.000Z'

function operation(key: string, itemId: string, sku: string, overrides: Partial<InventoryPriceOperationDto> = {}): InventoryPriceOperationDto {
  return {
    key,
    itemId,
    sku,
    partName: null,
    brand: null,
    partNumber: null,
    state: 'APPLIED',
    kind: 'UPDATE',
    expectedRevision: 4,
    retail_price: '120.00',
    basis_retail_price: '100.00',
    acceptedAt: ACCEPTED_AT,
    finalAt: ACCEPTED_AT,
    errorCode: null,
    ...overrides,
  }
}

async function openInventory(page: Page, language: 'de' | 'en', operations: InventoryPriceOperationDto[], role = 'ADMIN') {
  await page.addInitScript(
    ([lng, activeRole]) => {
      window.localStorage.setItem('acp:ui-language', lng)
      window.localStorage.setItem('e2e-active-role', activeRole)
    },
    [language, role],
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 0 } } }),
  )
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
    route.fulfill({ json: { data: operations, meta: { limit: 50, hasNextPage: false, nextCursor: null } } }),
  )
  await mockCursorList(page, { path: '/api/inventory', rows: [createMockInventoryItem({ sku: 'MOCK-SKU-001' })] })
  await page.goto('/inventory')
  await page.locator('[data-table-row="true"]').first().waitFor()
}

const banner = (page: Page) => page.getByRole('region', { name: DE_INVENTORY.bulk.adjustPrice.discovery.panelHeading })

for (const width of [375, 1280] as const) {
  test.describe(`Inventory price banner part name (AUT-2452, ${width}px)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN a part has a pending price change THEN the banner shows its name and part number, never the key (de)', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openInventory(page, 'de', [
        operation('k1', '00000000-0000-4000-8000-000000000001', TECHNICAL_KEY, { partName: 'Ölfilter Bosch', brand: 'Bosch', partNumber: '1109.AL' }),
      ])
      const region = banner(page)
      if (width === 375) await region.getByRole('button', { name: DE_INVENTORY.bulk.adjustPrice.discovery.showDetails }).click()
      await expect(region.getByText('Ölfilter Bosch')).toBeVisible()
      await expect(region.getByText('Bosch · 1109.AL')).toBeVisible()
      await expect(page.locator('body')).not.toContainText(TECHNICAL_KEY)
      expect(await page.content()).not.toContain('ea14af88')
      if (width === 375) await expectNoPageScroll(page)
      await testInfo.attach(`aut-2452-banner-part-name-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors, 'console, page and network errors').toEqual([])
    })

    test('WHEN several parts have pending price changes THEN each is listed by name and number (en)', async ({ page }, testInfo) => {
      await openInventory(page, 'en', [
        operation('k1', '00000000-0000-4000-8000-000000000001', TECHNICAL_KEY, { partName: 'Oil filter', brand: 'Bosch', partNumber: '1109.AL' }),
        operation('k2', '00000000-0000-4000-8000-000000000002', SECOND_KEY, { partName: 'Air filter', brand: 'Mahle', partNumber: 'LX 1006' }),
      ])
      const region = page.getByRole('region', { name: 'Recent price changes' })
      if (width === 375) await region.getByRole('button', { name: 'Show details' }).click()
      await expect(region.getByText('Oil filter')).toBeVisible()
      await expect(region.getByText('Bosch · 1109.AL')).toBeVisible()
      await expect(region.getByText('Air filter')).toBeVisible()
      await expect(region.getByText('Mahle · LX 1006')).toBeVisible()
      await expect(page.locator('body')).not.toContainText('TECDOC-')
      await testInfo.attach(`aut-2452-banner-several-parts-en-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a part cannot be resolved THEN the banner shows a neutral fallback, not the key (de)', async ({ page }, testInfo) => {
      await openInventory(page, 'de', [operation('k1', '00000000-0000-4000-8000-000000000001', TECHNICAL_KEY)])
      const region = banner(page)
      if (width === 375) await region.getByRole('button', { name: DE_INVENTORY.bulk.adjustPrice.discovery.showDetails }).click()
      await expect(region.getByText(DE_INVENTORY.bulk.adjustPrice.discovery.unknownPart)).toBeVisible()
      await expect(page.locator('body')).not.toContainText('TECDOC-')
      await testInfo.attach(`aut-2452-banner-unresolved-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the new preview is opened from the banner THEN the price review opens for that part (de)', async ({ page }, testInfo) => {
      await openInventory(page, 'de', [
        operation('k1', '00000000-0000-4000-8000-000000000001', TECHNICAL_KEY, { state: 'CONFLICT', partName: 'Ölfilter Bosch', brand: 'Bosch', partNumber: '1109.AL' }),
      ])
      const region = banner(page)
      if (width === 375) await region.getByRole('button', { name: DE_INVENTORY.bulk.adjustPrice.discovery.showDetails }).click()
      await region.getByRole('button', { name: DE_INVENTORY.bulk.adjustPrice.newPreview }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText(DE_INVENTORY.bulk.adjustPrice.title)).toBeVisible()
      await expect(dialog).not.toContainText(TECHNICAL_KEY)
      await testInfo.attach(`aut-2452-banner-new-preview-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a user without permission to change prices opens /inventory THEN no price banner appears (de)', async ({ page }, testInfo) => {
      await openInventory(page, 'de', [operation('k1', '00000000-0000-4000-8000-000000000001', TECHNICAL_KEY, { partName: 'Ölfilter Bosch' })], 'DEMO')
      await expect(banner(page)).toHaveCount(0)
      await expect(page.locator('body')).not.toContainText('Ölfilter Bosch')
      await testInfo.attach(`aut-2452-banner-hidden-no-permission-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
