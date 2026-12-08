import { test, expect, type Page } from '@playwright/test'
import { DE_INVENTORY } from './helpers/de-inventory'
import { AutoCorePage } from './pom/AutoCorePage'
import { pageOverflow } from './utils/phone-layout'
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock'
import { trackErrors } from './utils/track-errors'
import { createMockInventoryItem, createMockListResponse } from './utils/mock-factories'

const ITEM_ID = 'catalog-demo-1'
const BIN_ID = 'bin-demo-1'

test.describe('Einbuchen default bin (AUT-1443, mocked)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  async function openLedger(page: Page, defaultLocationId: string | null) {
    const item = {
      ...createMockInventoryItem({ id: ITEM_ID, sku: 'FILTER-DEMO-01', name: 'Demo oil filter', quantity_available: 0, status: 'OUT_OF_STOCK' }),
      cost_price: 4.5,
      default_locations: defaultLocationId ? [{ warehouse_root_id: null, location_id: defaultLocationId }] : [],
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill({
        json: { user: { id: 'admin-user', email: 'admin@example.invalid' }, tenant: { id: 'tenant-demo', name: 'Demo tenant' }, activeRole: 'ADMIN' },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) => route.fulfill({ json: item }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([item]) }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
    await mockInventoryPageChrome(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({
        json: [
          { id: BIN_ID, name: 'Demo bin A1', code: 'BIN-A1', type: 'bin' },
          { id: 'bin-demo-2', name: 'Demo bin B2', code: 'BIN-B2', type: 'bin' },
        ],
      }),
    )
    await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`)
    await page.getByRole('button', { name: DE_INVENTORY.actions.receive }).click()
    return page.getByRole('dialog', { name: DE_INVENTORY.dialogs.receiveStock.title })
  }

  test('WHEN Einbuchen opens for an article with a default bin THEN "Lagerplatz" is prefilled and marked Standardplatz', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const dialog = await openLedger(page, 'bin-demo-2')

    await expect(dialog.getByRole('combobox')).toContainText('Demo bin B2')
    await expect(dialog.getByText(DE_INVENTORY.dialogs.receiveStock.defaultBin, { exact: true })).toBeVisible()
    expect(await pageOverflow(page)).toBe(0)
    expect(errors).toEqual([])
    await testInfo.attach('einbuchen-bin-prefilled-default-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the article has no default bin THEN "Lagerplatz" stays empty', async ({ page }, testInfo) => {
    const dialog = await openLedger(page, null)

    await expect(dialog.getByRole('combobox')).toContainText(DE_INVENTORY.dialogs.receiveStock.selectBin)
    await expect(dialog.getByText(DE_INVENTORY.dialogs.receiveStock.defaultBin, { exact: true })).toBeHidden()
    await testInfo.attach('einbuchen-bin-empty-no-default-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
