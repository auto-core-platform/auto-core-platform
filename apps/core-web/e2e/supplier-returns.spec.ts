import { type Page, type TestInfo } from '@playwright/test'
import { expect, test } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseOrder, createMockStorageLocation, createMockVendor } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockReturnLine, createMockSupplierReturn } from './utils/supplier-return-mocks'
import { trackErrors } from './utils/track-errors'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { mockDeliveryTargets } from './utils/mock-delivery-targets'

const PO_ID = 'po-return-1'
const VENDOR_ID = 'vendor-return-1'
const texts = deFinance.supplierReturns

const vendor = {
  ...createMockVendor({ id: VENDOR_ID, name: 'Teilehandel Muster GmbH' }),
  purchase_orders: [],
  purchase_invoices: [],
  contacts: [],
  supportedBrands: [{ id: 1, name: 'Marke A' }],
}

test.use({ viewport: { width: 375, height: 812 } })

async function mock(page: Page, path: string, json: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json }))
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test('AUT-3298: WHEN 1 of 4 delivered parts is damaged THEN the receipt books 3 and complains 1', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await mockScopeContextHandshake(page)
  const order = createMockPurchaseOrder({
    id: PO_ID,
    order_number: 'PO-2026-0042',
    status: 'SENT',
    vendor_id: VENDOR_ID,
    vendor,
    items: [{ id: 'item-1', catalog_item_id: 'cat-1', quantity: 4, quantity_received: 0, unit_cost: 80, catalog_item: { sku: 'BP-1000', name: 'Bremsbelagsatz' } }],
  })
  await mock(page, `/api/purchase-orders/${PO_ID}`, order)
  await mock(page, `/api/purchase-orders/${PO_ID}/receipts`, [])
  await mock(page, '/api/vendors', createMockListResponse([vendor]))
  await mock(page, '/api/inventory', createMockListResponse([]))
  await mock(page, `/api/vendors/${VENDOR_ID}/unbilled-receipts`, [])
  await mock(page, '/api/inventory/locations', [createMockStorageLocation({ id: 'wh-parts', code: 'WH-VIE-01', name: 'Teilelager', type: 'warehouse' })])
  let sent: unknown = null
  await mockDeliveryTargets(page)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receive`), (route) => {
    sent = route.request().postDataJSON()
    return route.fulfill({ json: order })
  })

  await page.goto(`/purchase-orders/${PO_ID}`)
  await page.getByRole('button', { name: deFinance.actions.receiveGoods }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: /^Empfangsmenge/ }).fill('4')
  await dialog.getByRole('button', { name: texts.receive.complainNamed.replace('{{item}}', 'BP-1000') }).click()
  await dialog.getByRole('textbox', { name: texts.receive.quantityNamed.replace('{{item}}', 'BP-1000') }).fill('1')
  await expect(dialog.getByText(texts.receive.keepOpen)).toBeVisible()
  await expectNoPageScroll(page)
  await dialog.getByText(texts.receive.keepOpen).scrollIntoViewIfNeeded()
  await shot(page, testInfo, 'supplier-return-receipt-complaint-de-375')

  await dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }).click()
  await expect.poll(() => sent).toMatchObject({
    items: [{ itemId: 'item-1', quantity: 3 }],
    complaints: [{ itemId: 'item-1', quantity: 1, reason: 'DAMAGED', keepOpen: true }],
  })
  await expect(dialog).toBeHidden()
  expect(errors).toEqual([])
})

test('AUT-3298: WHEN an open return is opened from the list and approved in part THEN 3 of 5 are saved', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await mockScopeContextHandshake(page)
  const open = createMockSupplierReturn({
    returnDeadline: new Date().toISOString().slice(0, 10),
    deadlineState: 'SOON',
    lines: [createMockReturnLine({ quantity: 5, heldQuantity: 5, expectedAmount: 1900 })],
    expectedAmount: 1900,
  })
  await mock(page, '/api/supplier-returns', { data: [open], meta: { page: 1, hasMore: false } })
  await mock(page, `/api/supplier-returns/${open.id}`, open)
  await mock(page, `/api/supplier-returns/${open.id}/channel`, { method: 'EMAIL', portalUrl: null })
  await mock(page, '/api/vendors', createMockListResponse([vendor]))
  let approval: unknown = null
  await page.route(AutoCorePage.apiRouteMatcher(`/api/supplier-returns/${open.id}/approval`), (route) => {
    approval = route.request().postDataJSON()
    return route.fulfill({ json: open })
  })

  await page.goto('/supplier-returns')
  const row = page.getByTestId('supplier-return-row')
  await expect(row.getByTestId('return-deadline')).toBeVisible()
  await expectNoPageScroll(page)
  await shot(page, testInfo, 'supplier-return-list-de-375')

  await page.getByRole('button', { name: texts.list.create }).click()
  await expect(page.getByRole('dialog').getByLabel(texts.vendor)).toBeVisible()
  await shot(page, testInfo, 'supplier-return-new-de-375')
  await page.keyboard.press('Escape')

  await row.getByRole('link').click()
  await expect(page.getByRole('heading', { level: 1, name: open.returnNumber })).toBeVisible()
  await expectNoPageScroll(page)
  await shot(page, testInfo, 'supplier-return-detail-de-375')

  await page.getByRole('button', { name: texts.detail.send }).click()
  await expect(page.getByRole('dialog').getByLabel(texts.send.recipient)).toHaveValue('retouren@example.test')
  await shot(page, testInfo, 'supplier-return-send-de-375')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: texts.detail.approve }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(texts.approvalNumber).fill('FG-12')
  await dialog.getByLabel(/^Freigegeben/).fill('3')
  await shot(page, testInfo, 'supplier-return-approve-de-375')
  await dialog.getByRole('button', { name: texts.save }).click()
  await expect.poll(() => approval).toEqual({ approvalNumber: 'FG-12', lines: [{ lineId: 'line-1', approvedQuantity: 3 }] })
  await expect(dialog).toBeHidden()
  expect(errors).toEqual([])
})

test('AUT-3298: WHEN 342,00 is credited against 380,00 THEN the difference of 38,00 is shown', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await mockScopeContextHandshake(page)
  const sent = createMockSupplierReturn({
    status: 'SENT',
    sentAt: new Date().toISOString(),
    sentVia: 'EMAIL',
    lines: [createMockReturnLine({ heldQuantity: 0, shippedQuantity: 1, openShippedQuantity: 1 })],
  })
  await mock(page, `/api/supplier-returns/${sent.id}`, sent)
  await mock(page, '/api/vendor-credit-notes', {
    data: [{ id: 'note-1', vendor_id: 'vendor-1', vendor_name: vendor.name, credit_number: 'GS-77', credit_date: new Date().toISOString(), total_amount: '410.40', remaining_amount: '410.40' }],
    meta: { page: 1, pageSize: 50, totalCount: 1, pageCount: 1, hasMore: false },
    open_total: '410.40',
  })

  await page.goto(`/supplier-returns/${sent.id}`)
  await page.getByRole('button', { name: texts.detail.credit }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(texts.credit.note).selectOption('note-1')
  await dialog.getByLabel(/^Gutgeschrieben netto/).fill('342')
  await expect(dialog.getByTestId('credit-difference')).toContainText('38,00')
  await dialog.getByLabel(texts.credit.differenceReason).fill('Bearbeitungsgebühr')
  await shot(page, testInfo, 'supplier-return-credit-de-375')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: texts.detail.resolve }).click()
  await expect(page.getByRole('dialog').getByLabel(texts.resolve.what)).toBeVisible()
  await shot(page, testInfo, 'supplier-return-resolve-de-375')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: texts.detail.closeLine }).click()
  await expect(page.getByRole('dialog').getByLabel(texts.reason)).toBeVisible()
  await shot(page, testInfo, 'supplier-return-close-line-de-375')
  expect(errors).toEqual([])
})

test('AUT-3298: WHEN the supplier page shows the order tab THEN return terms can be added', async ({ page }, testInfo) => {
  await mockScopeContextHandshake(page)
  await mock(page, `/api/vendors/${VENDOR_ID}`, vendor)
  await mock(page, `/api/vendors/${VENDOR_ID}/open-orders`, { data: [] })
  await mock(page, `/api/vendors/${VENDOR_ID}/unbilled-receipts`, [])
  await mock(page, `/api/order-setup/vendors/${VENDOR_ID}/settings`, [])
  await mock(page, '/api/order-setup/formats', [])
  await mock(page, `/api/vendors/${VENDOR_ID}/payables`, { open_total: '0', overdue_total: '0', credit_total: '0' })
  await mock(page, `/api/vendors/${VENDOR_ID}/bank-history`, [])
  await mock(page, `/api/vendors/${VENDOR_ID}/articles`, createMockListResponse([]))
  await mock(page, '/api/vendor-credit-notes', { data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false }, open_total: '0' })
  await mock(page, '/api/brands', [{ id: 1, name: 'Marke A' }])
  await mock(page, '/api/supplier-returns/rules', [{ id: 'rule-1', brandId: 1, brandName: 'Marke A', returnDays: 30, deductionPercent: 10 }])

  await page.goto(`/vendors/${VENDOR_ID}?tab=ordering`)
  const rule = page.getByTestId('return-rule')
  await expect(rule).toContainText('30 Tage')
  await expectNoPageScroll(page)
  await rule.scrollIntoViewIfNeeded()
  await shot(page, testInfo, 'supplier-return-terms-de-375')

  await page.getByRole('button', { name: texts.rules.add }).click()
  await expect(page.getByRole('dialog').getByLabel(texts.rules.days)).toBeVisible()
  await shot(page, testInfo, 'supplier-return-term-dialog-de-375')
})
