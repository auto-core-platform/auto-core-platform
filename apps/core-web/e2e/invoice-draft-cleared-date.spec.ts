import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import { draftTitlePattern } from './utils/invoice-draft'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }

/** AUT-1584: clearing the invoice or due date on a draft shows a field error instead of the crash page. */
const INVOICE_ID = 'inv-draft-1584'

const draft = {
  id: INVOICE_ID,
  status: 'DRAFT',
  invoice_number: null,
  draft_number: 'RE-D-1584',
  sales_order_id: 'so-1584',
  customer_id: 'cust-1584',
  customer: {
    id: 'cust-1584',
    type: 'PRIVATE',
    first_name: 'Jane',
    last_name: 'Doe',
    email: 'jane@example.com',
    block_level: 'NONE',
  },
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  items: [
    { id: 'line-1', description: 'Bremsbeläge', quantity: '1', unit_price: '100', tax_rate: '20', line_total: '100' },
  ],
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openDraft(page: Page, locale: 'de' | 'en') {
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  const failedRequests: string[] = []
  const httpErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && consoleErrors.push(message.text()))
  page.on('requestfailed', (request) => failedRequests.push(`${request.method()} ${request.url()}`))
  page.on('response', (response) => response.status() >= 400 && httpErrors.push(`${response.status()} ${response.url()}`))
  await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, locale])
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await mockJson(page, '/api/inventory', { data: [], total: 0 })
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, draft)
  await mockJson(page, '/api/sales-orders/so-1584', { id: 'so-1584', status: 'CONFIRMED', items: [] })
  await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
  const copy = locale === 'de' ? deSales : enSales
  await expect(page.getByRole('heading', { name: draftTitlePattern(copy) })).toBeVisible()
  return { copy, pageErrors, consoleErrors, failedRequests, httpErrors }
}

test.describe('Invoice draft date fields (AUT-1584)', () => {
  for (const [locale, width] of [['de', 375]] as const) {
    for (const [label, field] of [['due date', 'dueDate'], ['invoice date', 'invoiceDate']] as const) {
      test(`WHEN the ${label} is cleared at ${width}px (${locale}) THEN a field error shows and finalize is disabled`, { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 812 })
        const { copy, pageErrors, consoleErrors, failedRequests, httpErrors } = await openDraft(page, locale)

        await page.getByLabel(copy.invoices.draft[field], { exact: true }).fill('')

        await expect(page.getByRole('heading', { name: draftTitlePattern(copy) })).toBeVisible()
        await expect(page.getByRole('alert').filter({ hasText: copy.invoices.draft.dateRequired })).toBeVisible()
        await expect(page.getByRole('button', { name: copy.invoices.draft.finalize })).toBeDisabled()
        await expect(page.getByText(deCommon.documentSave.invalid)).toBeVisible()
        await expect(page.getByTestId('disabled-reason')).toHaveText(field === 'dueDate' ? deSales.invoices.draft.blockReason.dueDate : deSales.invoices.draft.blockReason.date)
        expect(pageErrors).toEqual([])
        expect(httpErrors).toEqual([])
        expect(consoleErrors).toEqual([])
        expect(failedRequests).toEqual([])
        expect(httpErrors).toEqual([])
        if (width < 600) {
          // The header's finalize button overflows on a phone independently of this ticket, so only the date fields are measured.
          for (const name of [copy.invoices.draft.invoiceDate, copy.invoices.draft.dueDate]) {
            const box = (await page.getByLabel(name, { exact: true }).boundingBox())!
            expect(box.x + box.width, name).toBeLessThanOrEqual(width)
            expect(box.height, name).toBeGreaterThanOrEqual(44)
          }
        }
        await testInfo.attach(`invoice-draft-${field}-cleared-${locale}-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }
  }
})

test.describe('Invoice draft date entry (AUT-3256)', () => {
  test('WHEN short and impossible dates are typed at 375px THEN they are completed or stay and block issuing', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const patches: Array<Record<string, unknown>> = []
    // Registered before openDraft: its GET mocks hand every other method on to this one.
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => {
      if (route.request().method() === 'PATCH') patches.push(route.request().postDataJSON())
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draft) })
    })
    const { copy, pageErrors, consoleErrors, failedRequests, httpErrors } = await openDraft(page, 'de')
    const finalize = page.getByRole('button', { name: copy.invoices.draft.finalize })

    for (const field of ['invoiceDate', 'dueDate', 'supplyDate', 'supplyDateTo'] as const) {
      const input = page.getByLabel(copy.invoices.draft[field], { exact: true })
      const before = await input.inputValue()

      await input.fill('31.11.2026')
      await input.press('Tab')

      await expect(input).toHaveValue('31.11.2026')
      await expect(input).toHaveAccessibleDescription(deCommon.dateField.nonexistent)
      await expect(finalize).toBeDisabled()
      await expect(page.getByTestId('disabled-reason')).toHaveText(deSales.invoices.draft.blockReason.invalidDate)
      await expect(page.getByText(deCommon.documentSave.invalid)).toBeVisible()
      // Past the autosave debounce: nothing may be sent while the field is invalid.
      const sent = patches.length
      await page.waitForTimeout(1200)
      expect(patches).toHaveLength(sent)
      if (field === 'invoiceDate') {
        await testInfo.attach('aut3256-invoice-draft-impossible-date-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      }
      await input.fill(before)
      await expect(finalize).toBeEnabled()
    }

    for (const field of ['invoiceDate', 'supplyDate', 'supplyDateTo', 'dueDate'] as const) {
      const input = page.getByLabel(copy.invoices.draft[field], { exact: true })
      await input.fill('1.12.26')
      await input.press('Tab')
      await expect(input).toHaveValue('01.12.2026')
    }
    await expect(finalize).toBeEnabled()
    await expect.poll(() => patches.at(-1)).toMatchObject({ dueDate: '2026-12-01', supplyDateFrom: '2026-12-01' })
    await testInfo.attach('aut3256-invoice-draft-completed-dates-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect({ pageErrors, consoleErrors, failedRequests, httpErrors }).toEqual({ pageErrors: [], consoleErrors: [], failedRequests: [], httpErrors: [] })
  })
})

test.describe('Invoice finalize toast (AUT-1604)', () => {
  test('WHEN a draft is finalized at 375px THEN the detail page opens and the toast offers no Öffnen action', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { copy, pageErrors, consoleErrors, failedRequests, httpErrors } = await openDraft(page, 'de')
    const finalized = { ...draft, status: 'FINALIZED', invoice_number: 'RE-2026-0042' }
    // After the finalize PUT the detail query is refetched and must return the numbered invoice.
    let isFinalized = false
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}/finalize`), (route) => {
      isFinalized = true
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(finalized) })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => {
      // Finalize saves the draft with a PATCH first; the GET after finalize must return the numbered invoice.
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(isFinalized ? finalized : draft),
      })
    })
    await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
      invoiceId: INVOICE_ID,
      invoiceStatus: 'FINALIZED',
      rksvMode: 'REQUIRED_EXTERNAL_KASSE',
      payment: null,
    })
    await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
      originalInvoiceId: INVOICE_ID,
      coverageStatus: 'NONE',
      creditedGross: '120.00',
      remainingGross: '120.00',
      creditNotes: [],
    })

    await page.getByRole('button', { name: copy.invoices.draft.finalize }).click()
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: copy.invoiceEditor.finalizeDialog.confirm })
      .click()

    await expect(page).toHaveURL(new RegExp(`/sales/invoices/${INVOICE_ID}$`))
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: copy.invoices.draft.finalizedSuccess })
    await expect(toast).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0042' })).toBeVisible()
    await expect(toast).toHaveAttribute('data-mounted', 'true')
    // Sonner fades the toast in; the screenshot is only readable once it is fully opaque.
    await expect(toast).toHaveCSS('opacity', '1')
    await expect(toast.getByRole('button')).toHaveCount(0)
    await expect(page.getByRole('button', { name: deCommon.actions.open, exact: true })).toHaveCount(0)
    await testInfo.attach('aut-1604-finalize-toast-no-open-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect({ pageErrors, consoleErrors, failedRequests, httpErrors }).toEqual({
      pageErrors: [],
      consoleErrors: [],
      failedRequests: [],
      httpErrors: [],
    })
  })
})
