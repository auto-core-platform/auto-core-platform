import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { heightOf } from './utils/height-of'
import { openDraftFields, trackAutosave } from './utils/invoice-draft'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }

/** AUT-1609: the supply date (Leistungsdatum) is editable on the draft, saved, and survives a reload. */
const INVOICE_ID = 'inv-draft-1609'

type Locale = 'de' | 'en'

function makeDraft() {
  return {
    id: INVOICE_ID,
    status: 'DRAFT',
    sales_order_id: 'so-1609',
    customer_id: 'cust-1609',
    customer: {
      id: 'cust-1609',
      type: 'PRIVATE',
      first_name: 'Jane',
      last_name: 'Doe',
      email: 'jane@example.com',
      block_level: 'NONE',
    },
    date: '2026-09-21T00:00:00.000Z',
    due_date: '2026-10-05T00:00:00.000Z',
    supply_date_from: null as string | null,
    supply_date_to: null as string | null,
    total_net: '100.00',
    total_tax: '20.00',
    total_gross: '120.00',
    items: [
      { id: 'line-1', description: 'Bremsbeläge', quantity: '1', unit_price: '100', tax_rate: '20', line_total: '100' },
    ],
  }
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

/** The draft endpoint keeps what the PATCH sent, like the real API, so a reload shows the saved value. */
async function mockDraftApi(page: Page, locale: Locale) {
  const draft = makeDraft()
  const patches: Array<Record<string, unknown>> = []
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  page.on('response', (response) => response.status() >= 400 && errors.push(`${response.status()} ${response.url()}`))
  await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, locale])
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await mockJson(page, '/api/inventory', { data: [], total: 0 })
  await mockJson(page, '/api/sales-orders/so-1609', { id: 'so-1609', status: 'CONFIRMED', items: [] })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => {
    const request = route.request()
    if (request.method() === 'PATCH') {
      const payload = request.postDataJSON() as Record<string, unknown>
      patches.push(payload)
      draft.supply_date_from = payload.supplyDateFrom ? `${String(payload.supplyDateFrom)}T00:00:00.000Z` : null
      draft.supply_date_to = payload.supplyDateTo ? `${String(payload.supplyDateTo)}T00:00:00.000Z` : null
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draft) })
  })
  return { patches, errors }
}

test.describe('Invoice draft supply date (AUT-1609)', () => {
  for (const [locale, width] of [['de', 375]] as const) {
    test(`WHEN the supply date is changed and the page reloaded (${locale}, ${width}px) THEN the saved value stays`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const { patches, errors } = await mockDraftApi(page, locale)
      const copy = locale === 'de' ? deSales : enSales
      await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
      await openDraftFields(page, copy)
      const field = page.getByLabel(copy.invoices.draft.supplyDate, { exact: true })

      // Prefilled with the invoice date while nothing is stored.
      await expect(field).toHaveValue('21.09.2026')
      await field.fill('30.08.2026')
      await expect.poll(() => patches.length).toBeGreaterThan(0)
      expect(patches.at(-1)).toMatchObject({ supplyDateFrom: '2026-08-30', supplyDateTo: null })

      await page.reload()
      await openDraftFields(page, copy)
      await expect(new RecordPagePOM(page).facts).toContainText('30.08.2026')
      await expect(field).toHaveValue('30.08.2026')
      await expect(async () => {
        const box = (await field.boundingBox())!
        expect(box.x + box.width).toBeLessThanOrEqual(width)
        expect(Math.round(box.height)).toBeGreaterThanOrEqual(44)
      }).toPass({ timeout: 10_000 })
      expect(errors).toEqual([])
      await testInfo.attach(`invoice-draft-supply-date-saved-after-reload-${locale}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN the supply end is before the start THEN an error shows and nothing is sent', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const autosaveDelayPassed = await trackAutosave(page)
    const { patches } = await mockDraftApi(page, 'de')
    await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
    await openDraftFields(page, deSales)

    await page.getByLabel(deSales.invoices.draft.supplyDateTo, { exact: true }).fill('20.09.2026')

    await expect(page.getByRole('alert').filter({ hasText: deSales.invoices.draft.supplyRangeInvalid })).toBeVisible()
    await new RecordPagePOM(page).expectBlocked('invoice.finalize', deSales.invoices.draft.blockReason.supplyRange)
    // Only here it can be put right, so the fields cannot be closed.
    await expect(page.getByRole('button', { name: deSales.orders.detail.partiesClose, exact: true })).toBeDisabled()
    await autosaveDelayPassed()
    expect(patches).toEqual([])
    await testInfo.attach('invoice-draft-supply-range-invalid-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN the end is typed before the start THEN no request and no toast appear, and the corrected period is saved', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const autosaveDelayPassed = await trackAutosave(page)
    const { patches, errors } = await mockDraftApi(page, 'de')
    await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
    await openDraftFields(page, deSales)

    const from = page.getByLabel(deSales.invoices.draft.supplyDate, { exact: true })
    const to = page.getByLabel(deSales.invoices.draft.supplyDateTo, { exact: true })
    await from.click()
    await from.press('ControlOrMeta+a')
    await from.pressSequentially('03.11.2026')
    await to.click()
    await to.pressSequentially('01.11.2026')

    await expect(page.getByRole('alert').filter({ hasText: deSales.invoices.draft.supplyRangeInvalid })).toBeVisible()
    await autosaveDelayPassed()
    expect(patches.filter((patch) => patch.supplyDateTo === '2026-11-01')).toEqual([])
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('invoice-draft-supply-range-typed-no-toast-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await to.press('ControlOrMeta+a')
    await to.pressSequentially('07.11.2026')
    await expect.poll(() => patches.at(-1)).toMatchObject({ supplyDateFrom: '2026-11-03', supplyDateTo: '2026-11-07' })
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
  })

  test('WHEN the due date is before the issue day (today) THEN a field error shows, issuing is disabled with its reason and nothing is sent', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const autosaveDelayPassed = await trackAutosave(page)
    const { patches, errors } = await mockDraftApi(page, 'de')
    await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
    await openDraftFields(page, deSales)

    await page.getByLabel(deSales.invoices.draft.dueDate, { exact: true }).fill('01.09.2026')

    await expect(page.getByRole('alert').filter({ hasText: deSales.invoices.draft.dueBeforeInvoiceDate })).toBeVisible()
    await new RecordPagePOM(page).expectBlocked('invoice.finalize', deSales.invoices.draft.blockReason.dueBeforeDate)
    await autosaveDelayPassed()
    expect(patches.filter((patch) => 'dueDate' in patch)).toEqual([])
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('invoice-draft-due-before-date-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  for (const locale of ['de', 'en'] as const) {
    test(`WHEN an old draft is opened (${locale}) THEN the invoice date is set on issue and the due date is automatic`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const { patches, errors } = await mockDraftApi(page, locale)
      const copy = locale === 'de' ? deSales : enSales
      await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)

      const recordPage = new RecordPagePOM(page)
      await expect(recordPage.facts).toContainText(copy.invoices.draft.dueByTerms)
      await openDraftFields(page, copy)
      await expect(page.getByTestId('invoice-draft-date')).toHaveText(`${copy.invoices.draft.invoiceDate}${copy.invoices.draft.setOnIssue}`)
      await expect(page.getByLabel(copy.invoices.draft.invoiceDate, { exact: true })).toHaveCount(0)
      const dueDate = page.getByLabel(copy.invoices.draft.dueDate, { exact: true })
      await expect(dueDate).toHaveValue('')
      await expect(await recordPage.step('invoice.finalize')).toBeEnabled()
      const hint = page.getByRole('button', { name: copy.invoices.draft.dueDateHintLabel })
      await expect.poll(heightOf(hint)).toBeGreaterThanOrEqual(44)
      await expect.poll(async () => Math.round((await hint.boundingBox())?.width ?? 0)).toBeGreaterThanOrEqual(44)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
      expect(patches.filter((patch) => 'dueDate' in patch)).toEqual([])
      expect(errors).toEqual([])
      await testInfo.attach(`invoice-draft-date-set-on-issue-${locale}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN a due date is set by hand THEN it is saved, and clearing it returns to the automatic term', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { patches, errors } = await mockDraftApi(page, 'de')
    await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
    await openDraftFields(page, deSales)
    const dueDate = page.getByLabel(deSales.invoices.draft.dueDate, { exact: true })

    // Relative to the clock: a due date over a year ahead is refused (AUT-3328).
    const manual = new Date()
    manual.setDate(manual.getDate() + 30)
    const [iso] = manual.toISOString().split('T')
    await dueDate.fill(iso.split('-').reverse().join('.'))
    await expect.poll(() => patches.at(-1)).toMatchObject({ dueDate: iso })
    await dueDate.fill('')
    await expect.poll(() => patches.at(-1)).toMatchObject({ dueDate: null })
    await expect(dueDate).toHaveValue('')
    expect(errors).toEqual([])
    await testInfo.attach('invoice-draft-due-date-back-to-automatic-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN a workshop draft is shown on the detail page THEN no stale invoice or due date is printed', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockDraftApi(page, 'de')
    // Sales drafts open the editor; a workshop draft stays on the detail page.
    await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, {
      ...makeDraft(),
      sales_order_id: null,
      workshop_order_id: 'wo-3315',
    })
    await page.goto(`/sales/invoices/${INVOICE_ID}`)

    const label = page.getByText(deSales.invoices.detail.date, { exact: true })
    await expect(label.locator('xpath=following-sibling::dd')).toHaveText(deSales.invoices.draft.setOnIssue)
    await expect(page.getByText(deSales.invoices.draft.setOnIssue, { exact: true })).toHaveCount(2)
    await label.scrollIntoViewIfNeeded()
    await testInfo.attach('invoice-detail-draft-date-set-on-issue-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  for (const [locale, width] of [['de', 375]] as const) {
    test(`WHEN a finalized invoice has a supply period THEN the detail shows it (${locale}, ${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const { errors } = await mockDraftApi(page, locale)
      const copy = locale === 'de' ? deSales : enSales
      const finalized = {
        ...makeDraft(),
        status: 'ISSUED',
        invoice_number: 'RE-2026-1609',
        supply_date_from: '2026-08-28T00:00:00.000Z',
        supply_date_to: '2026-09-02T00:00:00.000Z',
      }
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(finalized) }),
      )
      await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
        invoiceId: INVOICE_ID,
        invoiceStatus: 'ISSUED',
        rksvMode: 'REQUIRED_EXTERNAL_KASSE',
        payment: null,
      })
      await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
        originalInvoiceId: INVOICE_ID,
        coverageStatus: 'NONE',
        creditedGross: '0.00',
        remainingGross: '120.00',
        creditNotes: [],
      })
      await page.goto(`/sales/invoices/${INVOICE_ID}`)

      const label = page.getByText(copy.invoices.detail.supplyDate, { exact: true })
      await expect(label).toBeVisible()
      await expect(label.locator('xpath=following-sibling::dd')).toContainText(/28\..*–.*2\./)
      await label.scrollIntoViewIfNeeded()
      await testInfo.attach(`invoice-detail-supply-period-${locale}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }
})
