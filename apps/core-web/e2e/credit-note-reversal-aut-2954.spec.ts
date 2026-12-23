import { expect, test, type Locator, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCreditNote, createMockInvoiceCreditContext } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }

/** AUT-2954: a credit note issued by mistake gets a counter document, "Storno der Gutschrift". */
const INVOICE_ID = 'inv-2954'
const NOTE_ID = 'cn-2954'
const ITEM_ID = 'item-2954'
const LINES = [{ originalItemId: ITEM_ID, remainingQuantity: '0.000', remainingNet: '0.00', remainingTax: '0.00', remainingGross: '0.00' }]

const invoice = {
  id: INVOICE_ID,
  invoice_number: 'RE-2026-0074',
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  customer_id: 'cust-2954',
  vehicle_sale_id: null,
  workshop_order_id: null,
  sales_order_id: null,
  customer: { id: 'cust-2954', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
  items: [{ id: ITEM_ID, description: 'Bremsbeläge', quantity: '1', unit_price: '100', tax_rate: '20', line_discount_type: null, line_discount_value: null, line_total: '100', revenue_group_name: 'Parts' }],
}

const reversalState = (over: Record<string, unknown> = {}) => ({ blockedCode: null, paidOutAmount: '0.00', earlierMonth: false, ...over })

type Options = {
  lang?: 'de' | 'en'
  width: number
  state?: Record<string, unknown>
  role?: 'SALES'
  /** Answers POST; the default turns the note into a reversed one. */
  post?: { status: number; json: Record<string, unknown> }
}

async function open(page: Page, { lang = 'de', width, state = reversalState(), role, post }: Options) {
  await page.setViewportSize({ width, height: 900 })
  if (role) {
    await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill({
        json: {
          userId: 'user-sales',
          email: 'sales@example.com',
          tenantId: 'tenant-1',
          activeRole: role,
          activeSiteId: 'site-1',
          defaultLocale: lang,
          preferredLocale: null,
          customFieldsEnabled: false,
          memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
        },
      }),
    )
  }
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, lang])
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: invoice }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
    route.fulfill({ json: createMockInvoiceCreditContext({ remainingLines: LINES }) }),
  )
  const base = createMockCreditNote({
    id: NOTE_ID,
    originalInvoiceId: INVOICE_ID,
    status: 'FINALIZED',
    creditNumber: 'CN-2026-0025',
    reason: lang === 'de' ? 'Falsche Rechnung' : 'Wrong invoice',
    totalNet: '100.00',
    totalTax: '20.00',
    totalGross: '120.00',
    originalInvoiceNumber: 'RE-2026-0074',
    customerName: 'Jane Doe',
    pdfGeneratedAt: '2026-09-22T10:00:00.000Z',
    items: [{ id: 'ci-1', originalInvoiceItemId: ITEM_ID, quantity: '1.000', snapshot: null }],
    remainingLines: LINES,
  })
  const note = { current: base as Record<string, unknown> }
  const posted: unknown[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${NOTE_ID}`), (route) => route.fulfill({ json: note.current }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${NOTE_ID}/reversal`), (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: state })
    posted.push(route.request().postDataJSON())
    if (post) return route.fulfill(post)
    note.current = { ...base, status: 'REVERSED', version: 2, reversalNumber: 'CNR-2026-0001', reversalDate: '2026-09-23' }
    return route.fulfill({ status: 201, json: note.current })
  })
  await page.goto(`/finance/credit-notes/${NOTE_ID}`)
  return { posted }
}

/** Centers the box in the viewport (with room below it) so the fixed phone nav does not cover its text. */
async function showMidScreen(page: Page, box: Locator) {
  await page.evaluate(() => {
    document.body.style.paddingBottom = '600px'
  })
  await box.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await expect(box).toBeInViewport({ ratio: 1 })
}

const de = deFinance.creditNotes.reversal

/** Console errors, page errors and 4xx/5xx answers of the flow. */
function trackErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`page: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

for (const width of [1280, 375]) {
  test(`WHEN money was paid out (${width}px) THEN the warning names the amount, one confirmation reverses and the page names the counter document`, async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    const { posted } = await open(page, { width, state: reversalState({ paidOutAmount: '120.00', earlierMonth: true }) })

    const box = page.getByTestId('credit-note-reversal')
    await expect(box).toContainText('120,00')
    await expect(box).toContainText(de.earlierMonth)
    const button = page.getByRole('button', { name: de.action })
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await showMidScreen(page, box)
    await testInfo.attach(`credit-reversal-offered-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await button.click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('120,00')
    expect(posted).toHaveLength(0)
    await testInfo.attach(`credit-reversal-confirm-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: de.confirm }).click()
    const done = page.getByTestId('credit-note-reversed')
    await expect(done).toContainText('CNR-2026-0001')
    await expect(page.getByRole('button', { name: de.downloadPdf })).toBeVisible()
    await expect(page.getByRole('button', { name: de.action })).toHaveCount(0)
    expect(posted).toEqual([{ expectedVersion: 1, confirmedPayoutAmount: '120.00' }])
    await expect(page.getByText(de.toast.done)).toBeHidden({ timeout: 15_000 })
    // Focus lands on the hand-over hint when the dialog closes; its tooltip would cover the header.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    await showMidScreen(page, done)
    await testInfo.attach(`credit-reversal-done-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
}

test('WHEN the vehicle was sold again THEN the page says why and offers no reversal', async ({ page }, testInfo) => {
  await open(page, { width: 375, state: reversalState({ blockedCode: 'CREDIT_NOTE_REVERSAL_VEHICLE_RESOLD' }) })
  await expect(page.getByTestId('credit-note-reversal-blocked')).toHaveText(deErrors.codes.CREDIT_NOTE_REVERSAL_VEHICLE_RESOLD)
  await expect(page.getByRole('button', { name: de.action })).toHaveCount(0)
  await showMidScreen(page, page.getByTestId('credit-note-reversal'))
  await testInfo.attach('credit-reversal-blocked-resold-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN SALES opens an issued credit note THEN the page names who reverses and shows no button (EN)', async ({ page }, testInfo) => {
  await open(page, { lang: 'en', width: 375, role: 'SALES' })
  const box = page.getByTestId('credit-note-reversal')
  await expect(box).toContainText(enFinance.creditNotes.reversal.readOnly)
  await expect(page.getByRole('button', { name: enFinance.creditNotes.reversal.action })).toHaveCount(0)
  await showMidScreen(page, box)
  await testInfo.attach('credit-reversal-readonly-en-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the server refuses THEN a translated error shows and the offer stays', async ({ page }, testInfo) => {
  await open(page, { width: 375, post: { status: 409, json: { code: 'CREDIT_NOTE_REVERSAL_VEHICLE_RETURNED', message: 'x' } } })
  await page.getByRole('button', { name: de.action }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: de.confirm }).click()
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: deErrors.codes.CREDIT_NOTE_REVERSAL_VEHICLE_RETURNED })
  await expect(toast).toBeVisible()
  // The toast slides in; wait for the end of it so the screenshot shows the message.
  await toast.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
  await expect(toast).toHaveCSS('opacity', '1')
  await expect(page.locator('body')).not.toContainText('CREDIT_NOTE_REVERSAL_VEHICLE_RETURNED')
  await expect(page.getByRole('button', { name: de.action })).toBeVisible()
  await testInfo.attach('credit-reversal-error-toast-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
