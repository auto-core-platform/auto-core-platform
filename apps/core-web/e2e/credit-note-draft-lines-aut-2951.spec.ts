import { expect, test, type Page } from './fixtures/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { createMockCreditNote, createMockInvoiceCreditContext } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { heightOf } from './utils/height-of'
import { settledBoxes } from './utils/settled-boxes'
import { trackErrors, type ExpectedApiError } from './utils/track-errors'
import { deErrorCode } from './helpers/de-errors'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }

/** AUT-2951: price reductions of a credit note draft are editable, and lines can be added and removed. */
const INVOICE_ID = 'inv-2951'
const NOTE_ID = 'cn-2951'
const LINES = [
  { id: 'line-a', description: 'Anhängerkupplung', net: 480 },
  { id: 'line-b', description: 'Montage', net: 120 },
]
const REMAINING = LINES.map((line) => ({
  originalItemId: line.id,
  remainingQuantity: '1.000',
  remainingNet: line.net.toFixed(2),
  remainingTax: (line.net * 0.2).toFixed(2),
  remainingGross: (line.net * 1.2).toFixed(2),
}))

const invoice = {
  id: INVOICE_ID,
  invoice_number: 'RE-2026-0095',
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '600.00',
  total_tax: '120.00',
  total_gross: '720.00',
  tax_mode: 'STANDARD',
  customer_id: 'cust-2951',
  workshop_order_id: null,
  sales_order_id: null,
  customer: { id: 'cust-2951', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
  items: LINES.map((line) => ({
    id: line.id, description: line.description, quantity: '1', unit_price: String(line.net), tax_rate: '20',
    line_discount_type: null, line_discount_value: null, line_total: String(line.net), revenue_group_name: 'Parts',
  })),
}

type PatchLine = { originalItemId: string; netAmount?: string }
type PatchBody = { expectedVersion: number; lines: PatchLine[] }

/** The draft the server would answer with for these price reductions. */
function draftNote(lines: PatchLine[], version: number) {
  const net = lines.reduce((sum, line) => sum + Number(line.netAmount), 0)
  return createMockCreditNote({
    id: NOTE_ID,
    originalInvoiceId: INVOICE_ID,
    version,
    totalNet: net.toFixed(2),
    totalTax: (net * 0.2).toFixed(2),
    totalGross: (net * 1.2).toFixed(2),
    items: lines.map((line) => ({
      id: `ci-${line.originalItemId}`,
      originalInvoiceItemId: line.originalItemId,
      quantity: '0.000',
      snapshot: {
        credit_amount_net: line.netAmount, unit_price: line.netAmount, tax_rate: '20', net: line.netAmount,
      },
    })),
    remainingLines: REMAINING,
  })
}

async function openDraft(
  page: Page,
  options: { lang?: 'de' | 'en'; width?: number; taxMode?: string; role?: string; stale?: boolean; expected?: ExpectedApiError } = {},
) {
  const { lang = 'de', width = 1280, taxMode = 'STANDARD', role, stale = false, expected } = options
  const errors = trackErrors(page, expected)
  const patches: PatchBody[] = []
  let note = draftNote([{ originalItemId: 'line-a', netAmount: '48.00' }], 1)
  await page.setViewportSize({ width, height: 900 })
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, lang])
  if (role) await page.addInitScript((value) => localStorage.setItem('e2e-active-role', value), role)
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
    route.fulfill({ json: { ...invoice, tax_mode: taxMode } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
    route.fulfill({ json: createMockInvoiceCreditContext({ remainingLines: REMAINING }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${NOTE_ID}`), async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.fulfill({ json: note })
      return
    }
    const body = route.request().postDataJSON() as PatchBody
    patches.push(body)
    if (stale) {
      await route.fulfill({ status: 409, json: { code: 'CREDIT_NOTE_STALE', message: 'stale' } })
      return
    }
    note = draftNote(body.lines, body.expectedVersion + 1)
    await route.fulfill({ json: note })
  })
  await page.goto(`/finance/credit-notes/${NOTE_ID}`)
  await expect(page.getByText('Anhängerkupplung').first()).toBeVisible()
  return { errors, patches }
}

const LOCALES = { de: deFinance, en: enFinance } as const
const COMMON = { de: deCommon, en: enCommon } as const
const amountField = (page: Page, id: string) => page.locator(`#credit-line-amount-${id}`)

for (const lang of ['de', 'en'] as const) {
  for (const width of [1280, 375]) {
    test(`WHEN the net amount of a price reduction is changed (${lang}, ${width}px) THEN it is saved and the totals follow`, async ({ page }, testInfo) => {
      const { errors, patches } = await openDraft(page, { lang, width })
      const field = amountField(page, 'line-a')
      await expect(field).toHaveValue('48,00')
      if (width < 640) await expect.poll(heightOf(field)).toBeGreaterThanOrEqual(44)

      await field.fill('50,00')

      await expect.poll(() => patches.at(-1)).toMatchObject({
        expectedVersion: 1,
        lines: [{ originalItemId: 'line-a', netAmount: '50.00' }],
      })
      // Gross total of 50.00 net at 20 %.
      await expect(page.getByText(/(60,00\s*€|€\s*60[.,]00)/).first()).toBeVisible()
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      expect(errors).toEqual([])
      await testInfo.attach(`credit-note-amount-changed-${lang}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test(`WHEN the amount is above the remaining net (${lang}, ${width}px) THEN the field says so, nothing is saved and finalize is disabled`, async ({ page }, testInfo) => {
      const { patches } = await openDraft(page, { lang, width })

      await amountField(page, 'line-a').fill('480,01')

      await expect(page.getByRole('alert').filter({ hasText: '480,00' })).toBeVisible()
      await expect(amountField(page, 'line-a')).toHaveAttribute('aria-invalid', 'true')
      await new RecordPagePOM(page).expectBlocked('creditNote.finalize', LOCALES[lang].creditNotes.detail.toast.fixQuantities)
      // "Not saved" means the waiting save was dropped, so no request can follow.
      await expect(page.getByText(COMMON[lang].documentSave.invalid)).toBeVisible()
      expect(patches).toEqual([])
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      const { alert } = await settledBoxes(page, { alert: page.getByRole('alert').filter({ hasText: '480,00' }) })
      expect(Math.round(alert.x + alert.width)).toBeLessThanOrEqual(width)
      await testInfo.attach(`credit-note-amount-above-remaining-${lang}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }
}

for (const width of [1280, 375]) {
  test(`WHEN a line is added and another removed (${width}px) THEN the draft holds exactly those lines`, async ({ page }, testInfo) => {
    const { errors, patches } = await openDraft(page, { width })
    const text = deFinance.creditNotes.detail
    const remove = (description: string) => page.getByRole('button', { name: text.removeLine.replace('{{description}}', description) })
    // A single line cannot be removed: a draft keeps at least one.
    await expect(remove('Anhängerkupplung')).toHaveCount(0)

    await page.getByRole('combobox', { name: text.addLine }).click()
    await page.getByRole('option', { name: 'Montage' }).click()
    await amountField(page, 'line-b').fill('10')

    await expect.poll(() => patches.at(-1)?.lines).toEqual([
      { originalItemId: 'line-a', netAmount: '48.00' },
      { originalItemId: 'line-b', netAmount: '10.00' },
    ])
    // Every invoice line is used, so there is nothing left to add.
    await expect(page.getByRole('combobox', { name: text.addLine })).toHaveCount(0)
    await expect.poll(heightOf(remove('Montage'))).toBeGreaterThanOrEqual(44)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    // The lines card does not scroll sideways, so the field and the remove button stay in view.
    if (width >= 640) {
      const overflow = await page.locator('table').evaluate((table) => {
        const scroller = table.parentElement as HTMLElement
        return scroller.scrollWidth - scroller.clientWidth
      })
      expect(overflow).toBeLessThanOrEqual(0)
    }
    await testInfo.attach(`credit-note-line-added-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

    await remove('Anhängerkupplung').click()

    await expect.poll(() => patches.at(-1)?.lines).toEqual([{ originalItemId: 'line-b', netAmount: '10.00' }])
    await expect(amountField(page, 'line-a')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach(`credit-note-line-removed-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
}

test('WHEN someone else changed the draft THEN the save is refused with a reload message', async ({ page }, testInfo) => {
  const { errors, patches } = await openDraft(page, { stale: true, expected: { status: 409, urlSuffix: `/api/credit-notes/${NOTE_ID}` } })

  await amountField(page, 'line-a').fill('50,00')

  await expect(page.locator('[data-sonner-toast]').filter({ hasText: deErrorCode('CREDIT_NOTE_STALE') })).toBeVisible()
  expect(patches[0].expectedVersion).toBe(1)
  expect(errors).toEqual([])
  await testInfo.attach('credit-note-amount-stale-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the invoice is margin taxed THEN lines cannot be added or removed', async ({ page }, testInfo) => {
  await openDraft(page, { taxMode: 'MARGIN_SCHEME' })
  await expect(page.getByRole('combobox', { name: deFinance.creditNotes.detail.addLine })).toHaveCount(0)
  await testInfo.attach('credit-note-margin-no-line-changes-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN a SALES user opens the draft THEN amounts are read-only and lines cannot be changed (role matrix)', async ({ page }, testInfo) => {
  await openDraft(page, { role: 'SALES' })
  await expect(amountField(page, 'line-a')).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: deFinance.creditNotes.detail.addLine })).toHaveCount(0)
  await testInfo.attach('credit-note-amount-read-only-sales-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
