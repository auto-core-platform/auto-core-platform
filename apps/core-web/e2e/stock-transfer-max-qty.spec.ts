import { test, expect } from '@playwright/test'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import { DE_INVENTORY } from './helpers/de-inventory'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockInventoryItem, createMockListResponse } from './utils/mock-factories'

const FROM_SITE_ID = 'site-from'
const TO_SITE_ID = 'site-to'
const SITES = [
  { id: FROM_SITE_ID, code: 'VIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'DE GmbH' },
  { id: TO_SITE_ID, code: 'MUC', name: 'München', legalEntityId: 'entity-1', legalEntityName: 'DE GmbH' },
]

test.describe('Stock Transfers — maximum quantity (AUT-1686)', () => {
  for (const width of [375, 1280]) {
    test(`WHEN the quantity is 100000000 at ${width}px THEN the limit shows at the field and no request is sent`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      let postCount = 0
      const fulfillJson = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(fulfillJson([SITES[1]])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(fulfillJson(SITES)))
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), async (route) => {
        if (route.request().method() === 'POST') postCount += 1
        await route.fulfill(fulfillJson([]))
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
        route.fulfill(
          fulfillJson(createMockListResponse([createMockInventoryItem({ id: 'catalog-1', sku: 'FILTER-01', name: 'Oil Filter' })])),
        ),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(fulfillJson([])))

      const corePage = new AutoCorePage(page, DE_INVENTORY.stockTransfers.list.newTransfer)
      await corePage.navigate('/stock-transfers')
      await corePage.createButton.click()

      await page.getByLabel(DE_INVENTORY.stockTransfers.create.fromSite).click()
      await page.getByRole('option', { name: /Wien/ }).click()
      await page.getByLabel(DE_INVENTORY.stockTransfers.create.toSite).click()
      await page.getByRole('option', { name: /München/ }).click()
      await page.getByLabel(DE_INVENTORY.stockTransfers.create.addParts).fill('FILTER')
      await page.getByRole('option', { name: 'FILTER-01' }).click()

      const qty = page.getByLabel(deInventory.stockTransfers.create.requestedQtyAria.replace('{{sku}}', 'FILTER-01'))
      await qty.fill('100000000')

      const limit = page.getByTestId('qty-max-FILTER-01')
      await expect(limit).toHaveText(deInventory.stockTransfers.create.qtyAboveMax.replace('{{max}}', '9.999.999,999'))
      await testInfo.attach(`transfer-create-qty-above-max-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      const submit = page.getByRole('button', { name: DE_INVENTORY.actions.submitRequest })
      await expect(submit).toBeDisabled()
      await expect(page.getByTestId('disabled-reason')).toHaveText(
        deInventory.stockTransfers.create.qtyAboveMax.replace('{{max}}', '9.999.999,999'),
      )
      await expect(page.getByRole('heading', { name: DE_INVENTORY.stockTransfers.create.title })).toBeVisible()
      await expect.poll(() => postCount, { timeout: 1500 }).toBe(0)
    })
  }
})
