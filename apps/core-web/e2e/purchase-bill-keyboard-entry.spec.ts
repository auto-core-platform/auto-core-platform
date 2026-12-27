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

/** AUT-3261: a stack of bills without the mouse. Every bill is a draft once created and posted once booked. */
async function mockBillStack(page: Page) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  const bills = new Map<string, ReturnType<typeof createMockPurchaseBill>>()
  const posted: string[] = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill(json(createMockListResponse([vendor]))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill(json(vendor)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill(json([])),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill(json(createMockListResponse([]))),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/duplicate-check'), (route) =>
    route.fulfill(json({ duplicate: null, similar: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), (route) => {
    const sent = route.request().postDataJSON() as { vendorInvoiceNumber: string; invoiceDate: string; documentTotal: number }
    const id = `bill-stack-${bills.size + 1}`
    const bill = createMockPurchaseBill({
      id,
      vendor,
      vendor_invoice_number: sent.vendorInvoiceNumber,
      invoice_date: sent.invoiceDate,
      status: 'DRAFT',
      total_amount: '120.00',
      document_total: String(sent.documentTotal),
      lines: [{ id: `${id}-line`, purchase_invoice_id: id, purchase_order_item_id: null, description: 'Fracht', quantity: '1', unit_price: '100', tax_rate: '20', line_total: '100' }],
    })
    bills.set(id, bill)
    for (const path of ['', '/post']) {
      void page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${id}${path}`), (request) => {
        if (path === '/post') {
          posted.push(sent.vendorInvoiceNumber)
          bills.set(id, { ...bill, status: 'POSTED' })
        }
        return request.fulfill(json(bills.get(id)))
      })
    }
    return route.fulfill(json(bill))
  })
  return { posted }
}

test.describe('Purchase bill stack by keyboard (AUT-3261)', () => {
  test('DE: WHEN two bills are booked without the mouse THEN each needs at most 20 keys besides content', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page)
    const { posted } = await mockBillStack(page)
    await new AutoCorePage(page, deFinance.purchaseBills.form.logNewTitle).navigate('/purchase-bills/new')

    let keys = 0
    const press = async (key: string) => {
      keys += 1
      await page.keyboard.press(key)
    }
    const type = (text: string) => page.keyboard.type(text)
    const vendorField = page.locator('#vendor-combobox')
    const search = page.locator('#bill-item-search')

    for (const [index, number] of ['RE-3261-1', 'RE-3261-2'].entries()) {
      keys = 0
      await expect(vendorField).toBeFocused()
      await press('Enter')
      await expect(page.getByRole('option', { name: 'Teile Beispiel GmbH' })).toBeVisible()
      await type('Teile')
      await press('Enter')
      await expect(vendorField).toBeFocused()
      await press('Tab')
      await type(number)
      // Invoice date, due date (each with its calendar button), then the document total.
      for (let step = 0; step < 5; step += 1) await press('Tab')
      await expect(page.locator('#documentTotal')).toBeFocused()
      // The second paper bill is 2 cents off, so its dialog offers the longer "round" label.
      await type(index === 0 ? '120' : '120,02')
      for (let step = 0; step < 6 && !(await search.evaluate((el) => el === document.activeElement)); step += 1) {
        await press('Tab')
      }
      await expect(search).toBeFocused()
      await type('Fracht')
      await expect(page.getByRole('option')).toBeVisible()
      await press('Enter')
      const unitCost = page.getByRole('textbox', { name: deFinance.columns.unitCost })
      await expect(unitCost).toBeFocused()
      await type('100')
      await press('Enter')
      await expect(search).toBeFocused()
      await press('Control+Enter')
      const next = page.getByRole('button', { name: deFinance.purchaseBills.form.postAndNext })
      await expect(next).toBeEnabled()
      if (index === 0) await shot(page, testInfo, 'bill-stack-post-and-next-de-1280')
      if (index === 1) {
        await expect(page.getByRole('button', { name: deFinance.purchaseBills.form.postRound })).toBeVisible()
        const dialog = page.getByRole('alertdialog')
        expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
        await shot(page, testInfo, 'bill-stack-round-and-next-dialog-de-1280')
      }
      await press('Tab')
      await press('Tab')
      await expect(next).toBeFocused()
      await press('Enter')
      expect(keys).toBeLessThanOrEqual(20)
      await expect(page).toHaveURL(/\/purchase-bills\/new$/)
    }

    await expect(vendorField).toBeFocused()
    await shot(page, testInfo, 'bill-stack-next-empty-form-de-1280')
    expect(posted).toEqual(['RE-3261-1', 'RE-3261-2'])
    expect(errors.failedResponses).toEqual([])
    expect(errors.consoleErrors).toEqual([])
  })
})
