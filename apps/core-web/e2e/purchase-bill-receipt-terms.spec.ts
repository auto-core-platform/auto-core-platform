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
  unit: 'pcs',
}

const oilReceipt = {
  ...receipt,
  purchaseOrderItemId: 'poi-1548-oil',
  catalogItemId: 'item-1548-oil',
  catalogItemName: 'Motoröl',
  quantityReceived: 20,
  quantityPending: 20,
  lastUnitCost: 8,
  unit: 'l',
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

type Lang = 'de' | 'en'
const TEXT = {
  de: {
    heading: 'Gelieferte, noch nicht berechnete Ware: 1 Bestellung',
    order: 'Bestellung PO-2026-0002',
    pending: '1 Position · 6 Stk. offen',
    filter: 'Nach Bestell-Nr. filtern',
    net: 'Netto',
    inBill: '1 Position · in dieser Rechnung: 6 Stk.',
    zeroOpen: '0 Stk. offen',
    empty: 'Keine gelieferte, noch nicht berechnete Ware gefunden',
    mixed: '2 Positionen',
  },
  en: {
    heading: 'Delivered, not yet billed: 1 order',
    order: 'Order PO-2026-0002',
    pending: '1 line · 6 pcs open',
    filter: 'Filter by order #',
    net: 'Net',
    inBill: '1 line · in this bill: 6 pcs',
    zeroOpen: '0 pcs open',
    empty: 'No delivered, unbilled goods found',
    mixed: '2 lines',
  },
} as const

const open = (page: Page, lang: Lang = 'de') =>
  page.addInitScript((l) => window.localStorage.setItem('acp:ui-language', l), lang).then(() =>
    new AutoCorePage(page, 'Neue Eingangsrechnung').navigate(`/purchase-bills/new?vendorId=${VENDOR_ID}`))


const CASES: Array<{ lang: Lang; width: number }> = [
  { lang: 'de', width: 375 },
  { lang: 'de', width: 1280 },
  { lang: 'en', width: 375 },
]

for (const { lang, width } of CASES) {
  const T = TEXT[lang]
  test.describe(`Purchase bill receipt terms (AUT-1548, ${lang}, ${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
    })

    test(`WHEN Lieferant mit gelieferter Ware THEN Bestellung, Menge mit Einheit, Kachel Netto (${lang} ${width})`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      await mockVendor(page, [receipt])
      await open(page, lang)

      await expect(page.getByText(T.heading)).toBeVisible()
      await expect(page.getByText(T.order)).toBeVisible()
      await expect(page.getByText(T.pending)).toBeVisible()
      await expect(page.getByPlaceholder(T.filter)).toBeVisible()
      await expect(page.getByText(T.net, { exact: true }).first()).toBeVisible()
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`bill-receipt-terms-${lang}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })

    test(`WHEN Eingang übernommen THEN Menge in dieser Rechnung statt 0 offen (${lang} ${width})`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      await mockVendor(page, [receipt])
      await open(page, lang)

      await page.getByRole('checkbox').first().click()
      await expect(page.getByText(T.inBill)).toBeVisible()
      await expect(page.getByText(T.zeroOpen)).toBeHidden()
      await testInfo.attach(`bill-receipt-in-bill-${lang}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })
  })
}

for (const width of [375, 1280]) {
  test.describe(`Purchase bill receipt terms, states (AUT-1548, ${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
    })

    test(`WHEN keine gelieferte Ware THEN Leerzustand (${width})`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      await mockVendor(page, [])
      await open(page)
      await expect(page.getByText(TEXT.de.empty)).toBeVisible()
      await testInfo.attach(`bill-receipt-empty-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })

    test(`WHEN Bestellung mit Litern und Stück THEN Positionen ohne addierte Menge (${width})`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      await mockVendor(page, [receipt, oilReceipt])
      await open(page)
      await expect(page.getByText(TEXT.de.mixed, { exact: true })).toBeVisible()
      await expect(page.getByText(/ offen/)).toBeHidden()
      await testInfo.attach(`bill-receipt-mixed-units-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })
  })
}
