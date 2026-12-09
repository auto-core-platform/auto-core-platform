import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import {
  createMockInventoryItem,
  createMockListResponse,
  createMockPurchaseBill,
  createMockVendor,
} from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import { DE_FINANCE } from './helpers/de-finance'
import { pageOverflow } from './utils/phone-layout'

/** AUT-1528: article search offers other brands in their own group and works for vendors without brands (synthetic data). */
const BILL_ID = 'bill-brand-search-1528'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function openDraft(page: Page, vendorId: string, brands: Array<{ id: number; name: string }>, hits: unknown[]) {
  const vendor = createMockVendor({ id: vendorId, name: 'Teile Beispiel GmbH', supportedBrands: brands })
  const bill = createMockPurchaseBill({ id: BILL_ID, vendor_invoice_number: 'RE-1528', vendor, status: 'DRAFT', lines: [] })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => route.fulfill(json(bill)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendorId}`), (route) => route.fulfill(json(vendor)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill(json(createMockListResponse([vendor]))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendorId}/unbilled-receipts`), (route) =>
    route.fulfill(json([])),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill(json(createMockListResponse(hits))),
  )
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/${BILL_ID}`)
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

const bosch = createMockInventoryItem({ id: 'i-1', sku: 'BOSCH-1', name: 'Zündkerze Bosch', brand: 'Bosch' })
const mahle = createMockInventoryItem({ id: 'i-2', sku: 'MAHLE-1', name: 'Ölfilter Mahle', brand: 'Mahle' })

test.describe('Purchase bill article search by brand (AUT-1528)', () => {
  for (const width of [375, 1280]) {
    test(`${width}px DE: other-brand article is listed in "Weitere Artikel"`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const errors = trackFlowErrors(page)
      await openDraft(page, 'vendor-bosch-1528', [{ id: 1, name: 'Bosch' }], [bosch, mahle])
      await page.getByPlaceholder(DE_FINANCE.purchaseBills.form.searchPartsPlaceholder).fill('Mahle')
      await expect(page.getByText(DE_FINANCE.purchaseBills.form.otherPartsGroup)).toBeVisible()
      await expect(page.getByText('MAHLE-1')).toBeVisible()
      await expect(page.getByText(DE_FINANCE.purchaseBills.form.vendorBrandGroup)).toBeVisible()
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await shot(page, testInfo, `brand-search-other-group-de-${width}`)
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })
  }

  test('vendor without brands: search finds articles', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page)
    await openDraft(page, 'vendor-nobrand-1528', [], [mahle])
    await page.getByPlaceholder(DE_FINANCE.purchaseBills.form.searchPartsPlaceholder).fill('Mahle')
    await expect(page.getByText('MAHLE-1')).toBeVisible()
    await expect(page.getByText(DE_FINANCE.purchaseBills.form.noMatchingItems)).toHaveCount(0)
    await shot(page, testInfo, 'brand-search-no-brands-de-1280')
    expect(errors.failedResponses).toEqual([])
    expect(errors.consoleErrors).toEqual([])
  })

  test('no hit: empty state offers the free line', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page)
    await openDraft(page, 'vendor-empty-1528', [], [])
    await page.getByPlaceholder(DE_FINANCE.purchaseBills.form.searchPartsPlaceholder).fill('Nirgends')
    await expect(page.getByText(DE_FINANCE.purchaseBills.form.noMatchingItems)).toBeVisible()
    await expect(page.getByText('„Nirgends“ als freie Position hinzufügen (Enter)')).toBeVisible()
    await shot(page, testInfo, 'brand-search-empty-free-line-de-1280')
    expect(errors.failedResponses).toEqual([])
    expect(errors.consoleErrors).toEqual([])
  })
})
