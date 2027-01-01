import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { addMonths, format } from 'date-fns'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }

/** AUT-3256: short dates are completed on leaving the field, impossible ones stay and block saving (synthetic data). */
const BILL_ID = 'bill-date-3256'
const VENDOR_ID = 'vendor-date-3256'
const COPY = { de: { common: deCommon, finance: deFinance }, en: { common: enCommon, finance: enFinance } }

async function openDraft(page: Page, locale: 'de' | 'en') {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  // Fixed dates. The bill date has to stay within 5 years of today (AUT-3267), so move it before 2031.
  const bill = createMockPurchaseBill({
    id: BILL_ID,
    vendor_invoice_number: 'RE-3256',
    vendor,
    invoice_date: '2026-01-20',
    due_date: '2099-12-31',
    lines: [{ id: 'line-1', description: 'Ölfilter', quantity: '1', unit_price: '100', tax_rate: 20, purchase_order_item_id: null, line_total: '100' }],
  } as Parameters<typeof createMockPurchaseBill>[0])
  const patches: Array<Record<string, unknown>> = []
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()))
  page.on('requestfailed', (request) => problems.push(`${request.method()} ${request.url()}`))
  page.on('response', (response) => response.status() >= 400 && problems.push(`${response.status()} ${response.url()}`))
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(path === '/api/me/sites' ? [] : { data: [] })))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => {
    if (route.request().method() === 'PATCH') patches.push(route.request().postDataJSON())
    return route.fulfill(json(bill))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill(json(vendor)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill(json(createMockListResponse([]))))
  await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, locale])
  await new AutoCorePage(page, COPY[locale].finance.purchaseBills.list.create).navigate(`/purchase-bills/${BILL_ID}`)
  const dateInput = page.getByLabel(COPY[locale].finance.purchaseBills.form.invoiceDate, { exact: true })
  await expect(dateInput).toHaveValue('20.01.2026')
  return { patches, problems, dateInput }
}

async function typeAndTab(page: Page, dateInput: ReturnType<Page['getByLabel']>, text: string) {
  await dateInput.selectText()
  await dateInput.pressSequentially(text)
  await page.keyboard.press('Tab')
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
}

test.describe('Purchase bill date entry (AUT-3256)', () => {
  const year = new Date().getFullYear()
  for (const [typed, shown, iso] of [
    ['01.12.26', '01.12.2026', '2026-12-01'],
    ['1.12.26', '01.12.2026', '2026-12-01'],
    ['011226', '01.12.2026', '2026-12-01'],
    ['1.12.', `01.12.${year}`, `${year}-12-01`],
  ]) {
    test(`WHEN ${typed === '1.12.' ? 'a date without year' : typed} is typed and left THEN it is completed and saved`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 })
      const { patches, problems, dateInput } = await openDraft(page, 'de')

      await typeAndTab(page, dateInput, typed)

      await expect(dateInput).toHaveValue(shown)
      await expect.poll(() => patches.at(-1)?.invoiceDate).toBe(iso)
      await expect(page.getByText(deCommon.documentSave.saved)).toBeVisible()
      expect(problems).toEqual([])
      await shot(page, testInfo, `aut3256-bill-completed-${typed.replace(/\D/g, '') === '112' ? 'no-year' : typed.replace(/\./g, '-')}-de-1280`)
    })
  }

  for (const [locale, width] of [['de', 375], ['de', 1280], ['en', 375]] as const) {
    test(`WHEN 31.11.2026 is left (${locale}, ${width}px) THEN it stays with a reason and nothing is saved until fixed`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const { common, finance } = COPY[locale]
      const { patches, problems, dateInput } = await openDraft(page, locale)

      await typeAndTab(page, dateInput, '31.11.2026')

      await expect(dateInput).toHaveValue('31.11.2026')
      await expect(dateInput).toHaveAttribute('aria-invalid', 'true')
      // From 2027 on a hint on the saved date of last year stands before the reason.
      await expect(dateInput).toHaveAccessibleDescription(new RegExp(`${common.dateField.nonexistent}$`))
      await expect(page.getByText(common.documentSave.invalid)).toBeVisible()
      // Another edit must not save the old date as the new state.
      await page.getByLabel(finance.purchaseBills.form.documentTotal).fill('120,00')
      await page.waitForTimeout(1500)
      expect(patches).toEqual([])
      await expect(page.getByRole('button', { name: finance.actions.postBill }).first()).toBeDisabled()
      await expect(page.getByText(finance.purchaseBills.form.dateBlocked)).toBeVisible()
      await dateInput.scrollIntoViewIfNeeded()
      await shot(page, testInfo, `aut3256-bill-impossible-date-${locale}-${width}`)

      await typeAndTab(page, dateInput, '30.11.2026')

      await expect.poll(() => patches.at(-1)).toMatchObject({ invoiceDate: '2026-11-30' })
      await expect(page.getByText(common.documentSave.saved)).toBeVisible()
      await expect(page.getByRole('button', { name: finance.actions.postBill }).first()).toBeEnabled()
      expect(problems).toEqual([])
    })
  }

  test('WHEN the year is mistyped THEN the field refuses it, and a future date is only hinted (AUT-3267)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { patches, problems, dateInput } = await openDraft(page, 'de')
    const texts = deFinance.purchaseBills.form

    await typeAndTab(page, dateInput, '01.12.1926')

    await expect(dateInput).toHaveAttribute('aria-invalid', 'true')
    await expect(dateInput).toHaveAccessibleDescription(texts.invoiceDateOutOfRange)
    await expect(page.getByText(deCommon.documentSave.invalid)).toBeVisible()

    const ahead = addMonths(new Date(), 5)
    await typeAndTab(page, dateInput, format(ahead, 'dd.MM.yyyy'))

    await expect(dateInput).toHaveAccessibleDescription(texts.invoiceDateInFuture)
    await expect.poll(() => patches.at(-1)?.invoiceDate).toBe(format(ahead, 'yyyy-MM-dd'))
    expect(patches.map((patch) => patch.invoiceDate)).not.toContain('1926-12-01')
    expect(problems).toEqual([])
    // Centred, so the bottom navigation does not cover the hint.
    await page.getByText(texts.invoiceDateInFuture).evaluate((hint) => hint.scrollIntoView({ block: 'center' }))
    await shot(page, testInfo, 'aut3267-bill-date-future-hint-de-375')
  })
})
