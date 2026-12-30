import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockVendor } from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import { DE_FINANCE } from './helpers/de-finance'
import { pageOverflow } from './utils/phone-layout'

/** AUT-1843: "Eingangsrechnung" from the vendor detail preselects the vendor (synthetic data). */
const VENDOR_ID = 'vendor-bill-preset-1843'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function mockVendors(page: Page, receipts: unknown[]) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Bosch Parts Direct' })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill(json(receipts)),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) =>
    route.fulfill(json({ ...vendor, purchase_orders: [], purchase_invoices: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
}

const receipt = {
  purchaseOrderItemId: 'poi-1843',
  purchaseOrderId: 'po-1843',
  purchaseOrderNumber: 'PO-1843',
  catalogItemId: 'item-1843',
  catalogItemName: 'Bremsscheibe',
  quantityReceived: 2,
  quantityInvoiced: 0,
  quantityBilledElsewhere: 0,
  quantityPending: 2,
  deliveries: [{ receivedOn: '2026-11-28', deliveryNoteNumber: null, quantity: 2 }],
  lastUnitCost: 40,
  unit: 'pcs',
}

for (const width of [375, 1280]) {
  test.describe(`Purchase bill vendor preset (AUT-1843, ${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
    })

    test(`WHEN vendorId is set THEN vendor is preselected and open receipts load (${width})`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      await mockVendors(page, [receipt])
      await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/new?vendorId=${VENDOR_ID}`)

      await expect(page.getByRole('combobox').first()).toContainText('Bosch Parts Direct')
      await expect(page.getByText('PO-1843')).toBeVisible()
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`bill-new-vendor-preset-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })
  });
}
