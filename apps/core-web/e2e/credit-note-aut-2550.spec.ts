import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { createMockCreditNote, createMockInvoiceCreditContext } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { pageOverflow } from './utils/phone-layout'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

/** AUT-2550: credit note draft and credit note are named, reachable, explained; "Rest" is right right after issuing. */
const INVOICE_ID = 'inv-2550'
const NOTE_ID = 'cn-2550'
const ITEM_ID = 'item-2550'
const REMAINING_LINES = [
  { originalItemId: ITEM_ID, remainingQuantity: '2.000', remainingNet: '100.00', remainingTax: '20.00', remainingGross: '120.00' },
]

const invoice = {
  id: INVOICE_ID,
  invoice_number: 'RE-2026-0042',
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  customer_id: 'cust-2550',
  customer_credit_amount: '25.00',
  workshop_order_id: null,
  sales_order_id: null,
  customer: { id: 'cust-2550', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
  items: [
    { id: ITEM_ID, description: 'Oil Filter', quantity: '2', unit_price: '50', tax_rate: '20', line_discount_type: null, line_discount_value: null, line_total: '100', revenue_group_name: 'Parts' },
  ],
}

const LOCALES = {
  de: { fin: deFinance, status: 'Gutschrift-Entwurf', back: 'Zurück zu RE-2026-0042', draftTitle: 'Gutschrift-Entwurf zu RE-2026-0042 · Jane Doe' },
  en: { fin: enFinance, status: 'Credit note draft', back: 'Back to RE-2026-0042', draftTitle: 'Credit note draft for RE-2026-0042 · Jane Doe' },
} as const

async function setup(page: Page, lang: 'de' | 'en', width: number) {
  await page.setViewportSize({ width, height: 900 })
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, lang])
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: invoice }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
    route.fulfill({ json: createMockInvoiceCreditContext({ remainingLines: REMAINING_LINES }) }),
  )
}

async function openNote(page: Page, status: 'DRAFT' | 'FINALIZED') {
  const note = createMockCreditNote({
    id: NOTE_ID,
    originalInvoiceId: INVOICE_ID,
    status,
    creditNumber: status === 'FINALIZED' ? 'CN-2026-0004' : null,
    originalInvoiceNumber: 'RE-2026-0042',
    customerName: 'Jane Doe',
    pdfGeneratedAt: status === 'FINALIZED' ? '2026-09-22T10:00:00.000Z' : null,
    items: [{ id: 'ci-1', originalInvoiceItemId: ITEM_ID, quantity: '1.000', snapshot: null }],
    remainingLines: REMAINING_LINES,
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${NOTE_ID}`), (route) => route.fulfill({ json: note }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${NOTE_ID}/pdf`), (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ json: { mode: 'generated', creditNoteId: NOTE_ID } })
      : route.fulfill({ status: 200, contentType: 'application/pdf', body: Buffer.from('%PDF-1.4 cn') }),
  )
  await page.goto(`/finance/credit-notes/${NOTE_ID}`)
}

for (const lang of ['de', 'en'] as const) {
  for (const width of [1280, 375]) {
    test(`WHEN a credit note draft is opened (${lang}, ${width}px) THEN the title says credit note, a link leads back to the invoice and the actions name their effect`, async ({ page }, testInfo) => {
      const l = LOCALES[lang]
      await setup(page, lang, width)
      await openNote(page, 'DRAFT')

      await expect(page.getByRole('heading', { level: 1 })).toContainText(l.draftTitle)
      const back = page.getByTestId('credit-note-back-to-invoice')
      await expect(back).toHaveText(l.back)
      await expect(back).toHaveAttribute('href', `/sales/invoices/${INVOICE_ID}`)
      expect((await back.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expect(page.getByRole('button', { name: l.fin.creditNotes.detail.actions.void })).toBeVisible()
      await expect(page.getByRole('button', { name: l.fin.creditNotes.detail.actions.finalize })).toBeVisible()
      // "Rest" is explained once, in the column header.
      await expect(page.getByRole('button', { name: l.fin.creditNotes.detail.remainingHintLabel })).toHaveCount(1)
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`credit-note-draft-title-back-actions-${lang}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: l.fin.creditNotes.detail.remainingHintLabel }).click()
      await expect(page.getByText(l.fin.creditNotes.detail.remainingHint).first()).toBeVisible()
      await testInfo.attach(`credit-note-rest-explained-${lang}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      // "Guthaben Kunde" is explained by its own hint on the same page.
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('customer-credit-notice')).toContainText(l.fin.customerCredit.label)
      await page.getByRole('button', { name: l.fin.customerCredit.noteLabel }).click()
      await expect(page.getByText(l.fin.customerCredit.note).first()).toBeVisible()
      await testInfo.attach(`credit-note-guthaben-explained-${lang}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
}

test('WHEN the finalized credit note is downloaded THEN the action is named PDF download and a toast confirms it (not silent)', async ({ page }, testInfo) => {
  await setup(page, 'de', 1280)
  await openNote(page, 'FINALIZED')
  await expect(page.getByRole('button', { name: 'Drucken' })).toHaveCount(0)
  await page.getByRole('button', { name: deFinance.creditNotes.detail.actions.downloadPdf }).click()
  await expect(page.getByText(deFinance.creditNotes.detail.toast.pdfSuccess)).toBeVisible()
  await testInfo.attach('credit-note-pdf-download-toast-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

for (const lang of ['de', 'en'] as const) {
  test(`WHEN the PDF of a finalized credit note failed (${lang}) THEN a translated hint shows and no raw error code is visible`, async ({ page }, testInfo) => {
    await setup(page, lang, 375)
    await openNote(page, 'FINALIZED')
    const failed = createMockCreditNote({
      id: NOTE_ID,
      originalInvoiceId: INVOICE_ID,
      status: 'FINALIZED',
      creditNumber: 'CN-2026-0004',
      originalInvoiceNumber: 'RE-2026-0042',
      customerName: 'Jane Doe',
      remainingLines: REMAINING_LINES,
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${NOTE_ID}`), (route) =>
      route.fulfill({ json: { ...failed, pdfGeneratedAt: null, pdfGenerationError: 'PDF_GENERATION_FAILED' } }),
    )
    await page.reload()
    const hint = LOCALES[lang].fin.creditNotes.detail.pdfFailedHint
    await expect(page.getByRole('alert').filter({ hasText: hint })).toBeVisible()
    await expect(page.locator('body')).not.toContainText('PDF_GENERATION_FAILED')
    await testInfo.attach(`aut-2533-credit-note-pdf-failed-${lang}-375`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

for (const width of [1280, 375]) {
  test(`WHEN a draft is voided (${width}px) THEN it is listed only under Ungültig, titled Gutschrift-Entwurf (ungültig), and the draft count is 0`, async ({ page }, testInfo) => {
    await setup(page, 'de', width)
    const voided = createMockCreditNote({
      id: 'cn-void', status: 'VOID', creditNumber: null, originalInvoiceId: INVOICE_ID,
      originalInvoiceNumber: 'RE-2026-0075', customerName: 'Jane Doe', reason: 'Verworfen',
    })
    const rows = [voided]
    await mockCursorList(page, {
      path: '/api/credit-notes',
      rows,
      filterRows: (all, params) => {
        const status = params.get('status')
        return status ? all.filter((row) => row.status === status) : all
      },
    })
    const row = page.locator('[data-table-row="true"]').filter({ hasText: 'Verworfen' })
    const draftChip = page.getByTestId('status-quick-filter-DRAFT')

    await page.goto('/finance/credit-notes?filter_status=VOID')
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('Gutschrift-Entwurf zu RE-2026-0075 · Jane Doe (ungültig)')
    await expect(row.getByText('—', { exact: true }).first()).toBeVisible()
    await expect(draftChip).toContainText('(0)')
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach(`credit-notes-list-void-tab-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await draftChip.click()
    await expect(draftChip).toHaveAttribute('aria-pressed', 'true')
    await expect(row).toHaveCount(0)
    await expect(draftChip).toContainText('(0)')
    await testInfo.attach(`credit-notes-list-draft-tab-empty-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN an invoice draft is issued THEN the credit note offers the creditable quantity without a reload', async ({ page }, testInfo) => {
  await setup(page, 'de', 1280)
  let issued = false
  const draft = { ...invoice, status: 'DRAFT', sales_order_id: 'so-2550', invoice_number: null, customer: { ...invoice.customer, block_level: 'NONE' } }
  const issuedInvoice = { ...invoice, status: 'FINALIZED' }
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-2550'), (route) => route.fulfill({ json: { id: 'so-2550', status: 'CONFIRMED', items: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: { data: [], total: 0 } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/settlement`), (route) =>
    route.fulfill({ json: { invoiceId: INVOICE_ID, invoiceStatus: issued ? 'ISSUED' : 'DRAFT', rksvMode: 'REQUIRED_EXTERNAL_KASSE', outstanding: '120.00', payment: null } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
    route.fulfill({ json: issued ? issuedInvoice : draft }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
    route.fulfill({ json: createMockInvoiceCreditContext({ remainingLines: issued ? REMAINING_LINES : [] }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}/finalize`), (route) => {
    issued = true
    return route.fulfill({ json: issuedInvoice })
  })

  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await page.getByRole('button', { name: deSales.invoices.draft.finalize }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: deSales.invoiceEditor.finalizeDialog.confirm }).click()

  await expect(page).toHaveURL(new RegExp(`/sales/invoices/${INVOICE_ID}$`))
  await expect(page.getByRole('row', { name: /Oil Filter/ })).toBeVisible()
  // The invoice names the rest only once something was credited; the credit note itself needs it at once.
  await new RecordPagePOM(page).run('invoice.createCreditNote')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').first().click()
  await page.getByRole('option', { name: deFinance.creditNotes.createDialog.modePartial }).click()
  const row = dialog.getByRole('row', { name: /Oil Filter/ })
  await expect(row.getByRole('cell').nth(1)).toHaveText('2')
  await testInfo.attach('invoice-issued-rest-shown-without-reload-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
