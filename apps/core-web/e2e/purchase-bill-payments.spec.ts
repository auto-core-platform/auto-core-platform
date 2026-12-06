import { test, expect, type Page } from '@playwright/test'
import { DE_FINANCE } from './helpers/de-finance'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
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
async function mockBill(page: Page, total = 763.2) {
  const payments: Payment[] = []
  const requests: unknown[] = []
  const vendor = createMockVendor({ name: 'Teile GmbH' })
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

  test('WHEN Als bezahlt markieren THEN Dialog mit heutigem Datum und offenem Betrag, ohne Rückfrage-Abkürzung', async ({ page }, testInfo) => {
    const { requests } = await mockBill(page)
    await openBill(page)

    await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()

    const dialog = page.getByRole('dialog', { name: PAYMENT.title })
    await expect(dialog.getByLabel(PAYMENT.amount)).toHaveValue('763,20')
    await expect(dialog.getByRole('textbox', { name: PAYMENT.date })).toHaveValue(/^\d{2}\.\d{2}\.\d{4}$/)
    expect(requests).toHaveLength(0)
    await testInfo.attach('purchase-payment-dialog-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN Teilzahlung THEN Rest bleibt offen, Verlauf zeigt Datum, Betrag und Benutzer', async ({ page }, testInfo) => {
    const { requests } = await mockBill(page)
    await openBill(page)

    await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
    const dialog = page.getByRole('dialog', { name: PAYMENT.title })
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

  test('WHEN Betrag über offenem Betrag THEN Fehler im Dialog und kein Request', async ({ page }, testInfo) => {
    const { requests } = await mockBill(page)
    await openBill(page)

    await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
    const dialog = page.getByRole('dialog', { name: PAYMENT.title })
    await dialog.getByLabel(PAYMENT.amount).fill('900')
    await dialog.getByRole('button', { name: PAYMENT.save }).click()

    await expect(dialog.getByRole('alert')).toContainText('763,20')
    expect(requests).toHaveLength(0)
    await testInfo.attach('purchase-payment-exceeds-open-de', { body: await page.screenshot(), contentType: 'image/png' })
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

  for (const width of PHONE_WIDTHS) {
    test(`WHEN Zahlungsdialog auf ${width}px THEN kein Seiten-Scroll und Eingaben mindestens 44px`, async ({ page }, testInfo) => {
      await mockBill(page)
      await page.setViewportSize({ width, height: 812 })
      await openBill(page)

      expect(await pageOverflow(page), 'bill page before the dialog').toBeLessThanOrEqual(0)
      await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
      const dialog = page.getByRole('dialog', { name: PAYMENT.title })
      expect(await controlsShorterThan44(dialog), 'controls under 44px').toEqual([])
      expect(await contentClippedByAncestor(dialog), 'clipped content').toEqual([])
      expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
      await testInfo.attach(`purchase-payment-dialog-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN eine Rechnung teilweise bezahlt ist THEN zeigt die Liste Teilweise bezahlt und den offenen Rest', async ({ page }, testInfo) => {
    const vendor = createMockVendor({ name: 'Teile GmbH' })
    const bill = {
      ...createMockPurchaseBill({
        id: BILL_ID,
        vendor_invoice_number: 'UIA-ER-02',
        vendor,
        status: 'POSTED',
        total_amount: '763.20',
      }),
      paid_amount: '200.00',
      open_amount: '563.20',
    }
    await mockCursorList(page, { path: '/api/purchase-invoices', rows: [bill] })
    await new AutoCorePage(page, 'Rechnung').navigate('/purchase-bills')

    const row = page.getByRole('row').filter({ hasText: 'UIA-ER-02' })
    const badge = row.getByText(DE_FINANCE.purchaseBills.list.statusPartiallyPaid)
    await expect(badge).toBeVisible()
    await expect(row).toContainText('563,20')
    // the status column sits behind the table's horizontal scroll at 1280px: bring it fully into view
    await row.getByText(/Offen €/).scrollIntoViewIfNeeded()
    await badge.scrollIntoViewIfNeeded()
    await testInfo.attach('purchase-payment-list-partial-de', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
