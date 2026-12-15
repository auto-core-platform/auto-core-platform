import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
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
async function openInvoice(page: Page, role: 'ACCOUNTING' | 'SALES' | 'ADMIN', permissions: string[], width = 1280, rksvMode = 'REQUIRED_EXTERNAL_KASSE', payment: unknown = null) {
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
    ([r, p]) => {
      window.localStorage.setItem('e2e-active-role', r as string)
      window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p))
    },
    [role, permissions] as const,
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
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, invoice)
  // outstanding differs from total_gross, so a visible "80,00" can only come from the settlement response.
  await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
    invoiceId: INVOICE_ID,
    invoiceStatus: 'ISSUED',
    rksvMode,
    outstanding: payment ? '0.00' : '80.00',
    payment,
  })
  await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
    originalInvoiceId: INVOICE_ID,
    coverageStatus: 'NONE',
    creditedGross: '0.00',
    remainingGross: '120.00',
    creditNotes: [],
  })

  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0004' })).toBeVisible()
  return { errors, settlementRequests }
}

test.describe('Invoice settlement as ACCOUNTING (AUT-1603)', () => {
  test('WHEN ACCOUNTING opens an invoice THEN the Zahlungsstand shows from the settlement and no request fails', async ({ page }, testInfo) => {
    const { errors, settlementRequests } = await openInvoice(page, 'ACCOUNTING', ['invoice.read', 'invoice.settlement.read', 'customer.read', 'credit_note.read'])
    await expect(page.getByText('Abrechnung', { exact: true })).toBeVisible()
    await expect(page.getByText('Offen: € 80,00')).toBeVisible()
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
      await expect(page.getByText('Offen: € 80,00')).toHaveCount(0)
      await expect(page.getByText('Zahlung durch Kassa/Admin')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Abrechnung erfassen' })).toHaveCount(0)
      expect(errors, 'console errors and failed API responses').toEqual([])

      await testInfo.attach(`aut-1353-sales-no-settlement-request-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})

test.describe('Fiscal settlement off as ADMIN (AUT-1601)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN an admin opens an issued invoice with rksvMode OFF at ${width}px THEN the notice names the next step and links to the setting`, async ({ page }, testInfo) => {
      const { errors } = await openInvoice(
        page, 'ADMIN',
        rolePermissions.ADMIN,
        width, 'OFF',
      )
      await expect(page.getByText('Zahlung hier nicht erfassbar (Fiskalisierung aus)')).toBeVisible()
      await expect(page.getByText('Über Bankabgleich verbuchen')).toBeVisible()
      const link = page.getByRole('link', { name: 'Fiskalisierung aktivieren' })
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', /legal-entities/)
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await page.waitForLoadState('networkidle')
      expect(errors, 'console errors and failed API responses').toEqual([])

      await testInfo.attach(`aut-1601-fiscal-off-admin-notice-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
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
