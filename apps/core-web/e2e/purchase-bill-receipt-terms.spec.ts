import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockVendor } from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import { pageOverflow } from './utils/phone-layout'

/** AUT-1548: receipt picker terms, units and the quantity already in this bill (synthetic data). */
const VENDOR_ID = 'vendor-bill-terms-1548'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const receipt = {
  purchaseOrderItemId: 'poi-1548',
  purchaseOrderId: 'po-1548',
  purchaseOrderNumber: 'PO-2026-0002',
  catalogItemId: 'item-1548',
  catalogItemName: 'Ölfilter',
  quantityReceived: 6,
  quantityInvoiced: 0,
  quantityPending: 6,
  lastUnitCost: 17,
}

async function mockVendor(page: Page, receipts: unknown[]) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Filter Teile GmbH' })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill(json(receipts)),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) =>
    route.fulfill(json({ ...vendor, purchase_orders: [], purchase_invoices: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
}

const open = (page: Page) =>
  new AutoCorePage(page, 'Neue Eingangsrechnung').navigate(`/purchase-bills/new?vendorId=${VENDOR_ID}`)

for (const width of [375, 1280]) {
  test.describe(`Purchase bill receipt terms (AUT-1548, ${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
    })

    test(`WHEN Lieferant mit gelieferter Ware THEN Bestellung, Menge mit Einheit, Kachel Netto, Untertitel (${width})`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      await mockVendor(page, [receipt])
      await open(page)

      await expect(page.getByText('Gelieferte, noch nicht berechnete Ware: 1 Bestellung')).toBeVisible()
      await expect(page.getByText('Bestellung PO-2026-0002')).toBeVisible()
      await expect(page.getByText('1 Position · 6 Stk. offen')).toBeVisible()
      await expect(page.getByPlaceholder('Nach Bestell-Nr. filtern')).toBeVisible()
      await expect(page.getByText('Lieferantenrechnung erfassen und mit gelieferter Ware abgleichen')).toBeVisible()
      await expect(page.getByText('Netto', { exact: true })).toBeVisible()
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`bill-receipt-terms-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })

    test(`WHEN Eingang übernommen THEN "in dieser Rechnung: 6 Stk." statt 0 offen (${width})`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      await mockVendor(page, [receipt])
      await open(page)

      await page.getByRole('checkbox').first().click()
      await expect(page.getByText('1 Position · in dieser Rechnung: 6 Stk.')).toBeVisible()
      await expect(page.getByText('offen', { exact: false }).filter({ hasText: '0 Stk.' })).toHaveCount(0)
      await testInfo.attach(`bill-receipt-in-bill-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })

    test(`WHEN keine gelieferte Ware THEN Leerzustand (${width})`, async ({ page }, testInfo) => {
      await mockVendor(page, [])
      await open(page)
      await expect(page.getByText('Keine gelieferte, noch nicht berechnete Ware gefunden')).toBeVisible()
      await testInfo.attach(`bill-receipt-empty-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
