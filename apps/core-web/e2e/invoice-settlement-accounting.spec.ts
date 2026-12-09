import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'

/** AUT-1603: ACCOUNTING sees the payment state on the invoice detail without 403 or console errors. */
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

test.describe('Invoice settlement as ACCOUNTING (AUT-1603)', () => {
  test('WHEN ACCOUNTING opens an invoice THEN the Zahlungsstand shows and no request fails', async ({ page }, testInfo) => {
    const errors: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`)
    })
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 400) {
        errors.push(`http ${response.status()}: ${response.url()}`)
      }
    })

    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
    await mockJson(page, '/api/auth/session', {
      userId: 'user-acct',
      email: 'acct@example.com',
      tenantId: 'tenant-1',
      activeRole: 'ACCOUNTING',
      activeSiteId: 'site-1',
      defaultLocale: 'de',
      preferredLocale: null,
      customFieldsEnabled: false,
      memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: 'ACCOUNTING' }],
    })
    await mockScopeContextHandshake(page)
    await mockJson(page, '/api/me/sites', [])
    await mockJson(page, '/api/saved-views', [])
    await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, invoice)
    await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
      invoiceId: INVOICE_ID,
      invoiceStatus: 'ISSUED',
      rksvMode: 'REQUIRED_EXTERNAL_KASSE',
      outstanding: '120.00',
      payment: null,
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
    await expect(page.getByText('Abrechnung', { exact: true })).toBeVisible()
    await expect(page.getByText(/Offen:/)).toBeVisible()
    await page.waitForLoadState('networkidle')

    expect(errors, 'console errors and failed API responses').toEqual([])

    await testInfo.attach('invoice-settlement-accounting-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
