import { type Page } from '@playwright/test'
import { expect, test } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockListResponse, createMockPurchaseOrder, createMockVendor } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

const PO_ID = 'po-files-1'
const VENDOR_ID = 'vendor-files-1'
const files = deFinance.orderFiles
const setup = deFinance.orderSetup

const vendor = {
  ...createMockVendor({ id: VENDOR_ID, name: 'Beispiel Teilehandel' }),
  purchase_orders: [],
  purchase_invoices: [],
  contacts: [],
  supportedBrands: [{ id: 1, name: 'Marke A' }],
}

test.use({ viewport: { width: 375, height: 812 } })

async function mockOrder(page: Page) {
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), (route) => route.fulfill({ json: [] }))
  const group = {
    settingId: 'setting-a',
    method: 'FILE',
    brandNames: ['Marke A'],
    formatName: 'CSV Teile',
    portalUrl: 'https://portal.example.com/order',
    lines: [{ lineNumber: 1, partNumber: '000123', quantity: '2', description: 'Ölfilter' }],
    issues: [],
    downloadCount: 0,
    needsDownload: true,
    alreadyOrdered: false,
    uploadedAt: null as string | null,
    portalOrderNumber: null as string | null,
    changed: false,
  }
  const order = createMockPurchaseOrder({
    id: PO_ID,
    order_number: 'PO-2026-0007',
    status: 'DRAFT',
    vendor_id: VENDOR_ID,
    vendor,
    items: [{ id: 'item-1', catalog_item_id: 'cat-1', quantity: 2, quantity_received: 0, unit_cost: 15, catalog_item: { sku: '000123', name: 'Ölfilter' } }],
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), (route) => route.fulfill({ json: order }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill({ json: createMockListResponse([vendor]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/order-files`), (route) =>
    route.fulfill({ json: { perFile: true, orderType: null, orderTypes: [], backOrderAllowed: true, asksBackOrder: false, missingBrands: [], notAtSupplier: false, files: [group] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/order-files/setting-a/download`), (route) => {
    group.downloadCount = 1
    group.needsDownload = false
    return route.fulfill({ contentType: 'text/csv', headers: { 'Content-Disposition': 'attachment; filename="PO-2026-0007.csv"' }, body: '000123;2\r\n' })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/order-files/setting-a/confirm`), (route) => {
    group.uploadedAt = new Date().toISOString()
    group.portalOrderNumber = (route.request().postDataJSON() as { portalOrderNumber: string }).portalOrderNumber
    return route.fulfill({ json: {} })
  })
}

test('AUT-4579: WHEN the order file is downloaded and confirmed THEN only the yes answer marks it uploaded', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await mockOrder(page)
  await page.goto(`/purchase-orders/${PO_ID}`)

  const card = page.getByTestId('po-order-files')
  await expect(card.getByRole('button', { name: files.confirm.FILE })).toBeDisabled()
  await expect(card.getByText(files.downloadFirst)).toBeVisible()
  await expectNoPageScroll(page)
  await testInfo.attach('po-order-files-card-de-375', { body: await card.screenshot(), contentType: 'image/png' })

  const downloaded = page.waitForEvent('download')
  await card.getByRole('button', { name: files.download }).click()
  expect((await downloaded).suggestedFilename()).toBe('PO-2026-0007.csv')

  const dialog = page.getByRole('dialog', { name: files.question.FILE })
  await dialog.getByLabel(files.portalNumber).fill('P-77')
  await testInfo.attach('po-order-files-confirm-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  await dialog.getByRole('button', { name: files.yes, exact: true }).click()

  await expect(card.getByText('P-77', { exact: false })).toBeVisible()
  await expect(card.getByRole('button', { name: files.confirm.FILE })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('AUT-4579: WHEN the ordering tab of a supplier is opened THEN settings and formats fit a phone', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 25, totalPages: 0 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendor-credit-notes'), (route) =>
    route.fulfill({ json: createMockListResponse([]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill({ json: vendor }))
  for (const part of ['bank-history', 'articles']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/${part}`), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/payables`), (route) =>
    route.fulfill({ json: { open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/invoices`), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) =>
    route.fulfill({ json: { data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } } }),
  )
  const spec = { fileType: 'CSV', delimiter: ';', charset: 'windows-1252', lineEnd: 'CRLF', header: false, wholeQuantities: true, columns: [{ field: 'partNumber' }] }
  await page.route(AutoCorePage.apiRouteMatcher('/api/order-setup/formats'), (route) =>
    route.fulfill({ json: [{ id: 'format-1', name: 'CSV Teile', kind: 'CONFIGURABLE', spec }] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/order-setup/vendors/${VENDOR_ID}/settings`), (route) =>
    route.fulfill({
      json: [{ id: 'setting-1', brandId: null, brandName: null, method: 'FILE', formatId: 'format-1', portalUrl: 'https://portal.example.com', customerNumber: 'K-100', orderTypes: [] }],
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/order-setup/preview-orders'), (route) =>
    route.fulfill({ json: [{ id: PO_ID, orderNumber: 'PO-2026-0007' }] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/order-setup/preview'), (route) => route.fulfill({ json: { content: '000123;2\r\n', issues: [] } }))

  await page.route(AutoCorePage.apiRouteMatcher('/api/supplier-returns/rules'), (route) => route.fulfill({ json: [] }))

  await page.goto(`/vendors/${VENDOR_ID}?tab=ordering`)
  await expect(page.getByTestId('order-setting')).toContainText('CSV Teile')
  await expectNoPageScroll(page)
  await testInfo.attach('vendor-ordering-tab-de-375', { body: await page.getByRole('tabpanel').screenshot(), contentType: 'image/png' })

  await page.getByRole('button', { name: setup.addSetting }).click()
  const settingDialog = page.getByRole('dialog', { name: setup.addSetting })
  await expect(settingDialog.getByText(setup.problems.format)).toBeVisible()
  await testInfo.attach('vendor-order-setting-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  await settingDialog.getByRole('button', { name: deFinance.actions.cancel }).click()

  await page.getByRole('button', { name: setup.addFormat }).click()
  const formatDialog = page.getByRole('dialog', { name: setup.addFormat })
  await formatDialog.getByRole('button', { name: setup.preview }).click()
  await expect(formatDialog.getByTestId('order-preview')).toContainText('000123;2')
  await formatDialog.getByTestId('order-preview').scrollIntoViewIfNeeded()
  await testInfo.attach('vendor-order-format-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})
