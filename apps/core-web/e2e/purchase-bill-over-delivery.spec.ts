import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import { DE_FINANCE } from './helpers/de-finance'

/** AUT-4594: a bill for more than was delivered keeps the paper quantity and asks what happens to the rest (synthetic data). */
const BILL_ID = 'bill-over-delivery-1547'
const VENDOR_ID = 'vendor-over-delivery-1547'
const VIEWPORT = { width: 375, height: 812 }

async function openDraft(page: Page) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  const bill = createMockPurchaseBill({ id: BILL_ID, vendor_invoice_number: 'RE-1547', vendor, status: 'DRAFT', lines: [], total_amount: '100.00' })
  const state = { saved: 0, post: null as unknown }
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/post`), (route) => {
    state.post = route.request().postDataJSON()
    return route.fulfill(json(bill))
  })
  // Like the backend: the saved draft names what is billed above the 6 delivered.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => {
    if (route.request().method() !== 'GET') {
      const items = (route.request().postDataJSON() as { items?: { quantity: number }[] }).items ?? []
      state.saved = Number(items[0]?.quantity ?? 0)
    }
    const differences =
      state.saved > 6
        ? [{ purchaseOrderItemId: 'poi-1547', vehiclePurchaseId: null, description: 'Ölfilter', shortageQuantity: String(state.saved - 6), priceExcess: '0.00', goodsCanFollow: true }]
        : []
    return route.fulfill(json({ ...bill, differences }))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill(json(vendor)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill(json(createMockListResponse([vendor]))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill(
      json([
        {
          purchaseOrderId: 'po-1547',
          purchaseOrderNumber: 'PO-2026-0002',
          catalogItemId: 'cat-1547',
          purchaseOrderItemId: 'poi-1547',
          catalogItemName: 'Ölfilter',
          quantityReceived: 6,
          quantityBilledElsewhere: 0,
          quantityPending: 6,
          deliveries: [{ receivedOn: '2026-11-28', deliveryNoteNumber: null, quantity: 6 }],
          quantityAwaited: 4,
          lastUnitCost: 8,
        },
      ]),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill(json(createMockListResponse([]))),
  )
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/${BILL_ID}`)
  await page.getByText('PO-2026-0002').first().click()
  return state
}

test.describe('Bill for more than was delivered (AUT-4594)', () => {
  test.use({ viewport: VIEWPORT })

  test('WHEN 10 are billed and 6 arrived THEN posting asks what happens to the other 4', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    const state = await openDraft(page)
    const qty = page.locator('tbody').getByRole('textbox', { name: DE_FINANCE.columns.qty }).first()
    await expect(qty).toHaveValue('6')
    await qty.fill('10')
    await expect(page.getByTestId('not-delivered')).toHaveText('4 Stück noch nicht geliefert')

    await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click()
    const dialog = page.getByRole('alertdialog')
    const confirm = dialog.getByRole('button', { name: DE_FINANCE.actions.postBill })
    await expect(dialog.getByTestId('bill-difference')).toContainText('4 Stück noch nicht geliefert')
    await expect(confirm).toBeDisabled()
    await dialog.getByText(DE_FINANCE.purchaseBills.differences.goodsFollow).click()
    await expect(confirm).toBeEnabled()
    await testInfo.attach('bill-missing-goods-post-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await confirm.click()
    await expect.poll(() => state.post).toMatchObject({
      differences: [{ purchaseOrderItemId: 'poi-1547', shortageChoice: 'GOODS_FOLLOW' }],
    })
    expect(flowErrors.failedResponses).toEqual([])
    expect(flowErrors.consoleErrors).toEqual([])
  })
})
