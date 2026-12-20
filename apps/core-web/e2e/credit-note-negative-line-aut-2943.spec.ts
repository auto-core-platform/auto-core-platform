import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCreditNote, createMockInvoiceCreditContext } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { DE_SALES } from './helpers/de-sales'
import { deErrorCode } from './helpers/de-errors'
import enSales from '../../../locales/en/sales.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }

/** AUT-2943: an invoice with a negative line (core deposit return) can be credited fully and partially. */
const INVOICE_ID = 'inv-2943'
const POSITIVE_ID = 'item-2943-a'
const NEGATIVE_ID = 'item-2943-d'

const REMAINING_LINES = [
  { originalItemId: POSITIVE_ID, originalQuantity: '1.000', originalNet: '300.00', originalTax: '60.00', remainingQuantity: '1.000', remainingNet: '300.00', remainingTax: '60.00', remainingGross: '360.00' },
  { originalItemId: NEGATIVE_ID, originalQuantity: '1.000', originalNet: '-50.00', originalTax: '-10.00', remainingQuantity: '1.000', remainingNet: '-50.00', remainingTax: '-10.00', remainingGross: '-60.00' },
]

const invoice = {
  id: INVOICE_ID,
  invoice_number: 'RE-2026-0080',
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '250.00',
  total_tax: '50.00',
  total_gross: '300.00',
  tax_mode: 'STANDARD',
  customer_id: 'cust-2943',
  workshop_order_id: null,
  sales_order_id: null,
  customer: { id: 'cust-2943', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
  items: [
    { id: POSITIVE_ID, description: 'Lichtmaschine AT', quantity: '1', unit_price: '300', tax_rate: '20', line_discount_type: null, line_discount_value: null, line_total: '300', revenue_group_name: 'Parts' },
    { id: NEGATIVE_ID, description: 'Altteilpfand Rückgabe', quantity: '1', unit_price: '-50', tax_rate: '20', line_discount_type: null, line_discount_value: null, line_total: '-50', revenue_group_name: 'Parts' },
  ],
}

const LOCALES = { de: deFinance, en: enFinance } as const

function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  return problems
}

type PostedBody = { mode: string; lines?: Array<{ originalItemId: string; quantity: string }> }

async function openDialog(page: Page, lang: 'de' | 'en', width: number, onPost: (body: PostedBody) => void, postStatus = 201) {
  await page.setViewportSize({ width, height: 900 })
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, lang])
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/settlement`), (route) =>
    route.fulfill({ json: { invoiceId: INVOICE_ID, invoiceStatus: 'ISSUED', rksvMode: 'REQUIRED_EXTERNAL_KASSE', outstanding: '300.00', payment: null } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: invoice }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fulfill({ json: createMockInvoiceCreditContext({ remainingLines: REMAINING_LINES }) })
      return
    }
    onPost(route.request().postDataJSON() as PostedBody)
    if (postStatus === 201) {
      await route.fulfill({ status: 201, json: createMockCreditNote({ id: 'cn-2943', originalInvoiceId: INVOICE_ID, status: 'DRAFT', remainingLines: REMAINING_LINES }) })
      return
    }
    await route.fulfill({ status: postStatus, contentType: 'application/json', body: JSON.stringify({ code: 'CREDIT_LIMIT_EXCEEDED', message: 'limit' }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/credit-notes/cn-2943'), (route) =>
    route.fulfill({ json: createMockCreditNote({ id: 'cn-2943', originalInvoiceId: INVOICE_ID, status: 'DRAFT', remainingLines: REMAINING_LINES }) }),
  )
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await page.getByRole('button', { name: (lang === 'de' ? DE_SALES : enSales).invoices.detail.creditNote }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

for (const lang of ['de', 'en'] as const) {
  for (const width of [1280, 375]) {
    test(`WHEN the invoice has a negative line (${lang}, ${width}px) THEN a full credit previews 300,00 gross and is created as FULL`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      let posted: PostedBody | undefined
      const dialog = await openDialog(page, lang, width, (body) => (posted = body))
      await dialog.getByLabel(LOCALES[lang].columns.reason).fill('Lichtmaschine zurück')
      await expect(dialog.getByTestId('credit-note-preview-gross')).toContainText('300,00')
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`credit-note-negative-line-full-preview-${lang}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: LOCALES[lang].actions.createDraft }).click()
      await expect.poll(() => posted?.mode).toBe('FULL')
      expect(problems).toEqual([])
    })
  }
}

for (const width of [1280, 375]) {
  test(`WHEN partial credit is chosen on the invoice with a negative line (${width}px) THEN both lines are listed and credited together`, async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    let posted: PostedBody | undefined
    const dialog = await openDialog(page, 'de', width, (body) => (posted = body))
    await dialog.getByLabel(deFinance.columns.reason).fill('Lichtmaschine zurück')
    await dialog.getByRole('combobox').click()
    await page.getByRole('option', { name: deFinance.creditNotes.createDialog.modePartial }).click()

    await expect(dialog.getByTestId('credit-negative-line')).toHaveText(deFinance.creditNotes.createDialog.negativeLine)
    await dialog.getByRole('textbox', { name: /Lichtmaschine AT/ }).fill('1')
    await dialog.getByRole('textbox', { name: /Altteilpfand/ }).fill('1')
    await expect(dialog.getByTestId('credit-note-preview-gross')).toContainText('300,00')
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach(`credit-note-negative-line-partial-both-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: deFinance.actions.createDraft }).click()
    await expect.poll(() => posted?.lines?.length).toBe(2)
    expect(problems).toEqual([])
  })
}

test('WHEN only the negative line has a quantity THEN an alert with the next step shows and nothing is sent', async ({ page }, testInfo) => {
  let posted: PostedBody | undefined
  const dialog = await openDialog(page, 'de', 1280, (body) => (posted = body))
  await dialog.getByLabel(deFinance.columns.reason).fill('Nur Pfand')
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: deFinance.creditNotes.createDialog.modePartial }).click()
  await dialog.getByRole('textbox', { name: /Altteilpfand/ }).fill('1')
  await dialog.getByRole('button', { name: deFinance.actions.createDraft }).click()

  const alert = dialog.getByRole('alert').filter({ hasText: deFinance.creditNotes.createDialog.toast.negativeOnly })
  await expect(alert).toBeVisible()
  expect(posted).toBeUndefined()
  await testInfo.attach('credit-note-negative-line-only-blocked-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the server refuses a positive-only credit with CREDIT_LIMIT_EXCEEDED THEN the translated hint names the negative line', async ({ page }, testInfo) => {
  const dialog = await openDialog(page, 'de', 1280, () => undefined, 409)
  await dialog.getByLabel(deFinance.columns.reason).fill('Nur positive Zeile')
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: deFinance.creditNotes.createDialog.modePartial }).click()
  await dialog.getByRole('textbox', { name: /Lichtmaschine AT/ }).fill('1')
  await dialog.getByRole('button', { name: deFinance.actions.createDraft }).click()

  const toast = page.locator('[data-sonner-toast]').filter({ hasText: deErrorCode('CREDIT_LIMIT_EXCEEDED') })
  await expect(toast).toBeVisible()
  await expect(toast).toBeInViewport({ ratio: 1 })
  await expect(toast).toContainText('Minusposition')
  await testInfo.attach('credit-note-negative-line-limit-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN price reduction is chosen THEN the negative line is not offered', async ({ page }, testInfo) => {
  const dialog = await openDialog(page, 'de', 1280, () => undefined)
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: deFinance.creditNotes.createDialog.modeAmount }).click()
  await expect(dialog.getByText('Lichtmaschine AT')).toBeVisible()
  await expect(dialog.getByText('Altteilpfand Rückgabe')).toHaveCount(0)
  await testInfo.attach('credit-note-negative-line-amount-mode-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
