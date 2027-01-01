import { test, expect, type Page } from '@playwright/test'
import { DE_FINANCE } from './helpers/de-finance'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { contentClippedByAncestor, controlsShorterThan44, pageOverflow, PHONE_WIDTHS } from './utils/phone-layout'

const BILL_ID = 'bill-pay-1'
const PAYMENT = DE_FINANCE.purchaseBills.payment

type Payment = {
  id: string
  paid_at: string
  amount: string
  discount_amount: string
  note: string | null
  recorded_by_user: { id: string; firstName: string; lastName: string; email: string }
  cancelled_at: string | null
  cancelled_by_user: null | { id: string; firstName: string; lastName: string; email: string }
  cancel_reason: string | null
  createdAt: string
}

const USER = { id: 'u1', firstName: 'Anna', lastName: 'Buchhalter', email: 'anna@example.com' }
const money = (n: number) => n.toFixed(2)

/** Stateful mock of the bill: payments change status, paid and open amount like the server does. */
async function mockBill(page: Page, total = 763.2, extra: Record<string, unknown> = {}) {
  const payments: Payment[] = []
  const requests: unknown[] = []
  const vendor = createMockVendor({ name: 'Teile GmbH' })
  // Payee block of the dialog (AUT-3703): the vendor file holds the IBAN, a change lands in its history.
  const bank = { iban: 'AT611904300234573201', history: [] as unknown[] }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}/bank-history`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bank.history) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}`), async (route) => {
    if (route.request().method() !== 'GET') {
      const body = JSON.parse(route.request().postData() || '{}')
      bank.iban = body.iban
      bank.history.unshift({
        action: 'UPDATE',
        actorName: null,
        actorEmail: USER.email,
        occurredAt: new Date().toISOString(),
        changes: [{ field: 'iban', hasValues: true, oldValue: 'AT61************3201', newValue: 'AT48************0000' }],
        confirmation: null,
      })
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...vendor, iban: bank.iban }) })
  })
  const view = () => {
    const active = payments.filter((p) => !p.cancelled_at)
    const settled = active.reduce((s, p) => s + Number(p.amount) + Number(p.discount_amount), 0)
    return {
      ...createMockPurchaseBill({
        id: BILL_ID,
        vendor_invoice_number: 'UIA-ER-02',
        vendor,
        status: settled >= total ? 'PAID' : 'POSTED',
        total_amount: money(total),
      }),
      ...extra,
      paid_amount: money(settled),
      open_amount: money(Math.max(total - settled, 0)),
      payments,
    }
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/pay`), async (route) => {
    const body = JSON.parse(route.request().postData() || '{}')
    requests.push(body)
    const open = Number(view().open_amount)
    const amount = body.amount ?? open
    if (amount + (body.discountAmount ?? 0) > open) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'PURCHASE_PAYMENT_EXCEEDS_OPEN_AMOUNT', message: 'x' }),
      })
      return
    }
    payments.push({
      id: `pay-${payments.length + 1}`,
      paid_at: `${body.paidAt}T00:00:00.000Z`,
      amount: money(amount),
      discount_amount: money(body.discountAmount ?? 0),
      note: body.note ?? null,
      recorded_by_user: USER,
      cancelled_at: null,
      cancelled_by_user: null,
      cancel_reason: null,
      createdAt: new Date().toISOString(),
    })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(view()) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/purchase-invoices/${BILL_ID}/payments/[^/]+/cancel`)), async (route) => {
    const id = route.request().url().split('/payments/')[1].split('/')[0]
    const body = JSON.parse(route.request().postData() || '{}')
    const payment = payments.find((p) => p.id === id)!
    payment.cancelled_at = new Date().toISOString()
    payment.cancelled_by_user = USER
    payment.cancel_reason = body.reason
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(view()) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(view()) })
  })
  return { requests }
}

async function openBill(page: Page) {
  await new AutoCorePage(page, 'Rechnung').navigate(`/purchase-bills/${BILL_ID}`)
  await expect(page.getByRole('heading', { name: 'UIA-ER-02' })).toBeVisible()
}

test.describe('AUT-1526: Zahlung zu Eingangsrechnung erfassen und stornieren', () => {
  // Acceptance criterion: no console or network errors in the tested flow.
  let problems: string[] = []
  test.beforeEach(({ page }) => {
    problems = []
    page.on('console', (message) => {
      // Resource failures carry no URL here; unmocked shell endpoints answer 502 without a backend, so the
      // purchase-invoice responses are checked by URL below.
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        problems.push(`console: ${message.text()}`)
      }
    })
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
    page.on('response', (response) => {
      if (response.status() >= 400 && response.url().includes('/api/purchase-invoices')) {
        problems.push(`${response.status()} ${response.url()}`)
      }
    })
  })
  test.afterEach(() => {
    expect(problems, 'console, page and purchase-invoice network errors').toEqual([])
  })

  test('WHEN IBAN in der Akte geändert THEN Zahlungsdialog zeigt Empfänger, neue IBAN und Warnung (AUT-3703)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockBill(page)
    await new AutoCorePage(page, 'Lieferant').navigate('/vendors/vendor-123')
    const form = page.getByTestId('vendor-bank-form')
    await form.getByLabel('IBAN').fill('AT48 3200 0000 1234 5864')
    await form.getByLabel(DE_FINANCE.vendors.detail.bank.confirmName).fill('Huber')
    const today = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    await form
      .getByRole('textbox', { name: DE_FINANCE.vendors.detail.bank.confirmDate })
      .fill(`${pad(today.getDate())}.${pad(today.getMonth() + 1)}.${today.getFullYear()}`)
    await page.getByTestId('vendor-save-bar').getByRole('button', { name: DE_FINANCE.vendors.detail.saveBar.save }).click()
    await expect(page.getByText(DE_FINANCE.vendors.detail.bank.saved)).toBeVisible()

    await openBill(page)
    await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
    const dialog = page.getByRole('dialog', { name: PAYMENT.title })
    await expect(dialog.getByTestId('payee-recipient')).toHaveText('Teile GmbH')
    await expect(dialog.getByTestId('payee-iban')).toHaveText('AT48 3200 0000 1234 5864')
    await expect(dialog.getByTestId('payee-reference')).toHaveText('UIA-ER-02')
    await expect(dialog.getByRole('alert')).toContainText(USER.email)
    expect(await controlsShorterThan44(dialog), 'controls under 44px').toEqual([])
    expect(await contentClippedByAncestor(dialog), 'clipped content').toEqual([])
    expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
    await testInfo.attach('purchase-payment-payee-iban-changed-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN 200 von 1.000 zurückgehalten THEN Dialog passt aufs Handy und die Rechnung zeigt Grund und zahlbaren Rest (AUT-4911)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const HOLD = DE_FINANCE.purchaseBills.hold
    const extra: Record<string, unknown> = {}
    await mockBill(page, 1000, extra)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/hold`), async (route) => {
      const body = route.request().postDataJSON() as { reason: string; note: string | null; until: string | null; amount: number }
      extra.hold = { ...body, held_amount: money(body.amount), payable_amount: money(1000 - body.amount) }
      await route.fulfill({ status: 204 })
    })
    await openBill(page)
    await page.getByRole('button', { name: HOLD.action }).click()
    const dialog = page.getByRole('dialog', { name: HOLD.title })
    await dialog.getByRole('combobox', { name: HOLD.reason }).click()
    await page.getByRole('option', { name: HOLD.reasons.WRONG_PRICE }).click()
    await dialog.getByLabel(HOLD.amount).fill('200')
    await expect(dialog.getByRole('status')).toContainText('800,00')
    expect(await controlsShorterThan44(dialog), 'controls under 44px').toEqual([])
    expect(await contentClippedByAncestor(dialog), 'clipped content').toEqual([])
    await testInfo.attach('purchase-bill-hold-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: HOLD.save }).click()
    const notice = page.getByTestId('purchase-bill-hold')
    await expect(notice).toContainText(HOLD.reasons.WRONG_PRICE)
    await expect(notice).toContainText('800,00')
    expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
    await testInfo.attach('purchase-bill-hold-notice-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN Teilzahlung THEN Rest bleibt offen, Verlauf zeigt Datum, Betrag und Benutzer', async ({ page }, testInfo) => {
    const { requests } = await mockBill(page)
    await openBill(page)
    const dialog = page.getByRole('dialog', { name: PAYMENT.title })

    await test.step('Zahlungsdialog öffnet mit heutigem Datum und offenem Betrag', async () => {
      await expect(page.getByRole('button', { name: 'Zahlung erfassen', exact: true })).toBeVisible()
      await testInfo.attach('purchase-payment-button-de', { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
      await expect(dialog.getByLabel(PAYMENT.amount)).toHaveValue('763,20')
      await expect(dialog.getByLabel(PAYMENT.amount)).toHaveAttribute('aria-required', 'true')
      await expect(dialog.getByText(PAYMENT.amount, { exact: true })).toHaveClass(/after:content/)
      await expect(dialog.getByRole('textbox', { name: PAYMENT.date })).toHaveValue(/^\d{2}\.\d{2}\.\d{4}$/)
      expect(requests).toHaveLength(0)
      await testInfo.attach('purchase-payment-dialog-de', { body: await page.screenshot(), contentType: 'image/png' })
    })

    await test.step('Teilzahlung bleibt teilweise offen und erscheint im Verlauf', async () => {
      await dialog.getByLabel(PAYMENT.amount).fill('200')
      await dialog.getByLabel(PAYMENT.note).fill('Anzahlung')
      await dialog.getByRole('button', { name: PAYMENT.save }).click()

      await expect(page.getByText(DE_FINANCE.purchaseBills.list.statusPartiallyPaid)).toBeVisible()
      const row = page.getByTestId('purchase-payment-pay-1')
      await expect(row).toContainText('Anna Buchhalter')
      await expect(row).toContainText('200,00')
      await expect(row).toContainText('Anzahlung')
      expect(requests).toHaveLength(1)
      await testInfo.attach('purchase-payment-partial-de', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })

  test('WHEN „1.200“ und „14.814,80“ eingegeben THEN 1.200,00 € gebucht, Format-Fehler eigener Text (AUT-2764)', async ({ page }, testInfo) => {
    const { requests } = await mockBill(page, 14814.8)
    await openBill(page)
    await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
    const dialog = page.getByRole('dialog', { name: PAYMENT.title })
    const save = dialog.getByRole('button', { name: PAYMENT.save })

    await dialog.getByLabel(PAYMENT.amount).fill('14.814,80')
    await expect(save).toBeEnabled()
    await testInfo.attach('purchase-payment-thousand-dot-full-de', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByLabel(PAYMENT.amount).fill('12,345')
    await expect(save).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(PAYMENT.errors.amountFormat)
    await testInfo.attach('purchase-payment-format-error-de', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByLabel(PAYMENT.amount).fill('1.200')
    await expect(save).toBeEnabled()
    await save.click()
    await expect.poll(() => requests.length).toBe(1)
    expect(requests[0]).toMatchObject({ amount: 1200 })
    await expect(page.getByTestId('purchase-payment-pay-1')).toContainText('1.200,00')
    await testInfo.attach('purchase-payment-thousand-dot-booked-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN Skonto „1.000“ THEN Zahlung speicherbar, Skonto gebucht (AUT-2764)', async ({ page }, testInfo) => {
    const { requests } = await mockBill(page, 14814.8, { skonto_percent: '10.00', skonto_deadline: '2099-12-31' })
    await openBill(page)
    await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
    const dialog = page.getByRole('dialog', { name: PAYMENT.title })
    await dialog.getByLabel(PAYMENT.amount).fill('13.814,80')
    await dialog.getByLabel(PAYMENT.discount).fill('1.000')
    await expect(dialog.getByRole('button', { name: PAYMENT.save })).toBeEnabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
    await testInfo.attach('purchase-payment-skonto-thousand-dot-de', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: PAYMENT.save }).click()
    await expect.poll(() => requests.length).toBe(1)
    expect(requests[0]).toMatchObject({ amount: 13814.8, discountAmount: 1000 })
  })

  test('WHEN Betrag über offenem Betrag THEN Button deaktiviert mit Grund und kein Request', async ({ page }, testInfo) => {
    const { requests } = await mockBill(page)
    await openBill(page)

    await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
    const dialog = page.getByRole('dialog', { name: PAYMENT.title })
    await dialog.getByLabel(PAYMENT.amount).fill('900')

    await expect(dialog.getByRole('button', { name: PAYMENT.save })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toContainText('763,20')
    expect(requests).toHaveLength(0)
    await testInfo.attach('purchase-payment-exceeds-open-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN Skonto über Satz THEN Notiz Pflicht, Grund sichtbar, mit Notiz sendbar (AUT-2573)', async ({ page }, testInfo) => {
    const { requests } = await mockBill(page, 100, { skonto_percent: '2.00', skonto_deadline: '2099-12-31' })
    await openBill(page)

    await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
    const dialog = page.getByRole('dialog', { name: PAYMENT.title })
    await dialog.getByLabel(PAYMENT.amount).fill('50')
    await dialog.getByLabel(PAYMENT.discount).fill('50')

    await expect(dialog.getByRole('button', { name: PAYMENT.save })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(PAYMENT.errors.noteRequired)
    expect(requests).toHaveLength(0)
    await testInfo.attach('purchase-payment-skonto-note-required-de', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByLabel(PAYMENT.note).fill('Kulanz vereinbart')
    await expect(dialog.getByRole('button', { name: PAYMENT.save })).toBeEnabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
    await dialog.getByRole('button', { name: PAYMENT.save }).click()
    await expect.poll(() => requests.length).toBe(1)
  })

  test('WHEN Betrag 0 mit Skonto THEN Button deaktiviert mit Grund (AUT-2573)', async ({ page }, testInfo) => {
    const { requests } = await mockBill(page, 100, { skonto_percent: '100.00', skonto_deadline: '2099-12-31' })
    await openBill(page)

    await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
    const dialog = page.getByRole('dialog', { name: PAYMENT.title })
    await dialog.getByLabel(PAYMENT.amount).fill('0')
    await dialog.getByLabel(PAYMENT.discount).fill('100')

    await expect(dialog.getByRole('button', { name: PAYMENT.save })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(PAYMENT.errors.amountForSkonto)
    expect(requests).toHaveLength(0)
    await testInfo.attach('purchase-payment-amount-zero-skonto-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN Zahlungsdatum vor Rechnungsdatum THEN Button deaktiviert mit Grund (AUT-2573)', async ({ page }, testInfo) => {
    const { requests } = await mockBill(page, 100, { invoice_date: '2026-12-10' })
    await openBill(page)

    await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
    const dialog = page.getByRole('dialog', { name: PAYMENT.title })
    await dialog.getByRole('textbox', { name: PAYMENT.date }).fill('09.12.2026')
    await dialog.getByRole('textbox', { name: PAYMENT.date }).blur()

    await expect(dialog.getByRole('button', { name: PAYMENT.save })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toBeVisible()
    expect(requests).toHaveLength(0)
    await testInfo.attach('purchase-payment-date-before-invoice-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN voll bezahlt und dann storniert THEN Status geht zurück auf Gebucht', async ({ page }, testInfo) => {
    await mockBill(page)
    await openBill(page)

    await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
    await page.getByRole('dialog', { name: PAYMENT.title }).getByRole('button', { name: PAYMENT.save }).click()
    await expect(page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid })).toHaveCount(0)

    await page.getByTestId('purchase-payment-pay-1').getByRole('button', { name: PAYMENT.cancel }).click()
    const cancelDialog = page.getByRole('dialog', { name: PAYMENT.cancelTitle })
    await cancelDialog.getByRole('button', { name: PAYMENT.cancelConfirm }).click()
    await expect(cancelDialog.getByRole('alert')).toContainText(PAYMENT.errors.reasonRequired)
    await cancelDialog.getByLabel(PAYMENT.cancelReason).fill('Fehlbuchung')
    await cancelDialog.getByRole('button', { name: PAYMENT.cancelConfirm }).click()

    await expect(page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid })).toBeVisible()
    await expect(page.getByTestId('purchase-payment-pay-1')).toContainText('Fehlbuchung')
    await testInfo.attach('purchase-payment-cancelled-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN Zahlungsdialog auf 375px und 390px THEN kein Seiten-Scroll und Eingaben mindestens 44px', async ({ page }, testInfo) => {
    await mockBill(page)
    for (const width of PHONE_WIDTHS) {
      await test.step(`Zahlungsdialog auf ${width}px`, async () => {
        await page.setViewportSize({ width, height: 812 })
        await openBill(page)

        expect(await pageOverflow(page), 'bill page before the dialog').toBeLessThanOrEqual(0)
        await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
        const dialog = page.getByRole('dialog', { name: PAYMENT.title })
        await expect(dialog.getByText(PAYMENT.amount, { exact: true })).toHaveClass(/after:content/)
        expect(await controlsShorterThan44(dialog), 'controls under 44px').toEqual([])
        expect(await contentClippedByAncestor(dialog), 'clipped content').toEqual([])
        expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
        await testInfo.attach(`purchase-payment-dialog-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  })

  /** Day relative to today on the browser clock (the dialog pre-fills today), never a literal date. */
  const dayFromToday = (days: number) => {
    const d = new Date()
    d.setDate(d.getDate() + days)
    return d
  }
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const german = (d: Date) => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`
  const skontoBill = (deadlineInDays: number) => ({ skonto_percent: '2.00', skonto_deadline: iso(dayFromToday(deadlineInDays)) })

  test.describe('AUT-2765: Skonto vorbelegt', () => {
    test('WHEN Zahlung in der Frist THEN Betrag und Skonto vorbelegt, Zahlung ohne Tippen, Status Bezahlt', async ({ page }, testInfo) => {
      const { requests } = await mockBill(page, 3000, skontoBill(7))
      await openBill(page)
      await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
      const dialog = page.getByRole('dialog', { name: PAYMENT.title })

      await expect(dialog.getByLabel(PAYMENT.amount)).toHaveValue('2940,00')
      await expect(dialog.getByLabel(PAYMENT.discount)).toHaveValue('60,00')
      await expect(dialog.getByTestId('payment-skonto-info')).toContainText(german(dayFromToday(7)))
      await expect(dialog.getByTestId('payment-skonto-info')).toContainText('2 %')
      await testInfo.attach('purchase-payment-skonto-prefilled-de', { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: PAYMENT.save }).click()
      await expect.poll(() => requests.length).toBe(1)
      expect(requests[0]).toMatchObject({ amount: 2940, discountAmount: 60 })
      await expect(page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid })).toHaveCount(0)
      await expect(page.getByTestId('purchase-payment-pay-1')).toContainText('2.940,00')
      await expect(page.getByTestId('purchase-payment-pay-1')).toContainText('60,00')
      await testInfo.attach('purchase-payment-skonto-paid-de', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN ein Klick auf Ohne Skonto THEN voller Rest ohne Abzug, und zurück', async ({ page }, testInfo) => {
      const { requests } = await mockBill(page, 3000, skontoBill(7))
      await openBill(page)
      await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
      const dialog = page.getByRole('dialog', { name: PAYMENT.title })

      await dialog.getByRole('button', { name: PAYMENT.skonto.without }).click()
      await expect(dialog.getByLabel(PAYMENT.amount)).toHaveValue('3000,00')
      await expect(dialog.getByLabel(PAYMENT.discount)).toHaveValue('')
      await testInfo.attach('purchase-payment-skonto-without-de', { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: PAYMENT.skonto.with }).click()
      await expect(dialog.getByLabel(PAYMENT.amount)).toHaveValue('2940,00')
      expect(requests).toHaveLength(0)
    })

    test('WHEN Zahlungsdatum nach der Frist THEN voller Rest ohne Skonto, Hinweis Frist abgelaufen', async ({ page }, testInfo) => {
      await mockBill(page, 3000, skontoBill(1))
      await openBill(page)
      await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
      const dialog = page.getByRole('dialog', { name: PAYMENT.title })
      await expect(dialog.getByLabel(PAYMENT.amount)).toHaveValue('2940,00')

      const late = german(dayFromToday(3))
      await dialog.getByRole('textbox', { name: PAYMENT.date }).fill(late)
      await dialog.getByRole('textbox', { name: PAYMENT.date }).blur()
      await expect(dialog.getByLabel(PAYMENT.amount)).toHaveValue('3000,00')
      await expect(dialog.getByLabel(PAYMENT.discount)).toHaveValue('')
      await expect(dialog.getByTestId('payment-skonto-info')).toContainText(german(dayFromToday(1)))
      await expect(dialog.getByRole('button', { name: PAYMENT.save })).toBeEnabled()
      await testInfo.attach('purchase-payment-skonto-after-deadline-de', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN Skonto schon gebucht THEN voller Rest vorbelegt, Hinweis Skonto bereits genutzt', async ({ page }, testInfo) => {
      await mockBill(page, 3000, skontoBill(7))
      await openBill(page)
      await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
      const dialog = page.getByRole('dialog', { name: PAYMENT.title })
      await dialog.getByLabel(PAYMENT.amount).fill('1000')
      await dialog.getByLabel(PAYMENT.discount).fill('60')
      await dialog.getByRole('button', { name: PAYMENT.save }).click()
      await expect(page.getByTestId('purchase-payment-pay-1')).toContainText('60,00')

      await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
      await expect(dialog.getByLabel(PAYMENT.amount)).toHaveValue('1940,00')
      await expect(dialog.getByLabel(PAYMENT.discount)).toHaveValue('')
      await expect(dialog.getByTestId('payment-skonto-info')).toHaveText(PAYMENT.skonto.used)
      await testInfo.attach('purchase-payment-skonto-used-de', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN Teilzahlung THEN kein Skonto vorbelegt oder gebucht, Dialog nennt den Grund', async ({ page }, testInfo) => {
      const { requests } = await mockBill(page, 3000, skontoBill(7))
      await openBill(page)
      await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
      const dialog = page.getByRole('dialog', { name: PAYMENT.title })

      await dialog.getByLabel(PAYMENT.amount).fill('1000')
      await expect(dialog.getByLabel(PAYMENT.discount)).toHaveValue('')
      await expect(dialog.getByTestId('payment-skonto-info')).toContainText(PAYMENT.skonto.partial)
      await testInfo.attach('purchase-payment-skonto-partial-de', { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: PAYMENT.save }).click()
      await expect.poll(() => requests.length).toBe(1)
      expect(requests[0]).not.toHaveProperty('discountAmount')
    })

    test('WHEN Rechnung ohne Skonto THEN kein Skonto-Block und voller Rest', async ({ page }, testInfo) => {
      await mockBill(page, 3000)
      await openBill(page)
      await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
      const dialog = page.getByRole('dialog', { name: PAYMENT.title })
      await expect(dialog.getByLabel(PAYMENT.amount)).toHaveValue('3000,00')
      await expect(dialog.getByTestId('payment-skonto-info')).toHaveCount(0)
      await testInfo.attach('purchase-payment-no-skonto-terms-de', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN Zahlungsdialog mit Skonto auf 375px THEN kein Seiten-Scroll, Ziele mindestens 44px', async ({ page }, testInfo) => {
      await mockBill(page, 3000, skontoBill(7))
      await page.setViewportSize({ width: 375, height: 812 })
      await openBill(page)
      await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
      const dialog = page.getByRole('dialog', { name: PAYMENT.title })
      await expect(dialog.getByTestId('payment-skonto-info')).toBeVisible()
      expect(await controlsShorterThan44(dialog), 'controls under 44px').toEqual([])
      expect(await contentClippedByAncestor(dialog), 'clipped content').toEqual([])
      expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
      await testInfo.attach('purchase-payment-skonto-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
})
