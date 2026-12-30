import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { InvoicePaymentPOM } from './pom/InvoicePaymentPOM'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
import { createMockCreditNote, createMockInvoiceCreditContext } from './utils/mock-factories'
import rolePermissions from '../src/access/role-permissions.generated.json' with { type: 'json' }

/** AUT-1603: ACCOUNTING sees the payment state on the invoice detail without 403 or console errors.
 * AUT-1353: roles without invoice.settlement.read (SALES) never request it. */
const INVOICE_ID = 'inv-acct-1'

const invoice = {
  id: INVOICE_ID,
  status: 'ISSUED',
  invoice_number: 'RE-2026-0004',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  workshop_order_id: null,
  customer: {
    id: 'cust-acct-1',
    type: 'PRIVATE',
    first_name: 'Jane',
    last_name: 'Doe',
    company_name: null,
    email: 'jane@example.com',
    phone: null,
  },
  items: [],
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

/** Opens the invoice detail with the given role and permissions; returns the flow errors and settlement requests. */
type InvoiceScenario = {
  status?: string
  outstanding?: string
  bankPayments?: unknown[]
  bankEnabled?: boolean
  creditContext?: unknown
  /** Overrides the role's permission list (AUT-2640). */
  permissions?: string[]
  /** Customer credit of this invoice (AUT-2945). */
  invoiceCredit?: string
  /** Amounts of the invoice as the server answers them, where the 120.00 of the default do not fit. */
  amounts?: Partial<Record<'total_net' | 'total_tax' | 'total_gross' | 'paid_amount' | 'outstanding_amount', string>>
}

async function openInvoice(page: Page, role: 'ACCOUNTING' | 'SALES' | 'ADMIN', permissions: string[], width = 1280, rksvMode = 'REQUIRED_EXTERNAL_KASSE', payment: unknown = null, scenario: InvoiceScenario = {}) {
  const status = scenario.status ?? 'ISSUED'
  const errors: string[] = []
  const settlementRequests: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      errors.push(`http ${response.status()}: ${response.url()}`)
    }
  })
  page.on('request', (request) => {
    if (request.url().includes(`/api/invoices/${INVOICE_ID}/settlement`)) settlementRequests.push(request.url())
  })

  await page.setViewportSize({ width, height: 812 })
  await page.addInitScript(
    ([r, p, bank]) => {
      window.localStorage.setItem('e2e-active-role', r as string)
      window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p))
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', String(bank))
    },
    [role, permissions, scenario.bankEnabled ?? false] as const,
  )
  await mockJson(page, '/api/auth/session', {
    userId: 'user-1',
    email: 'user@example.com',
    tenantId: 'tenant-1',
    activeRole: role,
    activeSiteId: 'site-1',
    defaultLocale: 'de',
    preferredLocale: null,
    customFieldsEnabled: false,
    memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
  })
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, { ...invoice, status, ...scenario.amounts })
  // outstanding differs from total_gross, so a visible "80,00" can only come from the settlement response.
  await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
    invoiceId: INVOICE_ID,
    invoiceStatus: status,
    rksvMode,
    outstanding: scenario.outstanding ?? (payment ? '0.00' : '80.00'),
    ...(scenario.invoiceCredit ? { invoiceCredit: scenario.invoiceCredit } : {}),
    payment,
    ...(scenario.bankPayments ? { bankPayments: scenario.bankPayments } : {}),
  })
  await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, scenario.creditContext ?? {
    originalInvoiceId: INVOICE_ID,
    coverageStatus: 'NONE',
    creditedGross: '0.00',
    remainingGross: '120.00',
    creditNotes: [],
  })

  // AUT-4490: what the payout dialog asks for: how the credit can be paid out.
  await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-payout-options`, {
    register: 'NOT_AVAILABLE',
    registers: [],
    paidBy: [],
  })

  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0004' })).toBeVisible()
  return { errors, settlementRequests }
}

test.describe('Invoice settlement as ACCOUNTING (AUT-1603)', () => {
  test('WHEN ACCOUNTING opens an invoice THEN the Zahlungsstand shows from the settlement and no request fails', async ({ page }, testInfo) => {
    const { errors, settlementRequests } = await openInvoice(page, 'ACCOUNTING', ['invoice.read', 'invoice.settlement.read', 'customer.read', 'credit_note.read'], 1280, 'REQUIRED_EXTERNAL_KASSE', null, {
      bankPayments: [bankPayment('b1', '40.00', '2026-12-01', 'BNK-REF-040')],
    })
    const payment = new InvoicePaymentPOM(page)
    await expect(payment.rows).toContainText(/€\s40,00/)
    await expect(payment.rows).toContainText('BNK-REF-040')
    await page.waitForLoadState('networkidle')

    expect(settlementRequests.length).toBeGreaterThan(0)
    expect(errors, 'console errors and failed API responses').toEqual([])

    await testInfo.attach('invoice-settlement-accounting-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

test.describe('Invoice settlement as SALES (AUT-1353)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN SALES opens an invoice at ${width}px THEN no settlement request is sent, the payment hint shows and there are no errors (AUT-1602)`, async ({ page }, testInfo) => {
      const { errors, settlementRequests } = await openInvoice(page, 'SALES', ['invoice.read', 'invoice.issue', 'customer.read', 'credit_note.read'], width)
      await page.waitForLoadState('networkidle')

      expect(settlementRequests).toEqual([])
      await expect(new InvoicePaymentPOM(page).card).toHaveCount(0)
      await expect(page.getByText('Zahlung durch Kassa/Admin')).toBeVisible()
      expect(errors, 'console errors and failed API responses').toEqual([])

      await testInfo.attach(`aut-1353-sales-no-settlement-request-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})

/** With the right to record a transfer the page offers that step instead of the line. */
const WITHOUT_TRANSFER = rolePermissions.ADMIN.filter((permission) => permission !== 'invoice.transfer.record')

test.describe('Fiscal settlement off as ADMIN (AUT-1601)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN an admin opens an issued invoice with rksvMode OFF at ${width}px THEN exactly one bank line shows, without the word Fiskalisierung`, async ({ page }, testInfo) => {
      const { errors } = await openInvoice(
        page, 'ADMIN',
        WITHOUT_TRANSFER,
        width, 'OFF',
      )
      await expect(page.getByText('Zahlung über Bankabgleich', { exact: true })).toHaveCount(1)
      await expect(page.getByText('Zahlung über Bankabgleich', { exact: true })).toBeVisible()
      await expect(page.getByText(/fiskalisier/i)).toHaveCount(0)
      await expect(page.getByRole('link', { name: /fiskalisier/i })).toHaveCount(0)
      await page.waitForLoadState('networkidle')
      expect(errors, 'console errors and failed API responses').toEqual([])

      await testInfo.attach(`aut-2548-payment-via-bank-line-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})

test.describe('Fiscal settlement off in English (AUT-2548)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN the UI is English and an admin opens an issued invoice with rksvMode OFF at ${width}px THEN one English bank line shows and no fiscal wording`, async ({ page }, testInfo) => {
      await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
      const { errors } = await openInvoice(page, 'ADMIN', WITHOUT_TRANSFER, width, 'OFF')
      await expect(page.getByText('Payment via bank reconciliation', { exact: true })).toHaveCount(1)
      await expect(page.getByText('Payment via bank reconciliation', { exact: true })).toBeVisible()
      await expect(page.getByText(/fiscal/i)).toHaveCount(0)
      await page.waitForLoadState('networkidle')
      expect(errors, 'console errors and failed API responses').toEqual([])
      await testInfo.attach(`aut-2548-payment-via-bank-line-en-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})

const settledCardPayment = {
  id: 'pay-1',
  idempotencyKey: 'idem-1',
  status: 'SETTLED',
  method: 'CARD',
  amount: '120.00',
  currency: 'EUR',
  externalReceiptNumber: 'K-4711',
  externalReceiptDate: '2026-12-09',
  recordedByName: 'Anna Berger',
  fiscalReceipts: [],
}

test.describe('Settled payment details (AUT-2381)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN an externally settled invoice is opened at ${width}px THEN method, receipt number, date and recorder show`, async ({ page }, testInfo) => {
      const { errors } = await openInvoice(
        page, 'ACCOUNTING',
        ['invoice.read', 'invoice.settlement.read', 'customer.read', 'credit_note.read'],
        width, 'REQUIRED_EXTERNAL_KASSE', settledCardPayment,
      )
      await expect(page.getByTestId('settlement-payment-details')).toHaveText(
        'Karte · Kassenbeleg K-4711 vom 09.12.2026 · erfasst von Anna Berger',
      )
      await expect(page.getByText(/Erfassen Sie bei der Bestätigung/)).toHaveCount(0)
      await page.waitForLoadState('networkidle')
      expect(errors, 'console errors and failed API responses').toEqual([])

      await testInfo.attach(`aut-2381-settled-payment-details-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})

test.describe('Receipt date prefilled with today (AUT-2382)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN the external Kasse form opens at ${width}px THEN the receipt date shows today in TT.MM.JJJJ`, async ({ page }, testInfo) => {
      const { errors } = await openInvoice(
        page, 'ADMIN', rolePermissions.ADMIN as string[], width, 'REQUIRED_EXTERNAL_KASSE', null,
        { status: 'ISSUED', outstanding: '120.00' },
      )
      const today = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      const expected = `${pad(today.getDate())}.${pad(today.getMonth() + 1)}.${today.getFullYear()}`
      await expect(page.getByLabel('Belegdatum')).toHaveValue(expected)
      await page.waitForLoadState('networkidle')
      expect(errors, 'console errors and failed API responses').toEqual([])
      await testInfo.attach(`aut-2382-receipt-date-today-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})

const WIDTHS = [1280, 375]
const NOT_RECORDABLE = 'Zahlung über Bankabgleich'
const BANK_LINK = 'Über Bankabgleich verbuchen'
const bankPayment = (id: string, amount: string, bookingDate: string, reference: string, status = 'SETTLED') => ({
  id, method: 'BANK_TRANSFER', status, amount, currency: 'EUR', bookingDate, reference,
})
const ACCOUNTING_PERMISSIONS = ['invoice.read', 'invoice.settlement.read', 'invoice.issue', 'customer.read', 'credit_note.read', 'bank_reconciliation.read']
const open = (page: Page, role: 'ADMIN' | 'ACCOUNTING' | 'SALES', scenario: InvoiceScenario & { width?: number }) =>
  openInvoice(page, role, scenario.permissions ?? (role === 'ACCOUNTING' ? ACCOUNTING_PERMISSIONS : (rolePermissions[role] as string[])), scenario.width ?? 1280, 'OFF', null, { bankEnabled: true, ...scenario })

test.describe('Paid invoice shows no payment block (AUT-2633)', () => {
  for (const width of WIDTHS) {
    test(`WHEN a paid invoice is opened at ${width}px THEN no "not recordable" block shows and the card lists the bank payments`, async ({ page }, testInfo) => {
      await open(page, 'ADMIN', { status: 'PAID', outstanding: '0.00', width,
        bankPayments: [bankPayment('b1', '100.00', '2026-12-01', 'BNK-REF-001'), bankPayment('b2', '20.00', '2026-12-03', 'BNK-REF-002')],
      })
      await expect(page.getByText('Zahlungen', { exact: true })).toBeVisible()
      await expect(page.getByText(NOT_RECORDABLE)).toHaveCount(0)
      await expect(page.getByText(BANK_LINK)).toHaveCount(0)
      const rows = page.getByTestId('invoice-payment-row')
      await expect(rows).toHaveCount(2)
      await expect(rows.nth(0)).toContainText('01.12.2026')
      await expect(rows.nth(0)).toContainText('100,00')
      await expect(rows.nth(0)).toContainText('BNK-REF-001')
      await expect(rows.nth(1)).toContainText('03.12.2026')
      await expect(rows.nth(1)).toContainText('BNK-REF-002')
      await testInfo.attach(`aut-2633-paid-two-bank-payments-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }

  test('WHEN a reversed bank payment exists THEN the card marks it as reversed', async ({ page }, testInfo) => {
    await open(page, 'ACCOUNTING', { status: 'ISSUED', outstanding: '120.00',
      bankPayments: [bankPayment('b1', '120.00', '2026-12-01', 'BNK-REF-009', 'REVERSED')],
    })
    await expect(page.getByTestId('invoice-payment-row')).toContainText('Storniert')
    await testInfo.attach('aut-2633-reversed-payment-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  for (const width of WIDTHS) {
    test(`WHEN a bank payment and a cash payment were reversed at ${width}px THEN the open amount follows the valid payment and the card lists both Stornos (AUT-2542)`, async ({ page }, testInfo) => {
      const valid = { ...settledCardPayment, id: 'pay-valid', method: 'BANK_TRANSFER', amount: '60.00', externalReceiptNumber: null, externalReceiptDate: null }
      await openInvoice(page, 'ADMIN', rolePermissions.ADMIN as string[], width, 'REQUIRED_EXTERNAL_KASSE', valid, {
        status: 'ISSUED', outstanding: '312.18', bankEnabled: true,
        amounts: { total_net: '310.15', total_tax: '62.03', total_gross: '372.18', paid_amount: '60.00', outstanding_amount: '312.18' },
        bankPayments: [
          bankPayment('b1', '60.00', '2026-12-01', 'BNK-REF-060'),
          bankPayment('b2', '312.18', '2026-12-02', 'BNK-REF-312', 'REVERSED'),
          { id: 'c1', method: 'CASH', status: 'REVERSED', amount: '120.00', currency: 'EUR', bookingDate: null, reference: null },
        ],
      })
      await expect(page.getByTestId('invoice-total-outstanding')).toContainText(/€\s312,18/)
      await expect(page.getByLabel('Betrag (EUR)')).toHaveValue('312,18')
      const rows = page.getByTestId('invoice-payment-row')
      await expect(rows).toHaveCount(3)
      await expect(rows.nth(0)).toContainText('60,00')
      await expect(rows.nth(0)).not.toContainText('Storniert')
      await expect(rows.nth(1)).toContainText('Storniert')
      await expect(rows.nth(2)).toContainText('Bar')
      await expect(rows.nth(2)).toContainText('Storniert')
      await testInfo.attach(`aut-2542-valid-payment-and-stornos-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }

  test('WHEN an invoice has no bank payments THEN no empty card shows', async ({ page }, testInfo) => {
    await open(page, 'ADMIN', { status: 'PAID', outstanding: '0.00' })
    await expect(page.getByText('Zahlungen', { exact: true })).toHaveCount(0)
    await expect(page.getByTestId('invoice-payment-row')).toHaveCount(0)
    await testInfo.attach('aut-2633-no-payments-no-card-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN a paid and fully credited invoice is opened THEN no payment block shows and the credit note is listed', async ({ page }, testInfo) => {
    const creditNote = createMockCreditNote({
      id: 'cn-full-1', originalInvoiceId: INVOICE_ID, status: 'FINALIZED', creditNumber: 'GS-2026-0001',
      totalNet: '100.00', totalTax: '20.00', totalGross: '120.00',
    })
    await open(page, 'ADMIN', {
      status: 'PAID', outstanding: '0.00',
      creditContext: createMockInvoiceCreditContext({
        coverageStatus: 'FULLY_CREDITED',
        creditNotes: [creditNote],
        remainingLines: [],
      }),
    })
    await expect(page.getByRole('link', { name: 'GS-2026-0001' })).toBeVisible()
    await expect(page.getByText(NOT_RECORDABLE)).toHaveCount(0)
    await expect(page.getByText(BANK_LINK)).toHaveCount(0)
    await testInfo.attach('aut-2633-fully-credited-no-block-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  for (const status of ['DRAFT', 'CANCELLED']) {
    test(`WHEN a ${status} invoice is opened THEN no payment block shows`, async ({ page }, testInfo) => {
      await open(page, 'ADMIN', { status, outstanding: '120.00' })
      await expect(page.getByText(NOT_RECORDABLE)).toHaveCount(0)
      await expect(page.getByText(BANK_LINK)).toHaveCount(0)
      await testInfo.attach(`aut-2633-${status.toLowerCase()}-no-block-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})

test.describe('Bank reconciliation link by role (AUT-2633)', () => {
  for (const width of WIDTHS) {
    test(`WHEN ACCOUNTING opens an open issued invoice at ${width}px THEN a link to the bank reconciliation shows`, async ({ page }, testInfo) => {
      await open(page, 'ACCOUNTING', { status: 'ISSUED', outstanding: '120.00', width })
      const link = page.getByRole('link', { name: BANK_LINK })
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', '/finance/bank-reconciliation?q=120%2C00')
      // 44px for a finger, less for a mouse at the desk.
      if (width === 375) expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`aut-2633-accounting-bank-link-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN a service advisor (SALES) opens an open invoice THEN there is no bank link', async ({ page }, testInfo) => {
    await open(page, 'SALES', { status: 'ISSUED', outstanding: '120.00' })
    await expect(page.getByText('Zahlung durch Kassa/Admin')).toBeVisible()
    await expect(page.getByRole('link', { name: BANK_LINK })).toHaveCount(0)
    await expect(page.getByText(BANK_LINK)).toHaveCount(0)
    await testInfo.attach('aut-2633-sales-no-bank-link-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN bank reconciliation is not enabled THEN ACCOUNTING sees no link that would end in "no access"', async ({ page }, testInfo) => {
    await open(page, 'ACCOUNTING', { status: 'ISSUED', outstanding: '120.00', bankEnabled: false })
    await expect(page.getByRole('link', { name: BANK_LINK })).toHaveCount(0)
    await testInfo.attach('aut-2633-bank-disabled-no-link-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

const TRANSFER_PERMISSIONS = [...ACCOUNTING_PERMISSIONS, 'invoice.transfer.record', 'invoice.transfer.reverse']
const TRANSFER_ROUTE = `/api/invoices/${INVOICE_ID}/transfer-payments`
const manualTransfer = (status = 'SETTLED', reversalReason: string | null = null) => ({
  id: 'mt1', method: 'BANK_TRANSFER', status, amount: '60.00', currency: 'EUR', bookingDate: '2026-12-14',
  reference: 'Überweisung 12/2026', manual: true, reversalReason,
})

/** Mocks the transfer POSTs; the settlement GET then answers with the state after the call. */
async function mockTransferApi(page: Page, after: { outstanding: string; bankPayments: unknown[]; status?: string }) {
  const posts: Array<{ url: string; body: Record<string, unknown> }> = []
  await page.route(new RegExp(`${TRANSFER_ROUTE}(/[^/]+/reverse)?$`), async (route) => {
    posts.push({ url: route.request().url(), body: route.request().postDataJSON() as Record<string, unknown> })
    await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
      invoiceId: INVOICE_ID, invoiceStatus: after.status ?? 'ISSUED', rksvMode: 'OFF',
      outstanding: after.outstanding, payment: null, bankPayments: after.bankPayments,
    })
    await route.fulfill({
      status: 201, contentType: 'application/json',
      body: JSON.stringify({ invoiceId: INVOICE_ID, invoiceStatus: after.status ?? 'ISSUED', outstanding: after.outstanding, payment: null, bankPayments: after.bankPayments }),
    })
  })
  return posts
}

test.describe('Manual bank transfer without statement (AUT-2640)', () => {
  for (const width of WIDTHS) {
    test(`WHEN ACCOUNTING records a transfer at ${width}px THEN the open amount drops and the card lists "Überweisung (manuell)"`, async ({ page }, testInfo) => {
      await open(page, 'ACCOUNTING', { status: 'ISSUED', outstanding: '80.00', width, permissions: TRANSFER_PERMISSIONS })
      const posts = await mockTransferApi(page, { outstanding: '20.00', bankPayments: [manualTransfer()] })

      await new InvoicePaymentPOM(page).step('invoice.recordTransfer').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText('Offen: € 80,00')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Erfassen' })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText('Referenz eintragen')
      await testInfo.attach(`aut-2640-transfer-disabled-reason-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByLabel('Betrag (EUR)').fill('60,00')
      await expect(dialog.getByTestId('disabled-reason')).toHaveText('Referenz eintragen')
      await dialog.getByLabel('Referenz', { exact: true }).fill('Überweisung 12/2026')
      await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
      // AUT-4218: a double click sends one request (`posts` is counted below) and the dialog closes.
      await dialog.getByRole('button', { name: 'Erfassen' }).dblclick()
      await expect(dialog).toBeHidden()

      const row = page.getByTestId('invoice-payment-row')
      await expect(row).toHaveCount(1)
      await expect(row).toContainText('Überweisung (manuell)')
      await expect(row).toContainText('60,00')
      await new InvoicePaymentPOM(page).step('invoice.recordTransfer').click()
      await expect(page.getByRole('dialog').getByText('Offen: € 20,00')).toBeVisible()
      expect(posts).toHaveLength(1)
      expect(posts[0].body).toMatchObject({ bookingDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), amount: '60.00', reference: 'Überweisung 12/2026' })
      // Shows the new row behind the reopened dialog and the dropped open amount "Offen: € 20,00".
      await testInfo.attach(`aut-2640-transfer-recorded-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.keyboard.press('Escape')
    })
  }

  test('WHEN the amount is above the open rest THEN the button stays disabled with a reason', async ({ page }, testInfo) => {
    await open(page, 'ACCOUNTING', { status: 'ISSUED', outstanding: '80.00', permissions: TRANSFER_PERMISSIONS })
    await new InvoicePaymentPOM(page).step('invoice.recordTransfer').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Betrag (EUR)').fill('80,01')
    await dialog.getByLabel('Referenz', { exact: true }).fill('x')
    await expect(dialog.getByRole('button', { name: 'Erfassen' })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText('Betrag ist höher als der offene Rest')
    await testInfo.attach('aut-2640-transfer-amount-too-high-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const width of WIDTHS) {
    test(`WHEN a manual transfer is reversed with a reason at ${width}px THEN the open amount rises and the card marks it as Storniert`, async ({ page }, testInfo) => {
      await open(page, 'ACCOUNTING', { status: 'ISSUED', outstanding: '20.00', width, permissions: TRANSFER_PERMISSIONS, bankPayments: [manualTransfer()] })
      const posts = await mockTransferApi(page, { outstanding: '80.00', bankPayments: [manualTransfer('REVERSED', 'Falscher Betrag')] })

      await page.getByTestId('reverse-transfer').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('button', { name: 'Stornieren' })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText('Grund eintragen')
      await dialog.getByLabel('Grund').fill('   ')
      await expect(dialog.getByRole('button', { name: 'Stornieren' })).toBeDisabled()
      await dialog.getByLabel('Grund').fill('Falscher Betrag')
      await dialog.getByRole('button', { name: 'Stornieren' }).click()

      const row = page.getByTestId('invoice-payment-row')
      await expect(row).toContainText('Storniert')
      await expect(row).toContainText('Grund: Falscher Betrag')
      await new InvoicePaymentPOM(page).step('invoice.recordTransfer').click()
      await expect(page.getByRole('dialog').getByText('Offen: € 80,00')).toBeVisible()
      await page.keyboard.press('Escape')
      expect(posts[0].url).toContain('/transfer-payments/mt1/reverse')
      expect(posts[0].body).toEqual({ reason: 'Falscher Betrag' })
      await testInfo.attach(`aut-2640-transfer-reversed-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }

  test('WHEN the user presses Ctrl+K THEN "Überweisung erfassen" opens the same dialog', async ({ page }, testInfo) => {
    await open(page, 'ACCOUNTING', { status: 'ISSUED', outstanding: '80.00', permissions: TRANSFER_PERMISSIONS })
    await page.keyboard.press('Control+k')
    const search = page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…')
    await expect(search).toBeVisible()
    await search.fill('Überweisung erfassen')
    await page.getByRole('option', { name: /Überweisung erfassen/ }).first().click()
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Erfassen' })).toBeVisible()
    await testInfo.attach('aut-2640-transfer-command-palette-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a SALES user opens an open invoice THEN there is no transfer action and no reverse button', async ({ page }, testInfo) => {
    await open(page, 'SALES', { status: 'ISSUED', outstanding: '80.00', bankPayments: [manualTransfer()] })
    await expect(page.getByText('Zahlung durch Kassa/Admin')).toBeVisible()
    await expect(new InvoicePaymentPOM(page).step('invoice.recordTransfer')).toHaveCount(0)
    await expect(page.getByTestId('reverse-transfer')).toHaveCount(0)
    await testInfo.attach('aut-2640-transfer-sales-no-action-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the invoice is paid THEN there is no transfer action', async ({ page }, testInfo) => {
    await open(page, 'ACCOUNTING', { status: 'PAID', outstanding: '0.00', permissions: TRANSFER_PERMISSIONS, bankPayments: [manualTransfer()] })
    await expect(new InvoicePaymentPOM(page).step('invoice.recordTransfer')).toHaveCount(0)
    await testInfo.attach('aut-2640-transfer-paid-no-action-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('Transfer amount input (AUT-3321)', () => {
  const openDialog = async (page: Page, width?: number) => {
    await open(page, 'ACCOUNTING', {
      status: 'ISSUED', outstanding: '1200.00', width, permissions: TRANSFER_PERMISSIONS,
      amounts: { total_net: '1000.00', total_tax: '200.00', total_gross: '1200.00' },
    })
    await new InvoicePaymentPOM(page).step('invoice.recordTransfer').click()
    return page.getByRole('dialog')
  }

  for (const width of WIDTHS) {
    test(`WHEN the dialog opens at ${width}px THEN the open rest is prefilled and selected on focus`, async ({ page }, testInfo) => {
      const dialog = await openDialog(page, width)
      const amount = dialog.getByLabel('Betrag (EUR)')
      await expect(amount).toHaveValue('1200,00')
      await amount.click()
      await expect.poll(() => amount.evaluate((input: HTMLInputElement) => input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0))).toBe('1200,00')
      await testInfo.attach(`aut-3321-amount-prefilled-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  for (const typed of ['1.200,00', '1.200']) {
    test(`WHEN "${typed}" is recorded THEN 1200.00 is booked`, async ({ page }, testInfo) => {
      const dialog = await openDialog(page)
      const posts = await mockTransferApi(page, { outstanding: '0.00', bankPayments: [{ ...manualTransfer(), amount: '1200.00' }] })
      await dialog.getByLabel('Betrag (EUR)').fill(typed)
      await dialog.getByLabel('Referenz', { exact: true }).fill('Überweisung 12/2026')
      await dialog.getByRole('button', { name: 'Erfassen' }).click()
      await expect(page.getByTestId('invoice-payment-row')).toContainText('1.200,00')
      expect(posts[0].body).toMatchObject({ amount: '1200.00' })
      await testInfo.attach(`aut-3321-recorded-${typed === '1.200' ? 'grouped' : 'grouped-cents'}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  for (const [name, typed, reason] of [
    ['too-high', '1.200,01', 'Betrag ist höher als der offene Rest'],
    ['format', '1,200.00', 'Format nicht erkannt, z. B. 1.200,00'],
  ]) {
    test(`WHEN the amount is ${name} THEN the button stays disabled and says so`, async ({ page }, testInfo) => {
      const dialog = await openDialog(page, 375)
      await dialog.getByLabel('Betrag (EUR)').fill(typed)
      await expect(dialog.getByRole('button', { name: 'Erfassen' })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(reason)
      await testInfo.attach(`aut-3321-amount-${name}-de-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})

const CREDIT_ROUTE = `/api/invoices/${INVOICE_ID}/(credit-payouts|credit-offsets|credit-movements/[^/]+/reverse)$`
const CANDIDATES_ROUTE = `/api/invoices/${INVOICE_ID}/credit-offset-candidates`
const creditRow = (method: 'CREDIT_REFUND' | 'CREDIT_OFFSET', amount: string, reference: string, status = 'SETTLED', reversalReason: string | null = null) => ({
  id: 'cm1', method, status, amount, currency: 'EUR', bookingDate: '2026-12-14', reference, manual: true, reversalReason,
})
const candidate = { invoiceId: 'inv-open-2', invoiceNumber: 'RE-2026-0100', dueDate: '2026-12-30', outstanding: '90.00', suggestedAmount: '90.00' }

/** Mocks the credit POSTs; the settlement GET then answers with the state after the call. */
async function mockCreditApi(page: Page, after: { invoiceCredit?: string; bankPayments: unknown[] }) {
  const posts: Array<{ url: string; body: Record<string, unknown> }> = []
  await page.route(new RegExp(CREDIT_ROUTE), async (route) => {
    posts.push({ url: route.request().url(), body: route.request().postDataJSON() as Record<string, unknown> })
    const settlement = {
      invoiceId: INVOICE_ID, invoiceStatus: 'PAID', rksvMode: 'OFF', outstanding: '0.00',
      ...(after.invoiceCredit ? { invoiceCredit: after.invoiceCredit } : {}), payment: null, bankPayments: after.bankPayments,
    }
    await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, settlement)
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(settlement) })
  })
  return posts
}

const PAYOUT_WAY = 'Wie ausgezahlt?'

test.describe('Customer credit payout and offset (AUT-2945)', () => {
  for (const width of WIDTHS) {
    test(`WHEN ACCOUNTING pays out the credit at ${width}px THEN the dialog is prefilled, needs a reference and the card lists "Auszahlung Guthaben"`, async ({ page }, testInfo) => {
      const { errors } = await open(page, 'ACCOUNTING', { status: 'PAID', outstanding: '0.00', width, permissions: TRANSFER_PERMISSIONS, invoiceCredit: '140.00' })
      const posts = await mockCreditApi(page, { bankPayments: [creditRow('CREDIT_REFUND', '-140.00', 'Rückzahlung 12/2026')] })

      await new InvoicePaymentPOM(page).step('invoice.payoutCredit').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText('Guthaben: € 140,00')).toBeVisible()
      await expect(dialog.getByLabel('Betrag (EUR)')).toHaveValue('140.00')
      await expect(dialog.getByRole('button', { name: 'Auszahlen' })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText('Referenz eintragen')
      await testInfo.attach(`aut-2945-payout-dialog-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByLabel('Referenz', { exact: true }).fill('Rückzahlung 12/2026')
      await dialog.getByLabel(PAYOUT_WAY).selectOption('BANK_TRANSFER')
      await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
      await dialog.getByRole('button', { name: 'Auszahlen' }).click()

      const row = page.getByTestId('invoice-payment-row')
      await expect(row).toHaveCount(1)
      await expect(row).toContainText('Auszahlung Guthaben')
      await expect(new InvoicePaymentPOM(page).step('invoice.payoutCredit')).toHaveCount(0)
      expect(posts).toHaveLength(1)
      expect(posts[0].url).toContain('/credit-payouts')
      expect(posts[0].body).toMatchObject({ amount: '140.00', reference: 'Rückzahlung 12/2026', payoutWay: 'BANK_TRANSFER' })
      await testInfo.attach(`aut-2945-payout-recorded-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors, 'console errors and failed API responses').toEqual([])
    })
  }

  test('WHEN the amount is above the credit THEN the payout button stays disabled with a reason', async ({ page }, testInfo) => {
    await open(page, 'ACCOUNTING', { status: 'PAID', outstanding: '0.00', permissions: TRANSFER_PERMISSIONS, invoiceCredit: '140.00' })
    await new InvoicePaymentPOM(page).step('invoice.payoutCredit').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Betrag (EUR)').fill('140,01')
    await dialog.getByLabel('Referenz', { exact: true }).fill('x')
    await expect(dialog.getByRole('button', { name: 'Auszahlen' })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText('Betrag bis zum Guthaben eingeben')
    await testInfo.attach('aut-2945-payout-amount-too-high-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the server refuses the payout THEN the dialog stays open and shows the error text', async ({ page }, testInfo) => {
    await open(page, 'ACCOUNTING', { status: 'PAID', outstanding: '0.00', permissions: TRANSFER_PERMISSIONS, invoiceCredit: '140.00' })
    await page.route(new RegExp(CREDIT_ROUTE), (route) =>
      route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'CREDIT_NOT_AVAILABLE', message: 'The invoice has no customer credit.' }) }),
    )
    await new InvoicePaymentPOM(page).step('invoice.payoutCredit').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Referenz', { exact: true }).fill('Rückzahlung')
    await dialog.getByLabel(PAYOUT_WAY).selectOption('BANK_TRANSFER')
    await dialog.getByRole('button', { name: 'Auszahlen' }).click()
    await expect(page.getByText('Für diese Rechnung gibt es kein Guthaben.').first()).toBeVisible()
    await expect(dialog).toBeVisible()
    // Let the toast finish sliding in so the text is fully readable.
    await page.waitForTimeout(800)
    await testInfo.attach('aut-2945-payout-refused-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const width of WIDTHS) {
    test(`WHEN ACCOUNTING offsets the credit at ${width}px THEN the open invoice is suggested with the smaller amount and the card lists "Verrechnung Guthaben"`, async ({ page }, testInfo) => {
      const { errors } = await open(page, 'ACCOUNTING', { status: 'PAID', outstanding: '0.00', width, permissions: TRANSFER_PERMISSIONS, invoiceCredit: '140.00' })
      await mockJson(page, CANDIDATES_ROUTE, [candidate])
      const posts = await mockCreditApi(page, { bankPayments: [creditRow('CREDIT_OFFSET', '-90.00', 'RE-2026-0100')] })

      await new InvoicePaymentPOM(page).step('invoice.offsetCredit').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('button', { name: 'Verrechnen' })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText('Offene Rechnung wählen')
      await dialog.getByLabel('Offene Rechnung').selectOption('inv-open-2')
      await expect(dialog.getByLabel('Betrag (EUR)')).toHaveValue('90.00')
      await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
      await testInfo.attach(`aut-2945-offset-target-chosen-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: 'Verrechnen' }).click()

      await expect(page.getByTestId('invoice-payment-row')).toContainText('Verrechnung Guthaben')
      expect(posts).toHaveLength(1)
      expect(posts[0].url).toContain('/credit-offsets')
      expect(posts[0].body).toMatchObject({ targetInvoiceId: 'inv-open-2', amount: '90.00' })
      await testInfo.attach(`aut-2945-offset-recorded-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors, 'console errors and failed API responses').toEqual([])
    })
  }

  test('WHEN the customer has no other open invoice THEN the offset dialog says so', async ({ page }, testInfo) => {
    await open(page, 'ACCOUNTING', { status: 'PAID', outstanding: '0.00', permissions: TRANSFER_PERMISSIONS, invoiceCredit: '140.00' })
    await mockJson(page, CANDIDATES_ROUTE, [])
    await new InvoicePaymentPOM(page).step('invoice.offsetCredit').click()
    await expect(page.getByTestId('credit-no-targets')).toHaveText('Keine offene Rechnung dieses Kunden.')
    await expect(page.getByRole('dialog').getByLabel('Offene Rechnung')).toHaveCount(0)
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Verrechnen' })).toHaveCount(0)
    await testInfo.attach('aut-2945-offset-no-open-invoice-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const width of WIDTHS) {
    test(`WHEN a credit payout is reversed with a reason at ${width}px THEN the card marks it as Storniert`, async ({ page }, testInfo) => {
      const { errors } = await open(page, 'ACCOUNTING', { status: 'PAID', outstanding: '0.00', width, permissions: TRANSFER_PERMISSIONS, bankPayments: [creditRow('CREDIT_REFUND', '-140.00', 'Rückzahlung')] })
      const posts = await mockCreditApi(page, { invoiceCredit: '140.00', bankPayments: [creditRow('CREDIT_REFUND', '-140.00', 'Rückzahlung', 'REVERSED', 'Falscher Betrag')] })

      await page.getByTestId('reverse-transfer').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText('Guthaben-Buchung stornieren')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Stornieren' })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText('Grund eintragen')
      await dialog.getByLabel('Grund').fill('Falscher Betrag')
      await dialog.getByRole('button', { name: 'Stornieren' }).click()

      const row = page.getByTestId('invoice-payment-row')
      await expect(row).toContainText('Storniert')
      await expect(row).toContainText('Grund: Falscher Betrag')
      await expect(new InvoicePaymentPOM(page).step('invoice.payoutCredit')).toBeVisible()
      expect(posts[0].url).toContain('/credit-movements/cm1/reverse')
      expect(posts[0].body).toEqual({ reason: 'Falscher Betrag' })
      await testInfo.attach(`aut-2945-credit-reversed-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors, 'console errors and failed API responses').toEqual([])
    })
  }

  test('WHEN SALES (no transfer right) opens an invoice with credit THEN no payout or offset action shows', async ({ page }, testInfo) => {
    await open(page, 'SALES', { status: 'PAID', outstanding: '0.00', permissions: ['invoice.read', 'customer.read'], invoiceCredit: '140.00' })
    await expect(new InvoicePaymentPOM(page).step('invoice.payoutCredit')).toHaveCount(0)
    await expect(new InvoicePaymentPOM(page).step('invoice.offsetCredit')).toHaveCount(0)
    await testInfo.attach('aut-2945-credit-actions-hidden-sales-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the user presses Ctrl+K THEN "Auszahlung erfassen" opens the payout dialog', async ({ page }, testInfo) => {
    await open(page, 'ACCOUNTING', { status: 'PAID', outstanding: '0.00', permissions: TRANSFER_PERMISSIONS, invoiceCredit: '140.00' })
    await page.keyboard.press('Control+k')
    const search = page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…')
    await expect(search).toBeVisible()
    await search.fill('Auszahlung erfassen')
    await page.getByRole('option', { name: /Auszahlung erfassen/ }).first().click()
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Auszahlen' })).toBeVisible()
    await testInfo.attach('aut-2945-payout-command-palette-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the user presses Ctrl+K THEN "Mit Rechnung verrechnen" is listed and opens the offset dialog', async ({ page }, testInfo) => {
    await open(page, 'ACCOUNTING', { status: 'PAID', outstanding: '0.00', permissions: TRANSFER_PERMISSIONS, invoiceCredit: '140.00' })
    await mockJson(page, CANDIDATES_ROUTE, [candidate])
    await page.keyboard.press('Control+k')
    const search = page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…')
    await expect(search).toBeVisible()
    await search.fill('Mit Rechnung verrechnen')
    const option = page.getByRole('option', { name: /Mit Rechnung verrechnen/ }).first()
    await expect(option).toBeVisible()
    await testInfo.attach('aut-2945-offset-command-palette-listed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await option.click()
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Verrechnen' })).toBeVisible()
  })
})

const RECORD_AND_REVERSE_PERMISSIONS = ['invoice.read', 'invoice.settlement.read', 'invoice.settlement.record', 'fiscal_receipt.cancel', 'customer.read', 'credit_note.read']
const externalPayment = (id: string) => ({
  id, idempotencyKey: `key-${id}`, status: 'SETTLED_EXTERNAL', method: 'CASH', amount: '120.00', currency: 'EUR',
  externalReceiptNumber: `KB-${id}`, externalReceiptDate: '2026-12-14', fiscalReceipts: [],
})
const externalRow = (id: string, status = 'SETTLED_EXTERNAL', reversalReason: string | null = null) => ({
  id, method: 'CASH', status, amount: '120.00', currency: 'EUR', bookingDate: '2026-12-14', reference: `KB-${id}`,
  manual: false, reversalReason, reversedByName: status === 'REVERSED' ? 'Anna Admin' : null,
})

/** Settlement GET that follows the calls: cash is recorded, reversed and recorded again. */
async function mockExternalApi(page: Page) {
  const posts: Array<{ url: string; body: Record<string, unknown> }> = []
  const open = { invoiceId: INVOICE_ID, invoiceStatus: 'ISSUED', rksvMode: 'REQUIRED_EXTERNAL_KASSE', outstanding: '120.00', payment: null }
  const paid = (id: string) => ({ ...open, invoiceStatus: 'PAID', outstanding: '0.00', payment: externalPayment(id) })
  let state: Record<string, unknown> = open
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...invoice, status: state.invoiceStatus }) }),
  )
  await page.route(new RegExp(`/api/invoices/${INVOICE_ID}/settlement(/[^/]+/reverse)?$`), async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      posts.push({ url: request.url(), body: request.postDataJSON() as Record<string, unknown> })
      if (request.url().endsWith('/reverse')) {
        state = { ...open, bankPayments: [externalRow('1', 'REVERSED', 'Falsche Rechnung')] }
      } else {
        const id = String(posts.filter((post) => !post.url.endsWith('/reverse')).length)
        const reversed = (state.bankPayments ?? []) as unknown[]
        state = { ...paid(id), bankPayments: [...reversed, externalRow(id)] }
      }
    }
    await route.fulfill({ status: request.method() === 'POST' ? 201 : 200, contentType: 'application/json', body: JSON.stringify(state) })
  })
  return posts
}

async function recordCash(page: Page, number: string) {
  await page.getByLabel('Externe Belegnr.').fill(number)
  await new InvoicePaymentPOM(page).record.click()
}

test.describe('Storno of external cash payments (AUT-3319)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN cash is recorded, reversed with a reason and recorded again at ${width}px THEN the invoice is paid and the Storno stays visible`, async ({ page }, testInfo) => {
      const { errors } = await openInvoice(page, 'ADMIN', RECORD_AND_REVERSE_PERMISSIONS, width)
      const posts = await mockExternalApi(page)
      await page.reload()

      await recordCash(page, 'KB-1')
      await page.getByTestId('reverse-settlement').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText('Zahlung stornieren')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Stornieren' })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText('Grund eintragen')
      await dialog.getByRole('button', { name: 'Hinweis zur Registrierkasse' }).click()
      await expect(page.getByText('In der Registrierkasse ebenfalls stornieren.')).toBeVisible()
      await testInfo.attach(`aut-3319-storno-dialog-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.keyboard.press('Escape')
      if (!(await dialog.isVisible())) await page.getByTestId('reverse-settlement').click()
      await dialog.getByLabel('Grund').fill('Falsche Rechnung')
      await dialog.getByRole('button', { name: 'Stornieren' }).click()

      const row = page.getByTestId('invoice-payment-row')
      await expect(row).toContainText('Storniert')
      await expect(row).toContainText('Grund: Falsche Rechnung · Storniert von Anna Admin')
      await expect(page.getByLabel('Betrag (EUR)')).toHaveValue('120,00')
      expect(posts[1].url).toContain('/settlement/1/reverse')
      expect(posts[1].body).toEqual({ reason: 'Falsche Rechnung' })
      // Toasts would cover the payment rows.
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
      await testInfo.attach(`aut-3319-reversed-open-again-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await recordCash(page, 'KB-2')
      await expect(row).toHaveCount(2)
      await expect(page.getByTestId('reverse-settlement')).toHaveCount(1)
      expect(posts[2].body.idempotencyKey).not.toBe(posts[0].body.idempotencyKey)
      // Toasts would cover the payment rows.
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
      await testInfo.attach(`aut-3319-recorded-again-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors, 'console errors and failed API responses').toEqual([])
    })
  }

  test('WHEN the period is locked THEN the dialog stays open and shows the error', async ({ page }, testInfo) => {
    await openInvoice(page, 'ADMIN', RECORD_AND_REVERSE_PERMISSIONS, 1280, 'REQUIRED_EXTERNAL_KASSE', externalPayment('1'), { status: 'PAID', bankPayments: [externalRow('1')] })
    await page.route(`**/api/invoices/${INVOICE_ID}/settlement/1/reverse`, (route) =>
      route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-12-31', message: 'locked' }) }),
    )
    await page.getByTestId('reverse-settlement').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Grund').fill('Falsche Rechnung')
    await dialog.getByRole('button', { name: 'Stornieren' }).click()
    await expect(page.getByText('Fiskalperiode ist gesperrt (Sperrdatum 31.12.2026).', { exact: true })).toBeVisible()
    await expect(dialog).toBeVisible()
    // toBeVisible ignores opacity: wait until the toast has faded and slid in, else the screenshot misses it.
    const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: 'Fiskalperiode ist gesperrt' })
    await expect(toast).toHaveCSS('opacity', '1')
    await expect(toast).toBeInViewport({ ratio: 1 })
    await testInfo.attach('aut-3319-storno-period-locked-de-1280', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })

  test('WHEN the user presses Ctrl+K THEN "Zahlung stornieren" opens the Storno dialog', async ({ page }, testInfo) => {
    await openInvoice(page, 'ADMIN', RECORD_AND_REVERSE_PERMISSIONS, 1280, 'REQUIRED_EXTERNAL_KASSE', externalPayment('1'), { status: 'PAID', bankPayments: [externalRow('1')] })
    await expect(page.getByTestId('reverse-settlement')).toBeVisible()
    await page.keyboard.press('Control+k')
    const search = page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…')
    await search.fill('Zahlung stornieren')
    await page.getByRole('option', { name: /Zahlung stornieren/ }).first().click()
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Stornieren' })).toBeVisible()
    await testInfo.attach('aut-3319-storno-command-palette-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN ACCOUNTING (no cash right) opens a cash-paid invoice THEN the payment shows without Storno', async ({ page }, testInfo) => {
    await openInvoice(page, 'ACCOUNTING', ['invoice.read', 'invoice.settlement.read', 'invoice.transfer.reverse', 'customer.read'], 1280, 'REQUIRED_EXTERNAL_KASSE', externalPayment('1'), { status: 'PAID', bankPayments: [externalRow('1')] })
    await expect(page.getByTestId('invoice-payment-row')).toContainText('KB-1')
    await expect(page.getByTestId('reverse-settlement')).toHaveCount(0)
    await testInfo.attach('aut-3319-accounting-no-storno-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

const GRANTED_SALES_PERMISSIONS = [...(rolePermissions.SALES as string[]), 'invoice.settlement.read', 'invoice.settlement.record']

test.describe('Sales member with the payment right (AUT-3326)', () => {
  for (const width of WIDTHS) {
    for (const method of ['CASH', 'CARD'] as const) {
      test(`WHEN a granted service advisor records ${method} at ${width}px THEN the invoice shows Bezahlt and there is no Storno`, async ({ page }, testInfo) => {
        const { errors } = await openInvoice(page, 'SALES', GRANTED_SALES_PERMISSIONS, width, 'REQUIRED_ACP_RKSV')
        const posts: Array<Record<string, unknown>> = []
        await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/settlement`), async (route) => {
          const payment = { ...settledCardPayment, method, externalReceiptNumber: null, externalReceiptDate: null }
          const paid = { invoiceId: INVOICE_ID, invoiceStatus: 'PAID', rksvMode: 'REQUIRED_ACP_RKSV', outstanding: '0.00', payment }
          if (route.request().method() === 'POST') {
            posts.push(route.request().postDataJSON() as Record<string, unknown>)
            await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, { ...invoice, status: 'PAID' })
          }
          await route.fulfill({ status: route.request().method() === 'POST' ? 201 : 200, contentType: 'application/json', body: JSON.stringify(paid) })
        })

        const methodSelect = page.getByRole('combobox', { name: 'Zahlungsart' })
        const record = new InvoicePaymentPOM(page).record
        await expect(record).toBeVisible()
        if (width === 375) {
          expect((await record.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
          expect((await methodSelect.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
        }
        if (method === 'CARD') {
          await methodSelect.click()
          await page.getByRole('option', { name: 'Karte' }).click()
        }
        await record.click()

        await expect(page.getByText('Bezahlt', { exact: true }).first()).toBeVisible()
        await expect(page.getByText('erfasst von Anna Berger')).toBeVisible()
        await expect(record).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Fiskalbeleg stornieren' })).toHaveCount(0)
        await expect(new InvoicePaymentPOM(page).step('invoice.recordTransfer')).toHaveCount(0)
        expect(posts).toHaveLength(1)
        expect(posts[0]).toMatchObject({ method })
        expect(errors, 'console errors and failed API responses').toEqual([])
        await testInfo.attach(`aut-3326-sales-paid-${method.toLowerCase()}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  }
})


test.describe('Invoice history of a written-off rest (AUT-2915)', () => {
  const written = {
    id: 'pay-wo',
    method: 'BANK_TRANSFER',
    status: 'SETTLED',
    amount: '68.70',
    currency: 'EUR',
    bookingDate: '2026-11-10',
    reference: 'RE-2026-0004',
    writeOff: {
      id: 'wo-1',
      reason: 'SKONTO',
      amount: '51.30',
      net: '42.75',
      tax: '8.55',
      bookedOn: '2026-11-10',
      createdAt: '2026-11-10T10:00:00.000Z',
      createdByName: 'Anna Buchhaltung',
      reversed: false,
      issuerName: 'Muster Autohaus GmbH',
      issuerVatId: 'ATU12345678',
      marginScheme: false,
      marginSchemeLegalNote: null,
    },
  }

  test('shows person, reason and amounts and prints the receipt', async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.print = () => {
        document.body.dataset.printed = 'true'
      }
    })
    const { errors } = await openInvoice(
      page,
      'ADMIN',
      ['invoice.read', 'invoice.settlement.read', 'invoice.transfer.record', 'customer.read', 'credit_note.read'],
      1280,
      'OFF',
      null,
      { status: 'PAID', outstanding: '0.00', bankPayments: [written] },
    )
    const entry = page.getByTestId('invoice-write-off')
    await expect(entry).toContainText('Skonto')
    await expect(entry).toContainText(/51,30/)
    await expect(entry).toContainText(/42,75/)
    await expect(entry).toContainText(/8,55/)
    await expect(entry).toContainText('Anna Buchhaltung')
    await entry.scrollIntoViewIfNeeded()
    await testInfo.attach('invoice-write-off-history-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: 'Beleg drucken' }).click()
    await expect(page.locator('body')).toHaveAttribute('data-printed', 'true')
    await page.emulateMedia({ media: 'print' })
    const receipt = page.getByTestId('write-off-receipt')
    await expect(receipt).toContainText('Muster Autohaus GmbH')
    await expect(receipt).toContainText('RE-2026-0004')
    await expect(receipt).toContainText(/8,55/)
    await testInfo.attach('invoice-write-off-receipt-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('a taken-back write-off stays listed without a receipt', async ({ page }, testInfo) => {
    await openInvoice(
      page,
      'ADMIN',
      ['invoice.read', 'invoice.settlement.read', 'invoice.transfer.record', 'customer.read', 'credit_note.read'],
      375,
      'OFF',
      null,
      { bankPayments: [{ ...written, status: 'REVERSED', writeOff: { ...written.writeOff, reversed: true } }] },
    )
    await expect(page.getByTestId('invoice-write-off')).toHaveClass(/line-through/)
    await expect(page.getByRole('button', { name: 'Beleg drucken' })).toHaveCount(0)
    await page.getByTestId('invoice-write-off').scrollIntoViewIfNeeded()
    await testInfo.attach('invoice-write-off-reversed-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
