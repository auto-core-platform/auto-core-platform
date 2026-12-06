import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { DE_FINANCE } from './helpers/de-finance'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import { pageOverflow } from './utils/phone-layout'

/** AUT-1527: free text lines (freight, deposit, third-party services) on a purchase bill (synthetic data). */
const BILL_ID = 'bill-free-line-1527'
const VENDOR_ID = 'vendor-free-line-1527'

async function openDraft(page: Page) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  const bill = createMockPurchaseBill({ id: BILL_ID, vendor_invoice_number: 'RE-1527', vendor, lines: [] })
  const patches: Array<{ items: Array<Record<string, unknown>> }> = []
  const failed: string[] = []
  page.on('response', (res) => {
    if (res.url().includes('/api/purchase-invoices') && res.status() >= 400) failed.push(String(res.status()))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => {
    if (route.request().method() === 'PATCH') patches.push(route.request().postDataJSON())
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bill) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(vendor) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([vendor])) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
  )
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/${BILL_ID}`)
  return { patches, failed }
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Free text line on purchase bill (AUT-1527)', () => {
  for (const width of [375, 1280]) {
    test(`${width}px DE: Enter adds a free line and it is saved`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const { patches, failed } = await openDraft(page)
      const search = page.getByPlaceholder(deFinance.purchaseBills.form.searchPartsPlaceholder)
      await search.fill('Fracht')
      await expect(page.getByText(deFinance.purchaseBills.form.noMatchingItems)).toBeVisible()
      await shot(page, testInfo, `free-line-offer-de-${width}`)
      await search.press('Enter')

      await expect(page.locator('input[value="Fracht"]')).toBeVisible()
      const price = page.getByRole('row').filter({ has: page.locator('input[value="Fracht"]') }).getByRole('spinbutton').nth(1)
      await price.fill('9.9')
      await expect.poll(() => patches.at(-1)?.items?.[0]?.unitPrice).toBe(9.9)
      expect(patches.at(-1)?.items?.[0]).toMatchObject({ description: 'Fracht', quantity: 1, taxRate: 20 })
      expect(patches.at(-1)?.items?.[0]?.purchaseOrderItemId).toBeUndefined()
      expect(failed).toEqual([])
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await shot(page, testInfo, `free-line-added-de-${width}`)
    })
  }

  test('EN quick button adds a free line; empty Enter adds nothing', async ({ page }, testInfo) => {
    await page.addInitScript(
      ([key, value]) => window.localStorage.setItem(key, value),
      [UI_LANGUAGE_STORAGE_KEY, 'en'] as const,
    )
    await openDraft(page)
    const search = page.getByPlaceholder(enFinance.purchaseBills.form.searchPartsPlaceholder)
    await search.press('Enter')
    await expect(page.locator('tbody tr')).toHaveCount(0)
    await shot(page, testInfo, 'free-line-empty-enter-en-1280')
    await page.getByRole('button', { name: enFinance.purchaseBills.form.quickCost.freight }).click()
    await expect(page.locator(`input[value="${enFinance.purchaseBills.form.quickCost.freight}"]`)).toBeVisible()
    await shot(page, testInfo, 'free-line-quick-button-en-1280')
  })
})
