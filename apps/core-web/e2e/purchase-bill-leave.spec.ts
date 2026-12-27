import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import { DE_FINANCE } from './helpers/de-finance'
import { mockPurchaseInvoiceSummary } from './utils/purchase-invoice-summary-mock'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

/** AUT-3262: a new bill asks before it is lost, and becomes a draft by itself once it is complete (synthetic data). */
const text = deFinance.purchaseBills
const VENDOR_ID = 'vendor-leave-3262'
const BILL_ID = 'bill-leave-3262'

async function openNewBill(page: Page) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  const draft = createMockPurchaseBill({ id: BILL_ID, vendor_invoice_number: 'RE-3262', vendor, status: 'DRAFT', total_amount: '12.00' })
  const state = { created: 0 }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill({ json: vendor }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill({ json: createMockListResponse([vendor]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill({ json: [] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill({ json: createMockListResponse([]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/duplicate-check'), (route) =>
    route.fulfill({ json: { duplicate: null, similar: null } }),
  )
  // The list page behind "Cancel" and "Back".
  await mockPurchaseInvoiceSummary(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/capped-count'), (route) =>
    route.fulfill({ json: { count: 0, isCapped: false } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) =>
    route.fulfill({ json: draft }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: createMockListResponse([]) })
    state.created += 1
    return route.fulfill({ status: 201, json: draft })
  })
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/new?vendorId=${VENDOR_ID}`)
  await expect(page.getByPlaceholder(text.form.searchPartsPlaceholder)).toBeVisible()
  return state
}

async function addFreeLine(page: Page) {
  const search = page.getByPlaceholder(text.form.searchPartsPlaceholder)
  await search.fill('Fracht')
  await expect(page.getByText('„Fracht“ als freie Position hinzufügen (Enter)')).toBeVisible()
  await search.press('Enter')
}

test('WHEN a typed bill is left by sidebar or reload THEN it asks first (1280)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const errors = trackFlowErrors(page)
  const state = await openNewBill(page)
  await page.getByLabel(text.form.vendorBillNumber).fill('RE-3262')

  const reload = page.waitForEvent('dialog')
  // The reload stays pending while the browser asks; dismissing keeps the page.
  void page.evaluate(() => window.location.reload())
  const prompt = await reload
  expect(prompt.type()).toBe('beforeunload')
  await prompt.dismiss()

  await page.getByRole('navigation').getByRole('link', { name: 'Verkaufsrechnungen' }).click()
  await expect(page.getByRole('alertdialog')).toContainText(text.leave.message)
  await expect(page).toHaveURL(/\/purchase-bills\/new/)
  await testInfo.attach('purchase-bill-new-leave-dialog-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  await page.getByRole('button', { name: text.leave.stay }).click()
  await expect(page.getByLabel(text.form.vendorBillNumber)).toHaveValue('RE-3262')
  expect(state.created).toBe(0)
  expect(errors.consoleErrors).toEqual([])
  expect(errors.failedResponses).toEqual([])
})

test('WHEN browser back is used on a typed bill THEN it asks, and an empty one leaves at once (375)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = trackFlowErrors(page)
  await openNewBill(page)
  // An in-app entry to go back from.
  await page.getByRole('link', { name: DE_FINANCE.actions.cancel }).click()
  await expect(page).toHaveURL(/\/purchase-bills$/)
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await page.getByRole('link', { name: DE_FINANCE.purchaseBills.list.create }).first().click()
  await expect(page).toHaveURL(/\/purchase-bills\/new/)
  await page.getByLabel(text.form.vendorBillNumber).fill('RE-3262')

  await page.goBack()

  await expect(page.getByRole('alertdialog')).toContainText(text.leave.title)
  await expect(page).toHaveURL(/\/purchase-bills\/new/)
  await testInfo.attach('purchase-bill-new-back-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  await page.getByRole('button', { name: text.leave.discard }).click()
  await expect(page).toHaveURL(/\/purchase-bills$/)
  expect(errors.consoleErrors).toEqual([])
  expect(errors.failedResponses).toEqual([])
})

test('WHEN supplier, number and a priced line are there THEN one draft is created in place (375)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = trackFlowErrors(page)
  const state = await openNewBill(page)
  await page.getByLabel(text.form.vendorBillNumber).fill('RE-3262')
  await addFreeLine(page)
  await page.getByRole('textbox', { name: DE_FINANCE.columns.unitCost }).first().fill('10')

  await expect(page).toHaveURL(new RegExp(`/purchase-bills/new\\?draft=${BILL_ID}$`))
  await expect(page.getByRole('button', { name: DE_FINANCE.actions.postBill })).toBeVisible()
  await expect(page.getByRole('textbox', { name: DE_FINANCE.columns.unitCost }).first()).toHaveValue('10')
  await testInfo.attach('purchase-bill-new-auto-draft-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(state.created).toBe(1)
  expect(errors.consoleErrors).toEqual([])
  expect(errors.failedResponses).toEqual([])
})
