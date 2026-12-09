import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import { DE_FINANCE } from './helpers/de-finance'
import { pageOverflow } from './utils/phone-layout'

/** AUT-1543: a quantity typo (100000000) is explained at the line (synthetic data). */
const BILL_ID = 'bill-limits-1543'
const VENDOR_ID = 'vendor-limits-1543'

async function openDraft(page: Page, quantity: string) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  const bill = createMockPurchaseBill({
    id: BILL_ID,
    vendor_invoice_number: 'RE-1543',
    vendor,
    status: 'DRAFT',
    lines: [
      {
        id: 'line-1',
        purchase_invoice_id: BILL_ID,
        purchase_order_item_id: null,
        description: 'Bremsbelag',
        quantity,
        unit_price: '10',
        tax_rate: '20',
        line_total: '12',
      },
    ],
  })
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) =>
    route.fulfill(json(bill)),
  )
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
}

test.describe('Purchase bill line limits (AUT-1543)', () => {
  for (const [lang, width, text] of [
    ['de', 375, /Menge zu groß \(max\. 99\.999\)/],
    ['en', 1280, /Quantity too large \(max\. 99[.,]999\)/],
  ] as const) {
    test(`${lang} ${width}px: huge quantity shows the reason at the line`, async ({ page }, testInfo) => {
      await page.addInitScript(([k, v]) => window.localStorage.setItem(k, v), [UI_LANGUAGE_STORAGE_KEY, lang] as const)
      await page.setViewportSize({ width, height: 812 })
      const errors = trackFlowErrors(page)
      await openDraft(page, '100000000')
      const hint = page.getByRole('alert').filter({ hasText: text })
      await expect(hint).toBeVisible()
      await hint.scrollIntoViewIfNeeded()
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`bill-qty-limit-${lang}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors.failedResponses).toEqual([])
    })
  }

  test('normal quantity shows no hint', async ({ page }, testInfo) => {
    await openDraft(page, '5')
    await expect(page.locator('input[value="Bremsbelag"]')).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await testInfo.attach('bill-qty-ok-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
