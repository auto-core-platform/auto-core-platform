import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import { DE_FINANCE } from './helpers/de-finance'
import { expectNoPageScroll } from './utils/phone-layout'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

/** AUT-2431: "Eingangsrechnung anlegen" from a purchase order opens the bill form with upload (synthetic data). */
const VENDOR_ID = 'vendor-bill-order-2431'
const PO_ID = 'po-bill-order-2431'
const OTHER_PO_ID = 'po-bill-other-2431'
const BILL_ID = 'bill-from-order-2431'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const receipt = (poId: string, number: string, itemId: string, name: string) => ({
  purchaseOrderItemId: itemId,
  purchaseOrderId: poId,
  purchaseOrderNumber: number,
  catalogItemId: `cat-${itemId}`,
  catalogItemName: name,
  quantityReceived: 2,
  quantityInvoiced: 0,
  quantityBilledElsewhere: 0,
  quantityPending: 2,
  deliveries: [{ receivedOn: '2026-11-28', deliveryNoteNumber: null, quantity: 2 }],
  lastUnitCost: 40,
  unit: 'pcs',
})

async function mockBackend(page: Page) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  const bill = {
    ...createMockPurchaseBill({
      id: BILL_ID,
      vendor_invoice_number: 'RE-2431',
      vendor,
      status: 'DRAFT',
      total_amount: '96.00',
      lines: [
        {
          id: 'line-1',
          purchase_invoice_id: BILL_ID,
          purchase_order_item_id: 'poi-2431',
          description: 'Bremsscheibe',
          quantity: '2',
          unit_price: '40.00',
          tax_rate: '20',
          line_total: '96.00',
        },
      ],
    }),
    paid_amount: '0.00',
    open_amount: '0.00',
    payments: [],
    document: null,
  }
  const state = { created: null as { items?: Array<{ purchaseOrderItemId?: string }> } | null, uploads: 0 }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/document`), (route) => {
    if (route.request().method() === 'POST') {
      state.uploads += 1
      return route.fulfill(json({ filename: 'beleg.pdf', contentType: 'application/pdf', sizeBytes: 1, uploadedAt: new Date().toISOString() }))
    }
    return route.fulfill(json({ message: 'none' }, 404))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill(
      json([
        receipt(PO_ID, 'PO-2431', 'poi-2431', 'Bremsscheibe'),
        receipt(OTHER_PO_ID, 'PO-OTHER-2431', 'poi-other-2431', 'Ölfilter'),
      ]),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) =>
    route.fulfill(json({ ...vendor, purchase_orders: [], purchase_invoices: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill(json(createMockListResponse([]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/duplicate-check'), (route) => route.fulfill(json({ duplicate: false })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => route.fulfill(json(bill)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), (route) => {
    if (route.request().method() === 'POST') {
      state.created = route.request().postDataJSON()
      return route.fulfill(json(bill, 201))
    }
    return route.fulfill(json(createMockListResponse([])))
  })
  return state
}

for (const width of [375, 1280]) {
  test.describe(`Purchase bill from order (AUT-2431, ${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
    })

    test(`WHEN the old bill link is opened THEN the bill form shows vendor and the order's receipt preselected (${width})`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      await mockBackend(page)
      await new AutoCorePage(page, 'Neue Eingangsrechnung').navigate(
        `/purchase-invoices/new?vendorId=${VENDOR_ID}&poId=${PO_ID}`,
      )

      await expect(page).toHaveURL(new RegExp(`/purchase-bills/new\\?vendorId=${VENDOR_ID}&poId=${PO_ID}$`))
      await expect(page.getByRole('combobox').first()).toContainText('Teile Beispiel GmbH')
      await expect(page.getByLabel(DE_FINANCE.purchaseBills.form.vendorBillNumber)).toBeVisible()
      await expect(page.getByTestId('purchase-bill-document-input')).toBeAttached()
      await expect(page.getByRole('region', { name: DE_FINANCE.purchaseBills.document.title }).getByText(DE_FINANCE.purchaseBills.document.choose)).toBeVisible()
      await expect(page.getByRole('checkbox', { name: /PO-2431/ })).toBeChecked()
      await expect(page.getByRole('checkbox', { name: /PO-OTHER-2431/ })).not.toBeChecked()
      await expect(page.locator('input[value="Bremsscheibe"], :text("Bremsscheibe")').first()).toBeVisible()
      if (width < 600) await expectNoPageScroll(page)
      await testInfo.attach(`bill-from-order-preselected-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors.consoleErrors).toEqual([])
      expect(errors.failedResponses).toEqual([])
    })

    test(`WHEN the draft is saved THEN the bill detail with upload opens, no 404 (${width})`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      const state = await mockBackend(page)
      await new AutoCorePage(page, 'Neue Eingangsrechnung').navigate(`/purchase-bills/new?vendorId=${VENDOR_ID}&poId=${PO_ID}`)
      await expect(page.getByRole('checkbox', { name: /PO-2431/ })).toBeChecked()

      await page.getByLabel(DE_FINANCE.purchaseBills.form.vendorBillNumber).fill('RE-2431')
      await page.getByTestId('purchase-bill-document-input').setInputFiles({ name: 'beleg.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') })
      await expect(page.getByText('beleg.pdf')).toBeVisible()
      await page.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click()

      await expect(page).toHaveURL(new RegExp(`/purchase-bills/${BILL_ID}$`))
      await expect(page.getByTestId('purchase-bill-document-input')).toBeAttached()
      await expect(page.getByRole('region', { name: DE_FINANCE.purchaseBills.document.title }).getByText(DE_FINANCE.purchaseBills.document.choose)).toBeVisible()
      expect(state.created?.items?.map((l) => l.purchaseOrderItemId)).toEqual(['poi-2431'])
      expect(state.uploads).toBe(1)
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 })
      await testInfo.attach(`bill-from-order-saved-detail-upload-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors.consoleErrors).toEqual([])
      expect(errors.failedResponses).toEqual([])
    })
  })
}

test('AUT-3273 WHEN a bill is compared with the paper on a phone THEN sums and difference show before and after saving (390)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const errors = trackFlowErrors(page)
  await mockBackend(page)
  await new AutoCorePage(page, 'Neue Eingangsrechnung').navigate(`/purchase-bills/new?vendorId=${VENDOR_ID}&poId=${PO_ID}`)
  await expect(page.getByRole('checkbox', { name: /PO-2431/ })).toBeChecked()

  const form = deFinance.purchaseBills.form
  const amount = (label: string) => page.getByText(label, { exact: true }).locator('xpath=../following-sibling::div')
  const difference = page.getByTestId('bill-difference-tile')
  const expectSums = async () => {
    await expect(amount(form.summaryItems)).toHaveText(/80,00/)
    await expect(amount(form.summaryTax)).toHaveText(/16,00/)
    await expect(amount(form.summaryTotal)).toHaveText(/96,00/)
    await expect(difference).toContainText(/4,00/)
  }

  // The first field needs no scrolling, and total and difference share one row.
  await expect(page.getByRole('combobox').first()).toBeInViewport({ ratio: 1 })
  await expect(async () => {
    const totalBox = (await amount(form.summaryTotal).boundingBox())!
    const differenceBox = (await difference.boundingBox())!
    expect(differenceBox.y).toBeLessThan(totalBox.y + totalBox.height)
    expect(differenceBox.x).toBeGreaterThan(totalBox.x)
  }).toPass()

  await page.getByLabel(form.documentTotal).fill('100,00')
  await page.getByLabel(DE_FINANCE.purchaseBills.form.vendorBillNumber).fill('RE-2431')
  await expectSums()
  await expectNoPageScroll(page)
  await page.evaluate(() => window.scrollTo(0, 0))
  await testInfo.attach('bill-new-live-sums-de-390', { body: await page.screenshot(), contentType: 'image/png' })

  await page.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click()
  await expect(page).toHaveURL(new RegExp(`/purchase-bills/${BILL_ID}$`))
  // The mocked saved bill carries no paper total, so it is typed again.
  await page.getByLabel(form.documentTotal).fill('100,00')
  await expectSums()
  expect(errors.consoleErrors).toEqual([])
  expect(errors.failedResponses).toEqual([])
})
