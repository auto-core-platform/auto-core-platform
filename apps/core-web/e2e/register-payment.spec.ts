import type { Page } from '@playwright/test'
import { expect, test } from './fixtures/test'
import rolePermissions from '../src/access/role-permissions.generated.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { InvoicePaymentPOM } from './pom/InvoicePaymentPOM'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'

/** AUT-4489: the "Kassieren" dialog of the German register on a phone. */
const INVOICE_ID = 'inv-register-1'

const invoice = {
  id: INVOICE_ID,
  status: 'ISSUED',
  invoice_number: 'RE-2026-0012',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '19.00',
  total_gross: '119.00',
  tax_mode: 'STANDARD',
  site_id: 'e2e-site-id',
  workshop_order_id: null,
  customer: {
    id: 'cust-register-1',
    type: 'PRIVATE',
    first_name: 'Erika',
    last_name: 'Musterfrau',
    company_name: null,
    email: 'erika@example.com',
    phone: null,
  },
  items: [],
}

/** The invoice page of a German register on a phone, with these register entries. */
async function openInvoice(page: Page, entries: object[]) {
  const json = (path: string, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }))
  await page.setViewportSize({ width: 375, height: 812 })
  await page.addInitScript((permissions) => {
    window.localStorage.setItem('e2e-active-role', 'ADMIN')
    window.localStorage.setItem('e2e-permissions-override', JSON.stringify(permissions))
  }, rolePermissions.ADMIN)
  await json('/api/auth/session', {
    userId: 'user-1',
    email: 'user@example.com',
    tenantId: 'tenant-1',
    activeRole: 'ADMIN',
    activeSiteId: 'e2e-site-id',
    defaultLocale: 'de',
    preferredLocale: null,
    customFieldsEnabled: false,
    memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: 'ADMIN' }],
  })
  await mockScopeContextHandshake(page)
  await json('/api/me/sites', [])
  await json('/api/saved-views', [])
  await json(`/api/sales/invoices/${INVOICE_ID}`, invoice)
  await json(`/api/invoices/${INVOICE_ID}/credit-notes`, {
    originalInvoiceId: INVOICE_ID,
    coverageStatus: 'NONE',
    creditedGross: '0.00',
    remainingGross: '119.00',
    creditNotes: [],
  })
  await json(`/api/invoices/${INVOICE_ID}/settlement`, {
    invoiceId: INVOICE_ID,
    invoiceStatus: 'ISSUED',
    rksvMode: 'REQUIRED_ACP_TSE',
    siteTimezone: 'Europe/Berlin',
    outstanding: '119.00',
    payment: null,
    bankPayments: [],
  })
  await json('/api/sites/e2e-site-id/register-payments', {
    data: entries,
    usesRegister: true,
    outstanding: '119.00',
    siteTimezone: 'Europe/Berlin',
    customerEmail: 'erika@example.com',
  })
  await json('/api/sites/e2e-site-id/register-payments/options', {
    registers: [{ id: 'reg-1', name: 'Theke', testEnvironment: false, tseDown: false }],
    customerName: 'Erika Musterfrau',
    customerEmail: 'erika@example.com',
    invoices: [{ id: INVOICE_ID, number: 'RE-2026-0012', date: invoice.date, outstanding: '119.00', cashPaid: '0.00' }],
  })
  await json('/api/sites/e2e-site-id/register-payments/registers/reg-1', { id: 'mov-1', number: 1, tseAvailable: true })

  await page.goto(`/sales/invoices/${INVOICE_ID}`)
}

test('WHEN cash is entered in the Kassieren dialog on a phone THEN the change shows and Bezahlt is reachable', async ({ page }, testInfo) => {
  await openInvoice(page, [])
  await new InvoicePaymentPOM(page).step('invoice.takeRegisterPayment').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Bar gegeben').fill('150')

  await expect(dialog.getByText('Rückgeld € 31,00')).toBeVisible()
  const pay = dialog.getByRole('button', { name: 'Bezahlt' })
  await expect(pay).toBeEnabled()
  await pay.scrollIntoViewIfNeeded()
  await expect.poll(async () => Math.round((await pay.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  await expect.poll(() => dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await testInfo.attach('aut-4489-register-payment-dialog-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

test('WHEN Stornieren is chosen for a receipt on a phone THEN the dialog asks for the reason', async ({ page }, testInfo) => {
  await openInvoice(page, [
    {
      id: 'mov-1',
      number: 7,
      registerName: 'Theke',
      state: 'SIGNED',
      createdAt: '2026-09-21T10:00:00.000Z',
      invoices: [{ invoiceId: INVOICE_ID, invoiceNumber: 'RE-2026-0012', amount: '50.00' }],
      total: '50.00',
      cash: '50.00',
      card: '0.00',
      change: null,
      qrCodeData: 'QR',
      testEnvironment: false,
      isCorrection: false,
      corrected: false,
      receiptOffered: true,
      printed: true,
    },
  ])

  await new InvoicePaymentPOM(page).step('invoice.correctRegisterPayment').click()
  const dialog = page.getByRole('dialog')

  await expect(dialog.getByLabel('Grund')).toBeVisible()
  await expect.poll(() => dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await testInfo.attach('aut-4489-register-correct-dialog-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})
