import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { DE_FINANCE } from './helpers/de-finance'
import { trackFlowErrors } from './helpers/flow-errors'
import { expectNoPageScroll } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }

/** AUT-3252: amounts are read as typed on the paper bill; unreadable text is never saved (synthetic data). */
const BILL_ID = 'bill-amount-input-3252'
const VENDOR_ID = 'vendor-amount-input-3252'

type Patch = { documentTotal: number | null; items: { unitPrice: number }[] }

async function openDraft(page: Page) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Vermieter Beispiel GmbH' })
  const bill = createMockPurchaseBill({
    id: BILL_ID,
    vendor_invoice_number: 'RE-3252',
    vendor,
    total_amount: '12.00',
    lines: [{ id: 'line-3252', description: 'Miete', quantity: '1', unit_price: '10', tax_rate: 20, purchase_order_item_id: null }],
  })
  const patches: Patch[] = []
  const posts: unknown[] = []
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/post`), (route) => {
    posts.push(route.request().postDataJSON())
    return route.fulfill(json(bill))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => {
    if (route.request().method() === 'PATCH') patches.push(route.request().postDataJSON() as Patch)
    return route.fulfill(json(bill))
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
  return { patches, posts }
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
}

/** Puts the evidence mid-screen, clear of the mobile navigation bar. */
const center = (locator: Locator) => locator.evaluate((el) => el.scrollIntoView({ block: 'center' }))

const documentTotal = (page: Page) => page.getByLabel(DE_FINANCE.purchaseBills.form.documentTotal)
const unitCost = (page: Page) => page.getByRole('textbox', { name: DE_FINANCE.columns.unitCost })

for (const width of [375, 1280]) {
  test.describe(`Bill amount input (AUT-3252) ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('document total "1.234,56" and "3.000" are saved as 1234.56 and 3000', async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      const { patches } = await openDraft(page)

      await documentTotal(page).fill('1.234,56')
      await expect.poll(() => patches.at(-1)?.documentTotal).toBe(1234.56)
      await documentTotal(page).fill('3.000')
      await expect.poll(() => patches.at(-1)?.documentTotal).toBe(3000)
      await expect(page.getByText(deCommon.documentSave.saved)).toBeVisible()
      await expectNoPageScroll(page)
      await center(documentTotal(page))
      await attach(page, testInfo, `bill-amount-total-saved-de-${width}`)
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })

    test('unit cost "2.500" is saved as 2500', async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      const { patches } = await openDraft(page)

      await unitCost(page).fill('2.500')
      await expect.poll(() => patches.at(-1)?.items[0]?.unitPrice).toBe(2500)
      await expect(unitCost(page)).toHaveValue('2.500')
      await expect(page.getByText(/2\.500,00/).first()).toBeVisible()
      await center(unitCost(page))
      await attach(page, testInfo, `bill-amount-unit-cost-saved-de-${width}`)
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })

    for (const [name, field] of [['total', documentTotal], ['unit-cost', unitCost]] as const) {
      test(`unreadable ${name} shows a field error, is not saved and blocks posting`, async ({ page }, testInfo) => {
        const errors = trackFlowErrors(page)
        const { patches, posts } = await openDraft(page)

        await field(page).fill('12,3x')
        await expect(field(page)).toHaveAttribute('aria-invalid', 'true')
        await expect(page.getByText(DE_FINANCE.purchaseBills.payment.errors.amountFormat)).toBeVisible()
        await expect(page.getByText(deCommon.documentSave.invalid)).toBeVisible()
        await page.waitForTimeout(1500) // autosave debounce: nothing may be sent
        expect(patches).toHaveLength(0)
        await expect(page.getByText(deCommon.documentSave.saved)).toHaveCount(0)
        await expectNoPageScroll(page)
        await center(field(page))
        await expect(page.getByText(DE_FINANCE.purchaseBills.payment.errors.amountFormat)).toBeInViewport({ ratio: 1 })
        await attach(page, testInfo, `bill-amount-${name}-invalid-de-${width}`)

        await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click()
        await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.postBill }).click()
        await expect(page.getByText(DE_FINANCE.purchaseBills.form.amountUnreadableBlocked)).toBeVisible()
        expect(posts).toHaveLength(0)
        expect(patches).toHaveLength(0)
        expect(errors.failedResponses).toEqual([])
        expect(errors.consoleErrors).toEqual([])
      })
    }
  })
}

test('375px: 500 x "0,034" is 17,00 net and a 5th decimal marks the field (AUT-3264)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = trackFlowErrors(page)
  const { patches } = await openDraft(page)

  await page.getByRole('textbox', { name: DE_FINANCE.columns.quantity, disabled: false }).fill('500')
  await unitCost(page).fill('0,034')
  await expect.poll(() => patches.at(-1)?.items[0]?.unitPrice).toBe(0.034)
  await expect(unitCost(page)).toHaveValue('0,034')
  await expect(page.getByText(/17,00/).first()).toBeVisible()
  await expectNoPageScroll(page)
  await center(unitCost(page))
  await attach(page, testInfo, 'bill-unit-price-4-decimals-de-375')

  await unitCost(page).fill('0,03456')
  await expect(unitCost(page)).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText(deCommon.inputErrors.unitPriceDecimals)).toBeVisible()
  expect(errors.failedResponses).toEqual([])
  expect(errors.consoleErrors).toEqual([])
})

test('EN: an empty document total is no error and an unreadable one is', async ({ page }, testInfo) => {
  await page.addInitScript(([k, v]) => window.localStorage.setItem(k, v), [UI_LANGUAGE_STORAGE_KEY, 'en'] as const)
  await openDraft(page)
  const total = page.getByLabel(enFinance.purchaseBills.form.documentTotal)
  const error = page.getByText(enFinance.purchaseBills.payment.errors.amountFormat)
  await expect(total).toHaveValue('')
  await expect(error).toHaveCount(0)
  await total.fill('1,234.56')
  await expect(error).toBeVisible()
  await attach(page, testInfo, 'bill-amount-total-invalid-en-1280')
})
