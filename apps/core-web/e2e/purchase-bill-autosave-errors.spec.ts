import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { DE_FINANCE } from './helpers/de-finance'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

/** AUT-1544: autosave errors tell a server answer from a lost connection (synthetic data). */
const BILL_ID = 'bill-autosave-1544'
const VENDOR_ID = 'vendor-autosave-1544'

type PatchAnswer = { status: number; body: unknown } | 'abort'

async function openDraft(page: Page, answer: PatchAnswer) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  const bill = createMockPurchaseBill({ id: BILL_ID, vendor_invoice_number: 'RE-1544', vendor, lines: [] })
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => {
    if (route.request().method() !== 'PATCH') return route.fulfill(json(bill))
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

  test('400 with field list names the field, not the connection', async ({ page }, testInfo) => {
    await openDraft(page, {
      status: 400,
      body: {
        statusCode: 400,
        message: ['items.0.taxRate must not be greater than 100'],
        error: 'Bad Request',
        code: 'HTTP_400',
      },
    })
    await expect(page.getByText('Eingabe ungültig: items.0.taxRate')).toBeVisible()
    await expect(page.getByText(deCommon.documentSave.checkConnection)).toHaveCount(0)
    await shot(page, testInfo, 'purchase-bill-autosave-400-fields-de-1280', 'Eingabe ungültig: items.0.taxRate')
  })

  test('409 asks to reload', async ({ page }, testInfo) => {
    await openDraft(page, { status: 409, body: { statusCode: 409, code: 'HTTP_409' } })
    await expect(page.getByText(deCommon.documentSave.conflict)).toBeVisible()
    await shot(page, testInfo, 'purchase-bill-autosave-409-de-1280', deCommon.documentSave.conflict)
  })

  test('lost connection keeps the connection hint', async ({ page }, testInfo) => {
    await openDraft(page, 'abort')
    await expect(page.getByText(deCommon.documentSave.checkConnection)).toBeVisible()
    await shot(page, testInfo, 'purchase-bill-autosave-offline-de-1280', deCommon.documentSave.checkConnection)
  })
})
