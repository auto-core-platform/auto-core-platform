import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
import rolePermissions from '../src/access/role-permissions.generated.json' with { type: 'json' }

/** AUT-2633: payment block only on open invoices, bank link only with bank access, card "Zahlungen". */
const INVOICE_ID = 'inv-pay-1'
const NOT_RECORDABLE = 'Zahlung hier nicht erfassbar (Fiskalisierung aus)'
const BANK_LINK = 'Über Bankabgleich verbuchen'

const invoice = (status: string) => ({
  id: INVOICE_ID,
  status,
  invoice_number: 'RE-2026-0078',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  workshop_order_id: null,
  customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
  items: [],
})

const bankPayment = (id: string, amount: string, bookingDate: string, reference: string, status = 'SETTLED') => ({
  id, method: 'BANK_TRANSFER', status, amount, currency: 'EUR', bookingDate, reference,
})

type Options = {
  role: 'ADMIN' | 'ACCOUNTING' | 'SALES'
  status: string
  outstanding: string
  width?: number
  bankEnabled?: boolean
  bankPayments?: unknown[]
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

async function openInvoice(page: Page, options: Options) {
  const { role, status, outstanding, width = 1280, bankEnabled = true, bankPayments = [] } = options
  const permissions = rolePermissions[role] as string[]
  await page.setViewportSize({ width, height: 900 })
  await page.addInitScript(
    ([r, p, bank]) => {
      window.localStorage.setItem('e2e-active-role', r as string)
      window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p))
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', String(bank))
    },
    [role, permissions, bankEnabled] as const,
  )
  await mockJson(page, '/api/auth/session', {
    userId: 'user-1', email: 'user@example.com', tenantId: 'tenant-1', activeRole: role, activeSiteId: 'site-1',
    defaultLocale: 'de', preferredLocale: null, customFieldsEnabled: false, bankReconciliationEnabled: bankEnabled,
    memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
  })
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, invoice(status))
  await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
    invoiceId: INVOICE_ID, invoiceStatus: status, rksvMode: 'OFF', outstanding, payment: null, bankPayments,
  })
  await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
    originalInvoiceId: INVOICE_ID, coverageStatus: 'NONE', creditedGross: '0.00', remainingGross: '120.00', creditNotes: [],
  })
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0078' })).toBeVisible()
}

const WIDTHS = [1280, 375]

test.describe('Paid invoice shows no payment block (AUT-2633)', () => {
  for (const width of WIDTHS) {
    test(`WHEN a paid invoice is opened at ${width}px THEN no "not recordable" block shows and the card lists the bank payments`, async ({ page }, testInfo) => {
      await openInvoice(page, {
        role: 'ADMIN', status: 'PAID', outstanding: '0.00', width,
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
    await openInvoice(page, {
      role: 'ACCOUNTING', status: 'ISSUED', outstanding: '120.00',
      bankPayments: [bankPayment('b1', '120.00', '2026-12-01', 'BNK-REF-009', 'REVERSED')],
    })
    await expect(page.getByTestId('invoice-payment-row')).toContainText('Storniert')
    await testInfo.attach('aut-2633-reversed-payment-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN an invoice has no bank payments THEN no empty card shows', async ({ page }, testInfo) => {
    await openInvoice(page, { role: 'ADMIN', status: 'PAID', outstanding: '0.00' })
    await expect(page.getByText('Zahlungen', { exact: true })).toHaveCount(0)
    await expect(page.getByTestId('invoice-payment-row')).toHaveCount(0)
    await testInfo.attach('aut-2633-no-payments-no-card-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN a paid and fully credited invoice is opened THEN no payment block shows (open amount 0)', async ({ page }, testInfo) => {
    await openInvoice(page, { role: 'ADMIN', status: 'ISSUED', outstanding: '0.00' })
    await expect(page.getByText(NOT_RECORDABLE)).toHaveCount(0)
    await testInfo.attach('aut-2633-fully-credited-no-block-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  for (const status of ['DRAFT', 'CANCELLED']) {
    test(`WHEN a ${status} invoice is opened THEN no payment block shows`, async ({ page }, testInfo) => {
      await openInvoice(page, { role: 'ADMIN', status, outstanding: '120.00' })
      await expect(page.getByText(NOT_RECORDABLE)).toHaveCount(0)
      await expect(page.getByText(BANK_LINK)).toHaveCount(0)
      await testInfo.attach(`aut-2633-${status.toLowerCase()}-no-block-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})

test.describe('Bank reconciliation link by role (AUT-2633)', () => {
  for (const width of WIDTHS) {
    test(`WHEN ACCOUNTING opens an open issued invoice at ${width}px THEN a link to the bank reconciliation shows`, async ({ page }, testInfo) => {
      await openInvoice(page, { role: 'ACCOUNTING', status: 'ISSUED', outstanding: '120.00', width })
      const link = page.getByRole('link', { name: BANK_LINK })
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', '/finance/bank-reconciliation')
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`aut-2633-accounting-bank-link-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN a service advisor (SALES) opens an open invoice THEN there is no bank link', async ({ page }, testInfo) => {
    await openInvoice(page, { role: 'SALES', status: 'ISSUED', outstanding: '120.00' })
    await expect(page.getByText('Zahlung durch Kassa/Admin')).toBeVisible()
    await expect(page.getByRole('link', { name: BANK_LINK })).toHaveCount(0)
    await expect(page.getByText(BANK_LINK)).toHaveCount(0)
    await testInfo.attach('aut-2633-sales-no-bank-link-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN bank reconciliation is not enabled THEN ACCOUNTING sees no link that would end in "no access"', async ({ page }, testInfo) => {
    await openInvoice(page, { role: 'ACCOUNTING', status: 'ISSUED', outstanding: '120.00', bankEnabled: false })
    await expect(page.getByRole('link', { name: BANK_LINK })).toHaveCount(0)
    await testInfo.attach('aut-2633-bank-disabled-no-link-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
