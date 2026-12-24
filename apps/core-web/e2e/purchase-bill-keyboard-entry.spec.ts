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
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

/** AUT-2344: quick entry on a purchase bill works by keyboard only (synthetic data). */
const BILL_ID = 'bill-keyboard-2344'
const VENDOR_ID = 'vendor-keyboard-2344'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const filter = { ...createMockInventoryItem({ id: 'i-1', sku: 'OF-1007-MAH', name: 'Ölfilter Mahle' }), cost_price: 17 }
const filter2 = { ...createMockInventoryItem({ id: 'i-2', sku: 'OF-1008-MAH', name: 'Ölfilter Mahle XL' }), cost_price: 21 }

async function openDraft(page: Page) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  const bill = createMockPurchaseBill({ id: BILL_ID, vendor_invoice_number: 'RE-2344', vendor, status: 'DRAFT', lines: [] })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => route.fulfill(json(bill)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill(json(vendor)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill(json(createMockListResponse([vendor]))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill(json([])),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => {
    const search = new URL(route.request().url()).searchParams.get('search') ?? ''
    const hits = [filter, filter2].filter((item) => item.sku.startsWith(search.toUpperCase()))
    return route.fulfill(json(createMockListResponse(hits)))
  })
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/${BILL_ID}`)
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Purchase bill keyboard quick entry (AUT-2344)', () => {
  test('DE: Enter takes the first hit, quantity Enter adds the line, focus returns to search', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page)
    await openDraft(page)
    const search = page.getByPlaceholder(deFinance.purchaseBills.form.searchPartsPlaceholder)
    await search.pressSequentially('OF-1007')
    await expect(page.getByText('OF-1007-MAH')).toBeVisible()
    await search.press('Enter')
    const qty = page.getByPlaceholder(deFinance.purchaseOrders.detail.qtyPlaceholder)
    await expect(qty).toBeFocused()
    await qty.fill('3')
    await qty.press('Enter')
    const row = page.getByRole('row').filter({ has: page.locator('input[value^="OF-1007-MAH"]') })
    await expect(row).toBeVisible()
    await expect(row.getByRole('textbox', { name: deFinance.columns.qty })).toHaveValue('3')
    await expect(row.getByRole('textbox', { name: DE_FINANCE.columns.unitCost })).toHaveValue('17')
    await expect(search).toBeFocused()
    await shot(page, testInfo, 'keyboard-entry-line-added-de-1280')
    expect(errors.failedResponses).toEqual([])
    expect(errors.consoleErrors).toEqual([])
  })

  test('DE: arrow keys pick another suggestion', async ({ page }, testInfo) => {
    await openDraft(page)
    const search = page.getByPlaceholder(deFinance.purchaseBills.form.searchPartsPlaceholder)
    await search.pressSequentially('OF-100')
    await expect(page.getByText('OF-1008-MAH')).toBeVisible()
    await search.press('ArrowDown')
    await expect(page.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true')
    await shot(page, testInfo, 'keyboard-entry-arrow-down-de-1280')
    await search.press('ArrowUp')
    await expect(page.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
    await search.press('ArrowDown')
    await search.press('Enter')
    await expect(page.getByPlaceholder(deFinance.purchaseOrders.detail.qtyPlaceholder)).toBeFocused()
    await expect(search).toHaveValue(/OF-1008-MAH/)
  })

  test('DE: without a hit Enter still offers the free line', async ({ page }, testInfo) => {
    await openDraft(page)
    const search = page.getByPlaceholder(deFinance.purchaseBills.form.searchPartsPlaceholder)
    await search.pressSequentially('Fracht')
    await expect(page.getByText(deFinance.purchaseBills.form.addFreeLine.replace('{{text}}', 'Fracht'))).toBeVisible()
    await shot(page, testInfo, 'keyboard-entry-free-line-offer-de-1280')
    await search.press('Enter')
    await expect(page.locator('input[value="Fracht"]')).toBeVisible()
  })
})
