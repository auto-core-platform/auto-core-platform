import { test, expect, type Page } from '@playwright/test'
import { DE_FINANCE } from './helpers/de-finance'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackFlowErrors } from './helpers/flow-errors'
import { expectNoPageScroll } from './utils/phone-layout'
import { createMockListResponse, createMockVendor } from './utils/mock-factories'

/** AUT-2585: "Bestellung/Eingangsrechnung anlegen" takes a vendor that sits on page 2 of the vendor list (synthetic data). */
const PAGE_2_VENDOR_ID = 'vendor-page-2'
const firstPage = Array.from({ length: 25 }, (_, index) => createMockVendor({ id: `vendor-p1-${index}`, name: `Lieferant Seite 1 Nr. ${index}` }))
const pageTwoVendor = createMockVendor({ id: PAGE_2_VENDOR_ID, name: 'Zeta Teile Seite 2' })

async function mockVendors(page: Page) {
  for (const path of ['/api/me/sites', '/api/saved-views', `/api/vendors/${PAGE_2_VENDOR_ID}/unbilled-receipts`, `/api/vendors/${PAGE_2_VENDOR_ID}/articles`, '/api/brands']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${PAGE_2_VENDOR_ID}`), (route) =>
    route.fulfill({ json: { ...pageTwoVendor, purchase_orders: [], purchase_invoices: [] } }),
  )
  // The list only ever returns the first 25 vendors: the target is not part of it.
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill({ json: createMockListResponse(firstPage, 26) }),
  )
}

for (const width of [375, 1280]) {
  test.describe(`AUT-2585 vendor on page 2 (${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
      await mockVendors(page)
    })

    test(`WHEN "Bestellung anlegen" is chosen for a vendor on page 2 THEN the vendor is preselected (${width})`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      const create = DE_FINANCE.purchaseOrders.create
      await new AutoCorePage(page, create.createButton).navigate(`/purchase-orders/new?vendorId=${PAGE_2_VENDOR_ID}`)

      await expect(page.getByRole('option', { name: /Zeta Teile Seite 2/ })).toBeVisible()
      await expect(page.getByRole('button', { name: create.createButton })).toBeEnabled()
      if (width < 768) await expectNoPageScroll(page)
      await testInfo.attach(`po-new-vendor-page2-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })

    test(`WHEN "Eingangsrechnung anlegen" is chosen for a vendor on page 2 THEN the vendor is preselected (${width})`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/new?vendorId=${PAGE_2_VENDOR_ID}`)

      await expect(page.getByRole('combobox').first()).toContainText('Zeta Teile Seite 2')
      if (width < 768) await expectNoPageScroll(page)
      await testInfo.attach(`bill-new-vendor-page2-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })
  })
}
