import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import { DE_FINANCE } from './helpers/de-finance'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import { pageOverflow } from './utils/phone-layout'

/** AUT-1536: VAT rate is a pick list (20/13/10/0) plus a tax code per line (synthetic data). */
const BILL_ID = 'bill-tax-select-1536'
const VENDOR_ID = 'vendor-tax-select-1536'

type SentItem = Record<string, unknown>

async function openDraft(page: Page, vendorOverrides: Parameters<typeof createMockVendor>[0] = {}) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH', ...vendorOverrides })
  const state = { items: [] as SentItem[] }
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const current = () =>
    createMockPurchaseBill({
      id: BILL_ID,
      vendor_invoice_number: 'RE-1536',
      vendor,
      status: 'DRAFT',
      lines: state.items.map((item, index) => ({
        id: `line-${index}`,
        purchase_invoice_id: BILL_ID,
        purchase_order_item_id: null,
        description: String(item.description),
        quantity: String(item.quantity),
        unit_price: String(item.unitPrice),
        tax_rate: String(item.taxRate),
        tax_code: String(item.taxCode),
        line_total: String(Number(item.quantity) * Number(item.unitPrice)),
      })),
    })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => {
    if (route.request().method() === 'PATCH') {
      state.items = (route.request().postDataJSON() as { items: SentItem[] }).items
    }
    return route.fulfill(json(current()))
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
  return state
}

test.describe('Tax rate and tax code selection (AUT-1536)', () => {
  for (const width of [375, 1280]) {
    test(`${width}px DE: rate only from the list, tax code saved`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const errors = trackFlowErrors(page)
      const state = await openDraft(page)
      const search = page.getByPlaceholder(deFinance.purchaseBills.form.searchPartsPlaceholder)
      await search.fill('Fracht')
      await expect(page.getByText('„Fracht“ als freie Position hinzufügen (Enter)')).toBeVisible()
      await search.press('Enter')

      const row = page.getByRole('row').filter({ has: page.locator('input[value="Fracht"]') })
      const rate = row.getByRole('combobox', { name: deFinance.columns.taxPercent })
      const code = row.getByRole('combobox', { name: deFinance.columns.taxCode })
      await expect(rate).toBeVisible()
      await expect(rate.locator('option')).toHaveText(['20 %', '13 %', '10 %', '0 %'])
      const numberFields = row.getByRole('textbox', { name: deFinance.columns.qty }).or(row.getByRole('textbox', { name: deFinance.columns.unitCost }))
      await expect(numberFields).toHaveCount(2)

      await expect(page.getByText(deFinance.purchaseBills.form.toast.itemAdded)).toBeHidden({ timeout: 15_000 })
      for (const input of await numberFields.all()) {
        await input.scrollIntoViewIfNeeded()
        expect((await input.boundingBox())?.width).toBeGreaterThanOrEqual(60)
      }
      await rate.selectOption('13')
      await expect.poll(() => state.items[0]?.taxRate).toBe(13)
      expect(state.items[0]).toMatchObject({ taxCode: 'DOMESTIC' })
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await row.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await rate.scrollIntoViewIfNeeded()
      await expect(rate).toHaveValue('13')
      expect((await rate.boundingBox())?.width).toBeGreaterThanOrEqual(80)
      await testInfo.attach(`tax-rate-select-13-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await code.selectOption('REVERSE_CHARGE')
      await expect.poll(() => state.items[0]?.taxCode).toBe('REVERSE_CHARGE')
      expect(state.items[0]).toMatchObject({ taxRate: 0 })
      await expect(rate).toHaveValue('0')
      await expect(code.locator('option:checked')).toHaveText(deFinance.purchaseBills.taxCode.REVERSE_CHARGE)
      await code.scrollIntoViewIfNeeded()
      expect((await code.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      expect((await code.boundingBox())?.width).toBeGreaterThanOrEqual(150)
      await testInfo.attach(`tax-code-reverse-charge-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })
  }

  test('EN: labels are translated', async ({ page }, testInfo) => {
    await page.addInitScript(
      ([key, value]) => window.localStorage.setItem(key, value),
      [UI_LANGUAGE_STORAGE_KEY, 'en'] as const,
    )
    const errors = trackFlowErrors(page)
    await openDraft(page)
    await page.getByRole('button', { name: enFinance.purchaseBills.form.quickCost.freight }).click()
    const code = page.getByRole('combobox', { name: enFinance.columns.taxCode })
    await expect(code.locator('option')).toHaveText(Object.values(enFinance.purchaseBills.taxCode))
    await code.scrollIntoViewIfNeeded()
    await expect(page.getByText(enFinance.purchaseBills.form.toast.itemAdded)).toBeHidden({ timeout: 15_000 })
    const quantity = page.locator('tbody').getByRole('textbox', { name: enFinance.columns.qty }).first()
    await expect.poll(async () => Math.round((await quantity.boundingBox())?.width ?? 0)).toBeGreaterThanOrEqual(60)
    await testInfo.attach('tax-code-options-en-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors.consoleErrors).toEqual([])
  })

  for (const width of [375, 1280]) {
    test(`${width}px DE: new line is pre-filled from the supplier country`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const errors = trackFlowErrors(page)
      const state = await openDraft(page, { address_country: 'DE', vat_id: 'DE123456789' })
      const search = page.getByPlaceholder(deFinance.purchaseBills.form.searchPartsPlaceholder)
      await search.fill('Fracht')
      await expect(page.getByText('„Fracht“ als freie Position hinzufügen (Enter)')).toBeVisible()
      await search.press('Enter')

      const row = page.getByRole('row').filter({ has: page.locator('input[value="Fracht"]') })
      const rate = row.getByRole('combobox', { name: deFinance.columns.taxPercent })
      const code = row.getByRole('combobox', { name: deFinance.columns.taxCode })
      await expect(code.locator('option:checked')).toHaveText(deFinance.purchaseBills.taxCode.INTRA_COMMUNITY)
      await expect.poll(() => state.items[0]?.taxCode).toBe('INTRA_COMMUNITY')
      expect(state.items[0]).toMatchObject({ taxRate: 0 })
      await expect(page.getByText(deFinance.purchaseBills.form.toast.itemAdded)).toBeHidden({ timeout: 15_000 })
      await row.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await code.scrollIntoViewIfNeeded()
      await expect(rate).toHaveValue('0')
      await expect(code.locator('option:checked')).toHaveText(deFinance.purchaseBills.taxCode.INTRA_COMMUNITY)
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`tax-prefill-supplier-de-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })
  }
})
