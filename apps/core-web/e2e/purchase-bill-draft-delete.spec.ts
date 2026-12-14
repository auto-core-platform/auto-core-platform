import { test, expect, type Page } from '@playwright/test'
import { DE_FINANCE } from './helpers/de-finance'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { mockPurchaseInvoiceSummary } from './utils/purchase-invoice-summary-mock'
import { trackErrors } from './utils/track-errors'

/** AUT-1549: a draft is deleted from its own "…" menu (touch) and from the list row, both with an app dialog. */
const DELETE = DE_FINANCE.purchaseBills.delete
const VENDOR = createMockVendor({ id: 'v-del', name: 'Teile GmbH' })
const DRAFT_ID = 'bill-del-1'
const LINES = [
  { id: 'l1', purchase_invoice_id: DRAFT_ID, description: 'Bremsbeläge vorne', quantity: '2.00', unit_price: '50.00', tax_rate: 20, line_total: '100.00' },
]

function makeDraft() {
  return {
    ...createMockPurchaseBill({
      id: DRAFT_ID,
      vendor_invoice_number: 'UIA-ER-DEL',
      vendor: VENDOR,
      vendor_id: VENDOR.id,
      total_amount: '120.00',
      lines: LINES,
    }),
    paid_amount: '0.00',
    open_amount: '120.00',
  }
}

async function mockApi(page: Page, options: { rejectDelete?: boolean } = {}) {
  const rows = [makeDraft()]
  const deletes: string[] = []
  let gone = false
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill({ json: createMockListResponse([VENDOR]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR.id}/unbilled-receipts`), (route) =>
    route.fulfill({ json: [] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR.id}`), (route) => route.fulfill({ json: VENDOR }))
  await mockPurchaseInvoiceSummary(page)
  await mockCursorList(page, { path: '/api/purchase-invoices', rows })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${DRAFT_ID}`), async (route) => {
    const method = route.request().method()
    if (method === 'DELETE') {
      deletes.push(DRAFT_ID)
      if (options.rejectDelete) {
        await route.fulfill({ status: 409, json: { code: 'PURCHASE_INVOICE_NOT_DRAFT', message: 'no longer draft' } })
        return
      }
      rows.splice(0, rows.length)
      gone = true
      await route.fulfill({ status: 204, body: '' })
      return
    }
    if (gone) {
      await route.fulfill({ status: 404, json: { code: 'NOT_FOUND', message: 'gone' } })
      return
    }
    await route.fulfill({ json: makeDraft() })
  })
  return { deletes }
}

for (const width of [1280, 768, 375]) {
  test(`AUT-1549 WHEN the draft is deleted from its menu THEN the dialog names it and the list opens without it (${width}px)`, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const { deletes } = await mockApi(page)
    await page.setViewportSize({ width, height: 900 })
    await new AutoCorePage(page, 'Eingangsrechnung').navigate(`/purchase-bills/${DRAFT_ID}`)

    const menu = page.getByRole('button', { name: DELETE.menu })
    await expect(menu).toBeVisible()
    if (width < 768) expect((await menu.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await menu.click()
    await page.getByRole('menuitem', { name: DELETE.title }).click()

    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('UIA-ER-DEL')
    await expect(dialog).toContainText('Teile GmbH')
    await expect(dialog).toContainText('120,00')
    await testInfo.attach(`purchase-bill-draft-delete-dialog-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(deletes).toHaveLength(0)

    await dialog.getByRole('button', { name: DE_FINANCE.actions.delete }).click()

    await expect(page).toHaveURL(/\/purchase-bills$/)
    await expect(page.getByText('UIA-ER-DEL')).toHaveCount(0)
    expect(deletes).toEqual([DRAFT_ID])
    expect(errors).toEqual([])
    await testInfo.attach(`purchase-bill-draft-deleted-list-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-1549 WHEN the dialog is cancelled THEN nothing is deleted and the draft stays open', async ({ page }, testInfo) => {
  const { deletes } = await mockApi(page)
  await new AutoCorePage(page, 'Eingangsrechnung').navigate(`/purchase-bills/${DRAFT_ID}`)

  await page.getByRole('button', { name: DELETE.menu }).click()
  await page.getByRole('menuitem', { name: DELETE.title }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.cancel }).click()

  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/purchase-bills/${DRAFT_ID}$`))
  expect(deletes).toHaveLength(0)
  await testInfo.attach('purchase-bill-draft-delete-cancelled-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1549 WHEN the server rejects the delete THEN an error toast shows and the draft stays open', async ({ page }, testInfo) => {
  const { deletes } = await mockApi(page, { rejectDelete: true })
  await page.setViewportSize({ width: 1280, height: 900 })
  await new AutoCorePage(page, 'Eingangsrechnung').navigate(`/purchase-bills/${DRAFT_ID}`)

  await page.getByRole('button', { name: DELETE.menu }).click()
  await page.getByRole('menuitem', { name: DELETE.title }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.delete }).click()

  const toast = page.getByText(DE_FINANCE.purchaseBills.list.deleteFailed).first()
  await expect(toast).toBeVisible()
  await expect(toast).toBeInViewport({ ratio: 1 })
  await expect(page).toHaveURL(new RegExp(`/purchase-bills/${DRAFT_ID}$`))
  expect(deletes).toEqual([DRAFT_ID])
  await testInfo.attach('purchase-bill-draft-delete-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1549 WHEN a list row is deleted by right click THEN an app dialog (no browser confirm) asks with number, vendor and amount', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const { deletes } = await mockApi(page)
  let nativeDialogs = 0
  page.on('dialog', (dialog) => {
    nativeDialogs += 1
    void dialog.dismiss()
  })
  await page.setViewportSize({ width: 1280, height: 800 })
  await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')

  await page.getByText('UIA-ER-DEL').click({ button: 'right' })
  await page.getByRole('button', { name: DE_FINANCE.actions.delete }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('UIA-ER-DEL')
  await expect(dialog).toContainText('Teile GmbH')
  await expect(dialog).toContainText('120,00')
  await testInfo.attach('purchase-bills-list-delete-dialog-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  await dialog.getByRole('button', { name: DE_FINANCE.actions.delete }).click()
  await expect(page.getByText('UIA-ER-DEL')).toHaveCount(0)
  expect(deletes).toEqual([DRAFT_ID])
  expect(nativeDialogs).toBe(0)
  expect(errors).toEqual([])
})
