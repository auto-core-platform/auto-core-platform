import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import {
  createMockCreditNote,
  createMockInvoiceCreditContext,
  createMockListResponse,
  createMockPurchaseBill,
  createMockVendor,
  createMockWorkshopOrder,
} from './utils/mock-factories'
import { DE_FINANCE } from './helpers/de-finance'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2641: the first click on the main action saves open changes first, then runs the action (synthetic data). */
const BILL_ID = 'bill-aut-2641'
const VENDOR_ID = 'vendor-aut-2641'
const SLOW_PATCH_MS = 1500

const line = {
  id: 'line-aut-2641',
  description: 'Mahle Oil Filter',
  quantity: '1',
  unit_price: '111',
  tax_rate: 20,
  purchase_order_item_id: null,
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
}

async function openBill(page: Page, patchStatus = 200) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  const bill = createMockPurchaseBill({ id: BILL_ID, vendor_invoice_number: 'RE-2641', vendor, lines: [line], total_amount: '133.20' })
  const patches: unknown[] = []
  const posts: unknown[] = []
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), async (route) => {
    if (route.request().method() !== 'PATCH') return route.fulfill(json(bill))
    patches.push(route.request().postDataJSON())
    await new Promise((resolve) => setTimeout(resolve, patchStatus === 200 ? SLOW_PATCH_MS : 100))
    return patchStatus === 200
      ? route.fulfill(json(bill))
      : route.fulfill(json({ message: 'Betrag ungültig', code: 'VALIDATION_ERROR' }, patchStatus))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/post`), async (route) => {
    posts.push(route.request().postDataJSON())
    await new Promise((resolve) => setTimeout(resolve, 400))
    return route.fulfill(json({ ...bill, status: 'POSTED' }))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill(json(vendor)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill(json(createMockListResponse([]))))
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/${BILL_ID}`)
  return { patches, posts }
}

test.describe('Eingangsrechnung buchen: erster Klick (AUT-2641)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN an amount is typed and "Rechnung buchen" is clicked while autosave runs THEN the dialog opens at the first click and the button was never disabled (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const { patches } = await openBill(page)
      const postButton = page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first()

      await page.getByLabel(DE_FINANCE.purchaseBills.form.documentTotal).fill('133,20')
      await expect.poll(() => patches.length).toBe(1) // debounce passed: the PATCH is running now
      await expect(postButton).toBeEnabled()
      await postButton.click()

      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()
      await attach(page, testInfo, `purchase-bill-post-dialog-while-saving-de-${width}`)
    })
  }

  test('WHEN the post is confirmed with a double click THEN it is posted once', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const { posts } = await openBill(page)
    await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click()
    await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.postBill }).dblclick()

    await expect.poll(() => posts.length).toBeGreaterThan(0)
    await page.waitForTimeout(800)
    expect(posts).toHaveLength(1)
    await attach(page, testInfo, 'purchase-bill-double-click-posted-once-de-1280')
  })

  test('WHEN saving before the post fails THEN a toast gives the reason and nothing is posted', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const { posts } = await openBill(page, 400)
    await page.getByLabel(DE_FINANCE.purchaseBills.form.documentTotal).fill('133,20')
    await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click()
    await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.postBill }).click()

    await expect(page.getByText(DE_FINANCE.purchaseBills.form.toast.postFailed)).toBeVisible()
    expect(posts).toHaveLength(0)
    await attach(page, testInfo, 'purchase-bill-post-save-failed-toast-de-1280')
  })
})

const INVOICE_ID = 'inv-2641'
const NOTE_ID = 'cn-2641'
const ITEM_ID = 'item-2641'
const REMAINING = [
  { originalItemId: ITEM_ID, remainingQuantity: '2.000', remainingNet: '100.00', remainingTax: '20.00', remainingGross: '120.00' },
]

async function openCreditNote(page: Page) {
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  const invoice = {
    id: INVOICE_ID, invoice_number: 'RE-2026-0042', status: 'FINALIZED', date: '2026-09-21T00:00:00.000Z',
    due_date: '2026-10-05T00:00:00.000Z', total_net: '100.00', total_tax: '20.00', total_gross: '120.00',
    tax_mode: 'STANDARD', customer_id: 'cust-2641', customer_credit_amount: '0.00', workshop_order_id: null,
    sales_order_id: null,
    customer: { id: 'cust-2641', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
    items: [{ id: ITEM_ID, description: 'Oil Filter', quantity: '2', unit_price: '50', tax_rate: '20', line_discount_type: null, line_discount_value: null, line_total: '100', revenue_group_name: 'Parts' }],
  }
  const note = createMockCreditNote({
    id: NOTE_ID, originalInvoiceId: INVOICE_ID, originalInvoiceNumber: 'RE-2026-0042', customerName: 'Jane Doe',
    items: [{ id: 'ci-1', originalInvoiceItemId: ITEM_ID, quantity: '1.000', snapshot: null }], remainingLines: REMAINING,
  })
  const patches: Array<{ reason: string; expectedVersion: number }> = []
  const finalizes: unknown[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: invoice }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
    route.fulfill({ json: createMockInvoiceCreditContext({ remainingLines: REMAINING }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${NOTE_ID}`), async (route) => {
    if (route.request().method() !== 'PATCH') return route.fulfill({ json: note })
    const payload = route.request().postDataJSON() as { reason: string; expectedVersion: number }
    patches.push(payload)
    await new Promise((resolve) => setTimeout(resolve, 1500))
    note.reason = payload.reason
    note.version = payload.expectedVersion + 1
    return route.fulfill({ json: note })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${NOTE_ID}/finalize`), async (route) => {
    finalizes.push(route.request().postDataJSON())
    await new Promise((resolve) => setTimeout(resolve, 400))
    return route.fulfill({ json: { ...note, status: 'FINALIZED', creditNumber: 'CN-2026-0005' } })
  })
  await page.goto(`/finance/credit-notes/${NOTE_ID}`)
  return { patches, finalizes }
}

test.describe('Gutschrift abschließen: erster Klick (AUT-2641)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN a field is changed and "Abschließen" is clicked during the PATCH THEN the confirmation opens at the first click and the saved state is finalized once (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const { patches, finalizes } = await openCreditNote(page)
      const finalize = page.getByRole('button', { name: DE_FINANCE.creditNotes.detail.actions.finalize })

      await page.locator('#credit-note-reason').fill('Falsche Menge berechnet')
      await expect.poll(() => patches.length).toBe(1) // the autosave PATCH is running
      await expect(finalize).toBeVisible()
      await expect(finalize).toBeEnabled()
      await finalize.click()

      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()
      await attach(page, testInfo, `credit-note-finalize-dialog-while-saving-de-${width}`)

      await dialog.getByRole('button', { name: DE_FINANCE.creditNotes.detail.finalizeDialog.confirm }).dblclick()
      await expect(page.getByText(DE_FINANCE.creditNotes.detail.toast.finalized)).toBeVisible()
      expect(finalizes).toHaveLength(1)
      expect(patches).toHaveLength(1) // the running save was waited for, not repeated or dropped
      expect(patches[0].reason).toBe('Falsche Menge berechnet')
    })
  }
})

test.describe('Rechnung ausstellen im Auftrag: keine stille Rückkehr (AUT-2641)', () => {
  test('WHEN the customer is blocked THEN the main action shows a toast with the reason', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const orderId = 'wo-aut-2641'
    const invoiceId = 'inv-wo-2641'
    const order = {
      ...createMockWorkshopOrder({ id: orderId, order_number: 'WO-2026-2641', status: 'COMPLETED' }),
      invoice: { id: invoiceId },
    }
    order.customer = { ...order.customer, block_level: 'INVOICING', block_reason: 'Offene Mahnung' }
    const draft = {
      id: invoiceId, status: 'DRAFT', invoice_number: null, draft_number: 'RE-D-2641', items: [],
      customer: { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster' },
      total_net: '100.00', total_tax: '20.00', total_gross: '120.00',
    }
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), (route) => route.fulfill(json(order)))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/estimates`), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${invoiceId}`), (route) => route.fulfill(json(draft)))
    // The issue link (Cmd+K / deep link) runs the same page action as the button.
    await new AutoCorePage(page, deWorkshop.checkout.primaryAction).navigate(
      `/workshop/orders/${orderId}?action=workOrder.issueInvoice`,
    )

    await expect(page.getByText('Kunde gesperrt: Offene Mahnung')).toBeVisible()
    await attach(page, testInfo, 'workshop-issue-customer-blocked-toast-de-1280')
  })
})
