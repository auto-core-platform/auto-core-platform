import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCreditNote, createMockInvoiceCreditContext } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }

/** AUT-2947: a margin-scheme invoice can be corrected by a gross price reduction. */
const INVOICE_ID = 'inv-2947'
const ITEM_ID = 'item-2947'
const NOTE_ID = 'cn-2947'

const invoice = {
  id: INVOICE_ID,
  invoice_number: 'RE-2026-0007',
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '15816.67',
  total_tax: '583.33',
  total_gross: '16400.00',
  tax_mode: 'MARGIN_SCHEME',
  customer_id: 'cust-2947',
  vehicle_sale_id: 'sale-2947',
  workshop_order_id: null,
  sales_order_id: null,
  customer: { id: 'cust-2947', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
  items: [{ id: ITEM_ID, description: 'Ford Focus', quantity: '1', unit_price: '16400', tax_rate: '0', line_discount_type: null, line_discount_value: null, line_total: '16400', revenue_group_name: 'Vehicles' }],
}

const line = (rest: string) => ({
  originalItemId: ITEM_ID,
  originalQuantity: '1.000',
  originalNet: '16400.00',
  originalTax: '0.00',
  remainingQuantity: '1.000',
  remainingNet: rest,
  remainingTax: '0.00',
  remainingGross: rest,
})

async function openDialog(page: Page, lang: 'de' | 'en', width: number, rest = '16400.00') {
  await page.setViewportSize({ width, height: 900 })
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, lang])
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: invoice }))
  const sent: unknown[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) => {
    if (route.request().method() !== 'POST') {
      return route.fulfill({ json: createMockInvoiceCreditContext({ remainingLines: [line(rest)] }) })
    }
    sent.push(route.request().postDataJSON())
    return route.fulfill({ status: 201, json: createMockCreditNote({ id: NOTE_ID, originalInvoiceId: INVOICE_ID }) })
  })
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  const sales = lang === 'de' ? deSales : enSales
  await page.getByRole('button', { name: sales.invoices.detail.creditNote }).click()
  const finance = lang === 'de' ? deFinance : enFinance
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(finance.columns.reason).fill(lang === 'de' ? 'Kratzer' : 'Scratch')
  return { dialog, sent, text: finance.creditNotes.createDialog }
}

async function chooseReduction(page: Page, open: Awaited<ReturnType<typeof openDialog>>) {
  await open.dialog.getByRole('combobox').first().click()
  await page.getByRole('option', { name: open.text.modeAmount }).click()
  return open.dialog.getByRole('textbox', { name: /Ford Focus/ })
}

for (const lang of ['de', 'en'] as const) {
  for (const width of [1280, 375]) {
    test(`WHEN 300 is taken off a margin-scheme invoice (${lang} ${width}px) THEN the gross amount is sent`, async ({ page }, testInfo) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      const open = await openDialog(page, lang, width)
      const input = await chooseReduction(page, open)
      await input.fill('300')

      await expect(open.dialog.getByText(open.text.marginSchemeHint)).toBeVisible()
      await expect(open.dialog.getByRole('columnheader', { name: open.text.remainingGross })).toBeVisible()
      await expect(open.dialog.getByRole('columnheader', { name: open.text.discountAmountGross })).toBeVisible()
      await expect(open.dialog.getByTestId('credit-note-preview-gross')).toContainText('300')
      expect((await input.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`margin-reduction-dialog-${lang}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await open.dialog.getByRole('button', { name: (lang === 'de' ? deFinance : enFinance).actions.createDraft }).click()
      await expect.poll(() => open.sent).toEqual([
        expect.objectContaining({ mode: 'PARTIAL', lines: [{ originalItemId: ITEM_ID, netAmount: '300.00' }] }),
      ])
      expect(errors).toEqual([])
    })
  }
}

test('WHEN the reduction exceeds the rest THEN the field says so and nothing is sent', async ({ page }, testInfo) => {
  const open = await openDialog(page, 'de', 375, '16100.00')
  const input = await chooseReduction(page, open)
  await input.fill('16100,01')

  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(open.dialog.getByRole('alert')).toContainText('16.100,00')
  await open.dialog.getByRole('button', { name: deFinance.actions.createDraft }).click()
  await expect(open.dialog.getByText(deFinance.creditNotes.createDialog.toast.fixAmounts)).toBeVisible()
  expect(open.sent).toEqual([])
  await testInfo.attach('margin-reduction-over-rest-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN no purchase price is recorded THEN a translated error shows and the dialog stays', async ({ page }, testInfo) => {
  const open = await openDialog(page, 'de', 375)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 422, json: { code: 'CREDIT_MARGIN_PURCHASE_PRICE_MISSING', message: 'x' } })
      : route.fallback(),
  )
  const input = await chooseReduction(page, open)
  await input.fill('300')
  await open.dialog.getByRole('button', { name: deFinance.actions.createDraft }).click()

  await expect(page.getByText(deErrors.codes.CREDIT_MARGIN_PURCHASE_PRICE_MISSING).first()).toBeVisible()
  await expect(open.dialog).toBeVisible()
  await testInfo.attach('margin-reduction-price-missing-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
