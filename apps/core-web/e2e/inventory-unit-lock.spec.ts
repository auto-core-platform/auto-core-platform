import { test, expect, type Page } from '@playwright/test'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import { inventoryHistoryPage } from './helpers/inventory-history-page'
import { DE_INVENTORY } from './helpers/de-inventory'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockInventoryItem, createMockListResponse } from './utils/mock-factories'
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { pageOverflow } from './utils/phone-layout'

// AUT-2554: the unit of a booked part is locked; the edit dialog says why right under the field.
const ITEM_ID = 'ca741728-ea90-55d8-a2e3-91ee29520c58'
const SIZES = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
]
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function openEditDialog(page: Page, unitLocked: boolean) {
  const item = { ...createMockInventoryItem({ id: ITEM_ID, sku: 'OF-1007-MAH', name: 'Ölfilter', quantity_available: 10 }), unit: 'pcs' }
  await mockInventoryPageChrome(page)
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill(json({ user: { id: 'admin-user', email: 'admin@example.invalid' }, tenant: { id: 'tenant-demo', name: 'Demo tenant' }, activeRole: 'ADMIN' })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) =>
    route.fulfill(json({ ...item, cost_price: 4.5, unit_locked: unitLocked })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) => route.fulfill(json(inventoryHistoryPage([]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill(json(createMockListResponse([item]))))
  await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`)
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: DE_INVENTORY.actions.edit }).first().click()
  return page.getByRole('dialog')
}

for (const size of SIZES) {
  test.describe(`Unit lock in the part edit dialog at ${size.name}px (AUT-2554)`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, locale: 'en-US' })

    test('WHEN the part has stock or movements THEN the unit field is disabled and the reason shows right under it', async ({ page }, testInfo) => {
      const dialog = await openEditDialog(page, true)
      const unit = dialog.getByTestId('inventory-unit-select')
      const reason = dialog.getByText(deInventory.unit.locked)

      await expect(unit).toBeDisabled()
      await expect(reason).toBeVisible()
      await expect(unit).toHaveAccessibleDescription(deInventory.unit.locked)
      const unitBox = await unit.boundingBox()
      const reasonBox = await reason.boundingBox()
      expect(reasonBox!.y).toBeGreaterThanOrEqual(unitBox!.y + unitBox!.height - 1)
      expect(await pageOverflow(page)).toBe(0)
      await testInfo.attach(`unit-locked-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the part was never booked THEN the unit field is enabled and no reason line shows', async ({ page }, testInfo) => {
      const dialog = await openEditDialog(page, false)

      await expect(dialog.getByTestId('inventory-unit-select')).toBeEnabled()
      await expect(dialog.getByText(deInventory.unit.locked)).toHaveCount(0)
      await testInfo.attach(`unit-unlocked-no-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
