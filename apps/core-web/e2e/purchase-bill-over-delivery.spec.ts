import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import { DE_FINANCE } from './helpers/de-finance'

/** AUT-1547: a quantity above the delivered quantity is flagged at the line, not capped silently (synthetic data). */
const BILL_ID = 'bill-over-delivery-1547'
const VENDOR_ID = 'vendor-over-delivery-1547'
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const

async function openDraft(page: Page) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  const bill = createMockPurchaseBill({ id: BILL_ID, vendor_invoice_number: 'RE-1547', vendor, status: 'DRAFT', lines: [], total_amount: '100.00' })
  const state = { posted: 0, saved: [] as number[] }
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/post`), (route) => {
    state.posted += 1
    return route.fulfill(json(bill))
  })
  // Like the backend (validatePoItemsAvailability): a quantity above the 6 pending is a 400.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => {
    if (route.request().method() !== 'GET') {
      const items = (route.request().postDataJSON() as { items?: { quantity: number }[] }).items ?? []
      items.forEach((item) => state.saved.push(Number(item.quantity)))
      if (items.some((item) => Number(item.quantity) > 6)) {
        return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'Only 6 pending' }) })
      }
    }
    return route.fulfill(json(bill))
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
          quantityPending: 6,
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

for (const viewport of VIEWPORTS) {
  test.describe(`Bill over-delivery (AUT-1547) ${viewport.width}px`, () => {
    test.use({ viewport })

    test('quantity 10 of 6 is kept, flagged at the line and blocks posting', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page)
      const state = await openDraft(page)
      const qty = page.locator('tbody').getByRole('textbox', { name: DE_FINANCE.columns.qty }).first()
      await expect(qty).toHaveValue('6')
      await expect(page.getByText('von 6')).toBeVisible()
      await expect(page.getByTestId('over-delivery')).toHaveCount(0)

      await qty.fill('10')
      await expect(qty).toHaveValue('10')
      const hint = page.getByTestId('over-delivery')
      await expect(hint).toContainText('+4 über Lieferung (6)')
      await expect(page.getByText('Alle Änderungen gespeichert')).toHaveCount(0)
      await page.waitForTimeout(1500) // autosave debounce: nothing may be sent
      expect(state.saved.filter((quantity) => quantity > 6)).toEqual([])
      await hint.scrollIntoViewIfNeeded()
      await testInfo.attach(`bill-over-delivery-hint-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click()
      await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.postBill }).click()
      await expect(page.getByText('Menge über Lieferung: Positionen prüfen, dann buchen')).toBeVisible()
      expect(state.posted).toBe(0)
      await expect(page.locator('[data-sonner-toast]').first()).toHaveCSS('opacity', '1')
      await hint.scrollIntoViewIfNeeded()
      await testInfo.attach(`bill-over-delivery-post-blocked-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await qty.fill('6')
      await expect(page.getByTestId('over-delivery')).toHaveCount(0)
      expect(flowErrors.failedResponses).toEqual([])
      expect(flowErrors.consoleErrors).toEqual([])
    })
  })
}
