import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
import { collectFlowErrors } from './helpers/flow-errors'

/** AUT-1353: the invoice detail loads the settlement only for members with invoice.settlement.read. */
const INVOICE_ID = 'inv-1353'

const invoice = {
  id: INVOICE_ID,
  status: 'FINALIZED',
  invoice_number: 'RE-2026-0007',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  workshop_order_id: null,
  sales_order_id: null,
  customer_id: 'cust-1353',
  customer: {
    id: 'cust-1353', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null,
    email: 'jane@example.com', phone: '+43 660 1234567',
  },
  items: [],
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

async function open(page: Page, permissions: string[], width: number) {
  const settlementRequests: string[] = []
  const errors = collectFlowErrors(page)
  page.on('request', (request) => {
    if (request.url().includes(`/api/invoices/${INVOICE_ID}/settlement`)) settlementRequests.push(request.url())
  })
  await page.setViewportSize({ width, height: 812 })
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), permissions)
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, invoice)
  await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
    invoiceId: INVOICE_ID, invoiceStatus: 'FINALIZED', rksvMode: 'OFF', outstanding: '120.00', payment: null,
  })
  await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
    originalInvoiceId: INVOICE_ID, coverageStatus: 'NONE', creditedGross: '0.00', remainingGross: '120.00', creditNotes: [],
  })
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0007' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  return { settlementRequests, errors }
}

test.describe('Invoice detail settlement permission (AUT-1353)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN SALES opens the invoice detail at ${width}px THEN no settlement request is sent and there are no errors`, async ({ page }, testInfo) => {
      const { settlementRequests, errors } = await open(page, ['invoice.read', 'customer.read', 'credit_note.read'], width)
      expect(settlementRequests).toEqual([])
      expect(errors).toEqual([])
      await testInfo.attach(`aut-1353-sales-no-settlement-request-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN ACCOUNTING opens the invoice detail THEN the settlement is still requested', async ({ page }, testInfo) => {
    const { settlementRequests, errors } = await open(
      page,
      ['invoice.read', 'invoice.settlement.read', 'customer.read', 'credit_note.read'],
      1280,
    )
    expect(settlementRequests.length).toBeGreaterThan(0)
    expect(errors).toEqual([])
    await testInfo.attach('aut-1353-accounting-settlement-loaded-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
