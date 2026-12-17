import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockVendor } from './utils/mock-factories'
import { mockVendorDetailApi } from './utils/vendor-detail-mocks'
import { DE_FINANCE } from './helpers/de-finance'

/** AUT-2574: an inactive vendor takes no new order; the button says why (synthetic data). */
const detail = DE_FINANCE.vendors.detail

for (const width of [375, 1280]) {
  test.describe(`AUT-2574 inactive vendor ordering at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN the vendor is inactive THEN "Bestellung" is disabled and the reason is visible under it', async ({ page }, testInfo) => {
      const rows = [{ ...createMockVendor({ id: 'vendor-gone', name: 'Ehemals Teile GmbH', account_number: 'G-1' }), is_active: false }]
      await mockVendorDetailApi(page, rows, { deleteMode: 'remove' })
      await new AutoCorePage(page, detail.deactivate).navigate('/vendors/vendor-gone')

      const newOrder = page.locator('[data-action-id="vendor.newPurchaseOrder"]')
      await expect(newOrder).toBeDisabled()
      const reason = page.getByTestId('disabled-reason')
      await expect(reason).toHaveText('Lieferant inaktiv. Zuerst aktivieren.')
      await expect(newOrder).toHaveAttribute('aria-describedby', 'vendor-new-order-reason')
      await reason.scrollIntoViewIfNeeded()
      await testInfo.attach(`vendor-inactive-new-order-disabled-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the vendor is active THEN "Bestellung" is a link without a reason line', async ({ page }, testInfo) => {
      const rows = [{ ...createMockVendor({ id: 'vendor-live', name: 'Aktiv Teile GmbH', account_number: 'A-1' }), is_active: true }]
      await mockVendorDetailApi(page, rows, { deleteMode: 'remove' })
      await new AutoCorePage(page, detail.deactivate).navigate('/vendors/vendor-live')

      await expect(page.locator('a[data-action-id="vendor.newPurchaseOrder"]')).toBeVisible()
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
      await testInfo.attach(`vendor-active-new-order-link-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
