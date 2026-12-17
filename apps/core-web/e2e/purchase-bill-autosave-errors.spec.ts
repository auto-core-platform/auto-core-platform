import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { DE_FINANCE } from './helpers/de-finance'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

/** AUT-1544: autosave errors tell a server answer from a lost connection (synthetic data). */
const BILL_ID = 'bill-autosave-1544'
const VENDOR_ID = 'vendor-autosave-1544'

type PatchAnswer = { status: number; body: unknown } | 'abort'

const POSTABLE_LINE = {
  id: 'line-aut-2641',
  description: 'Mahle Oil Filter',
  quantity: '1',
  unit_price: '111',
  tax_rate: 20,
  purchase_order_item_id: null,
}

type DraftOptions = {
  /** A line makes the bill postable. */
  postable?: boolean
  /** How long the autosave PATCH takes, so a click can land while it runs. */
  patchDelayMs?: number
}

async function openDraft(page: Page, answer: PatchAnswer, options: DraftOptions = {}) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  const bill = createMockPurchaseBill({
    id: BILL_ID,
    vendor_invoice_number: 'RE-1544',
    vendor,
    lines: options.postable ? [POSTABLE_LINE] : [],
    ...(options.postable ? { total_amount: '133.20' } : {}),
  })
  const patches: unknown[] = []
  const posts: unknown[] = []
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/post`), async (route) => {
    posts.push(route.request().postDataJSON())
    await new Promise((resolve) => setTimeout(resolve, 400))
    return route.fulfill(json({ ...bill, status: 'POSTED' }))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), async (route) => {
    if (route.request().method() !== 'PATCH') return route.fulfill(json(bill))
    patches.push(route.request().postDataJSON())
    if (options.patchDelayMs) await new Promise((resolve) => setTimeout(resolve, options.patchDelayMs))
    if (answer === 'abort') return route.abort('internetdisconnected')
    return route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify(answer.body),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill(json(vendor)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill(json(createMockListResponse([vendor]))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill(json([])),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill(json(createMockListResponse([]))),
  )
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/${BILL_ID}`)
  await page.getByLabel(DE_FINANCE.purchaseBills.form.vendorBillNumber).fill('RE-1544-neu')
  return { patches, posts }
}

/** Captures once the toast text sits fully inside the viewport (animation finished), so the THEN text is legible. */
async function shot(page: Page, testInfo: TestInfo, name: string, toastText: string) {
  const text = page.getByText(toastText)
  await expect(text).toBeVisible()
  await expect(text).toBeInViewport({ ratio: 1 })
  await expect(text.locator('xpath=ancestor::li[1]')).toHaveCSS('opacity', '1')
  await testInfo.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
}

test.describe('Purchase bill autosave errors (AUT-1544)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
  })

  test('lost connection keeps the connection hint', async ({ page }, testInfo) => {
    await openDraft(page, 'abort')
    await expect(page.getByText(deCommon.documentSave.checkConnection)).toBeVisible()
    await shot(page, testInfo, 'purchase-bill-autosave-offline-de-1280', deCommon.documentSave.checkConnection)
  })

  for (const width of [1280, 375]) {
    test(`AUT-2641 WHEN an amount is typed and Post is clicked while autosave runs THEN the dialog opens at the first click (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const { patches } = await openDraft(page, { status: 200, body: {} }, { postable: true, patchDelayMs: 1500 })
      const before = patches.length
      const postButton = page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first()
      await page.getByLabel(DE_FINANCE.purchaseBills.form.documentTotal).fill('133,20')
      await expect.poll(() => patches.length).toBeGreaterThan(before) // debounce passed: the PATCH is running now
      // Checked at once, not auto-waited: a button that is only enabled after the save would hide the lost click.
      expect(await postButton.isEnabled()).toBe(true)
      await postButton.click({ timeout: 500 })

      await expect(page.getByRole('alertdialog')).toBeVisible({ timeout: 1000 })
      await testInfo.attach(`purchase-bill-post-dialog-while-saving-de-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    })
  }

  test('AUT-2641 WHEN the post is confirmed with a double click THEN it is posted once', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const { posts } = await openDraft(page, { status: 200, body: {} }, { postable: true })
    await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click()
    await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.postBill }).dblclick()

    await expect(page.getByText(DE_FINANCE.purchaseBills.form.toast.billPosted)).toBeVisible()
    expect(posts).toHaveLength(1)
    await testInfo.attach('purchase-bill-double-click-posted-once-de-1280', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })

  test('AUT-2641 WHEN saving before the post fails THEN a toast gives the reason and nothing is posted', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const { posts } = await openDraft(page, { status: 400, body: { message: 'Betrag ungültig', code: 'VALIDATION_ERROR' } }, { postable: true })
    await page.getByLabel(DE_FINANCE.purchaseBills.form.documentTotal).fill('133,20')
    await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click()
    await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.postBill }).click()

    await shot(page, testInfo, 'purchase-bill-post-save-failed-toast-de-1280', DE_FINANCE.purchaseBills.form.toast.postFailed)
    expect(posts).toHaveLength(0)
  })
})
