import { expect, test, type Page } from './fixtures/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import rolePermissions from '../src/access/role-permissions.generated.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { InvoicePaymentPOM } from './pom/InvoicePaymentPOM'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'

/** AUT-3318: several payments (transfer, cash, card) on one invoice until nothing is open. */
const INVOICE_ID = 'inv-split-1'

type Payment = {
  method: 'BANK_TRANSFER' | 'CASH' | 'CARD'
  amount: string
  reference: string
}
type Posted = { method: 'CASH' | 'CARD'; amount: string; externalReceiptNumber: string; idempotencyKey?: string }

const invoice = {
  id: INVOICE_ID,
  status: 'ISSUED',
  invoice_number: 'RE-2026-0012',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '1000.00',
  total_tax: '200.00',
  total_gross: '1200.00',
  tax_mode: 'STANDARD',
  workshop_order_id: null,
  customer: {
    id: 'cust-split-1',
    type: 'PRIVATE',
    first_name: 'Jane',
    last_name: 'Doe',
    company_name: null,
    email: 'jane@example.com',
    phone: null,
  },
  items: [],
}

const openAmount = (payments: Payment[]) =>
  (1200 - payments.reduce((sum, payment) => sum + Number(payment.amount), 0)).toFixed(2)
const statusOf = (payments: Payment[]) => (Number(openAmount(payments)) > 0 ? 'ISSUED' : 'PAID')

function settlementBody(payments: Payment[]) {
  const last = payments.at(-1)
  return {
    invoiceId: INVOICE_ID,
    invoiceStatus: statusOf(payments),
    rksvMode: 'REQUIRED_EXTERNAL_KASSE',
    outstanding: openAmount(payments),
    payment: last
      ? {
          id: `pay-${payments.length}`,
          idempotencyKey: `key-${payments.length}`,
          status: last.method === 'BANK_TRANSFER' ? 'SETTLED' : 'SETTLED_EXTERNAL',
          method: last.method,
          amount: last.amount,
          currency: 'EUR',
          externalReceiptNumber: last.method === 'BANK_TRANSFER' ? null : last.reference,
          externalReceiptDate: last.method === 'BANK_TRANSFER' ? null : '2026-09-21',
          fiscalReceipts: [],
        }
      : null,
    bankPayments: payments.map((payment, index) => ({
      id: `pay-${index + 1}`,
      method: payment.method,
      status: payment.method === 'BANK_TRANSFER' ? 'SETTLED' : 'SETTLED_EXTERNAL',
      amount: payment.amount,
      currency: 'EUR',
      bookingDate: '2026-09-21',
      reference: payment.reference,
      manual: payment.method === 'BANK_TRANSFER',
      reversalReason: null,
    })),
  }
}

async function openInvoice(page: Page, payments: Payment[], options: { width?: number; rejectWith?: string; loseReply?: boolean } = {}) {
  const posted: Posted[] = []
  const json = (path: string, body: () => unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body()) }),
    )
  await page.setViewportSize({ width: options.width ?? 1280, height: 812 })
  await page.addInitScript((permissions) => {
    window.localStorage.setItem('e2e-active-role', 'ADMIN')
    window.localStorage.setItem('e2e-permissions-override', JSON.stringify(permissions))
  }, rolePermissions.ADMIN)
  await json('/api/auth/session', () => ({
    userId: 'user-1',
    email: 'user@example.com',
    tenantId: 'tenant-1',
    activeRole: 'ADMIN',
    activeSiteId: 'site-1',
    defaultLocale: 'de',
    preferredLocale: null,
    customFieldsEnabled: false,
    memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: 'ADMIN' }],
  }))
  await mockScopeContextHandshake(page)
  await json('/api/me/sites', () => [])
  await json('/api/saved-views', () => [])
  await json(`/api/sales/invoices/${INVOICE_ID}`, () => ({
    ...invoice,
    status: statusOf(payments),
    paid_amount: (1200 - Number(openAmount(payments))).toFixed(2),
    outstanding_amount: openAmount(payments),
  }))
  await json(`/api/invoices/${INVOICE_ID}/credit-notes`, () => ({
    originalInvoiceId: INVOICE_ID,
    coverageStatus: 'NONE',
    creditedGross: '0.00',
    remainingGross: '1200.00',
    creditNotes: [],
  }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/settlement`), (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Posted
      posted.push(body)
      if (options.rejectWith) {
        return route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 422, code: options.rejectWith, message: 'rejected' }),
        })
      }
      payments.push({ method: body.method, amount: body.amount, reference: body.externalReceiptNumber })
      // The server has booked; the reply never reaches the browser.
      if (options.loseReply) return route.abort()
    }
    const settlement = settlementBody(payments)
    // Like the server, the booked payment carries the key of the request that created it.
    const key = posted.at(-1)?.idempotencyKey
    if (key && settlement.payment) settlement.payment.idempotencyKey = key
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(settlement) })
  })
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0012' })).toBeVisible()
  return { posted }
}

const record = (page: Page) => new InvoicePaymentPOM(page).record

test.describe('Split payment at the cash desk (AUT-3318)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN € 500 came by transfer and € 700 is paid in cash at ${width}px THEN nothing is open`, async ({ page }, testInfo) => {
      const { posted } = await openInvoice(page, [{ method: 'BANK_TRANSFER', amount: '500.00', reference: 'Anzahlung' }], { width })
      await expect(page.getByLabel('Betrag (EUR)')).toHaveValue('700,00')
      await expect(page.getByTestId('invoice-total-outstanding')).toContainText(/€\s700,00/)
      await testInfo.attach(`aut-3318-rest-after-transfer-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await page.getByLabel('Externe Belegnr.').fill('K-700')
      const box = await record(page).boundingBox()
      if (width === 375) expect(box!.height).toBeGreaterThanOrEqual(44)
      await record(page).click()

      await expect(record(page)).toHaveCount(0)
      await expect(page.getByTestId('invoice-total-outstanding')).toHaveCount(0)
      await expect(page.getByTestId('invoice-payment-row')).toHaveCount(2)
      expect(posted).toEqual([expect.objectContaining({ method: 'CASH', amount: '700.00', externalReceiptNumber: 'K-700' })])
      await testInfo.attach(`aut-3318-transfer-plus-cash-paid-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }

  test('WHEN € 200 is paid in cash and the rest by card THEN both rows keep their own receipt', async ({ page }, testInfo) => {
    const { posted } = await openInvoice(page, [])
    await page.getByLabel('Betrag (EUR)').fill('200')
    await page.getByLabel('Externe Belegnr.').fill('K-1')
    await record(page).click()
    await expect(page.getByLabel('Betrag (EUR)')).toHaveValue('1000,00')
    await expect(page.getByLabel('Externe Belegnr.')).toHaveValue('')

    await page.getByRole('combobox', { name: 'Zahlungsart' }).click()
    await page.getByRole('option', { name: 'Karte' }).click()
    await page.getByLabel('Externe Belegnr.').fill('K-2')
    await record(page).click()

    await expect(record(page)).toHaveCount(0)
    const rows = page.getByTestId('invoice-payment-row')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toContainText('K-1')
    await expect(rows.nth(1)).toContainText('K-2')
    expect(posted.map((body) => [body.method, body.amount])).toEqual([['CASH', '200.00'], ['CARD', '1000.00']])
    await testInfo.attach('aut-3318-cash-plus-card-paid-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN the receipt number is already used THEN the dialog links the other invoice and nothing is booked yet', async ({ page }, testInfo) => {
    await openInvoice(page, [], { width: 375 })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/settlement`), (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 409,
          code: 'PAYMENT_CONFIRMATION_REQUIRED',
          paymentWarnings: [{ kind: 'RECEIPT_NUMBER_USED', invoiceId: 'inv-other', invoiceNumber: 'RE-2026-0007' }],
        }),
      })
    })
    await page.getByLabel('Externe Belegnr.').fill('K-1')
    await record(page).click()

    const dialog = page.getByRole('alertdialog')
    const link = dialog.getByRole('link', { name: 'RE-2026-0007' })
    await expect(link).toHaveAttribute('href', '/sales/invoices/inv-other')
    for (const target of [link, dialog.getByRole('button', { name: 'Trotzdem buchen' })]) {
      await expect.poll(async () => Math.round((await target.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    }
    await testInfo.attach('aut-3327-payment-check-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the amount is higher than the open rest THEN the button is disabled with a reason', async ({ page }, testInfo) => {
    const { posted } = await openInvoice(page, [], { width: 375 })
    await page.getByLabel('Betrag (EUR)').fill('1200,01')

    await expect(record(page)).toBeDisabled()
    await expect(page.getByText('Betrag ist höher als der offene Rest')).toBeVisible()
    expect(posted).toEqual([])
    await testInfo.attach('aut-3318-amount-too-high-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN the server rejects an amount above the rest THEN the German error shows', async ({ page }, testInfo) => {
    await openInvoice(page, [], { rejectWith: 'SETTLEMENT_AMOUNT_EXCEEDS_OUTSTANDING' })
    await page.getByLabel('Externe Belegnr.').fill('K-9')
    await record(page).click()

    await expect(page.getByText('Der Betrag ist höher als der offene Rest.')).toBeVisible()
    await testInfo.attach('aut-3318-server-rejects-amount-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN the UI is English THEN amount and reason read in English', async ({ page }, testInfo) => {
    await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
    await openInvoice(page, [], { width: 375 })
    await page.getByLabel('Amount (EUR)').fill('0')

    await expect(page.getByText('Enter an amount', { exact: true })).toBeVisible()
    await testInfo.attach('aut-3318-amount-reason-en-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN the network is gone at the click THEN it says so, and the payment goes out once it is back', async ({ page, context }, testInfo) => {
    const { posted } = await openInvoice(page, [], { width: 375 })
    await page.getByLabel('Externe Belegnr.').fill('K-1200')

    await context.setOffline(true)
    await record(page).click()

    const notice = page.getByText('Keine Verbindung – die Zahlung wird gesendet, sobald das Netz zurück ist')
    await expect(notice).toBeVisible({ timeout: 1000 })
    await expect(page.getByRole('button', { name: 'Abbrechen' })).toBeVisible()
    await expect.poll(() => posted).toHaveLength(0)
    await testInfo.attach('aut-3340-offline-waiting-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

    await context.setOffline(false)

    await expect(page.getByText('Abrechnung erfasst')).toBeVisible()
    await expect(notice).toHaveCount(0)
    await expect.poll(() => posted).toHaveLength(1)
  })

  test('WHEN the reply is lost after booking THEN the page shows the payment as booked', async ({ page }, testInfo) => {
    const { posted } = await openInvoice(page, [], { width: 375, loseReply: true })
    await page.getByLabel('Externe Belegnr.').fill('K-1200')

    await record(page).click()

    await expect(page.getByText('Zahlung ist gebucht')).toBeVisible()
    await expect(record(page)).toHaveCount(0)
    await expect(page.getByTestId('invoice-payment-row')).toHaveCount(1)
    await expect.poll(() => posted).toHaveLength(1)
    await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1')
    await testInfo.attach('aut-3340-lost-reply-booked-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
