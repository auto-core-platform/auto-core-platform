import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockCreditNote, createMockCustomerDetailResponse, createMockInvoiceCreditContext } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

/** AUT-1349: a credit note on a paid invoice shows the customer credit on invoice, credit note and customer. */
const INVOICE_ID = 'inv-credit-1'
const CREDIT_NOTE_ID = 'cn-credit-1'
const CUSTOMER_ID = 'cust-credit-1'
const CREDIT_LABEL = deFinance.customerCredit.label

const paidInvoice = {
  id: INVOICE_ID,
  status: 'PAID',
  invoice_number: 'RE-2026-0005',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '134.50',
  total_tax: '26.90',
  total_gross: '161.40',
  paid_amount: '161.40',
  outstanding_amount: '0.00',
  tax_mode: 'STANDARD',
  workshop_order_id: null,
  sales_order_id: 'so-credit-1',
  customer: { id: CUSTOMER_ID, type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: 'jane@example.com', phone: null },
  items: [],
}

function collectFlowErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) errors.push(`http ${response.status()}: ${response.url()}`)
  })
  return errors
}

async function mockApis(page: Page, invoice: Record<string, unknown>) {
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: invoice }))
  // AUT-1598: the origin order row reads the order number of the linked order.
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-credit-1'), (route) =>
    route.fulfill({ json: { id: 'so-credit-1', order_number: 'SO-2026-0043', status: 'CONFIRMED', items: [] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/settlement`), (route) =>
    route.fulfill({ json: { invoiceId: INVOICE_ID, invoiceStatus: 'PAID', rksvMode: 'REQUIRED_EXTERNAL_KASSE', outstanding: '0.00', payment: null } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
    route.fulfill({ json: createMockInvoiceCreditContext() }),
  )
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Customer credit at ${viewport.width}px (AUT-1349)`, () => {
    test.use({ viewport })

    test('WHEN a credited paid invoice opens THEN it shows 161,40 € customer credit with the refund hint', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await mockApis(page, { ...paidInvoice, customer_credit_amount: '161.40' })
      await page.goto(`/sales/invoices/${INVOICE_ID}`)

      const notice = page.getByTestId('customer-credit-notice')
      await expect(notice).toContainText(CREDIT_LABEL)
      await expect(notice).toContainText('161,40')
      await notice.getByRole('button', { name: deFinance.customerCredit.noteLabel }).click()
      await expect(page.getByText(deFinance.customerCredit.note).last()).toBeVisible()
      await expectNoPageScroll(page)
      expect(errors).toEqual([])
      await testInfo.attach(`aut-1349-invoice-credit-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the invoice has no credit THEN no customer credit is shown', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await mockApis(page, { ...paidInvoice, customer_credit_amount: '0.00' })
      await page.goto(`/sales/invoices/${INVOICE_ID}`)

      await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0005' })).toBeVisible()
      await expect(page.getByTestId('customer-credit-notice')).toHaveCount(0)
      expect(errors).toEqual([])
      await testInfo.attach(`aut-1349-invoice-no-credit-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the credit note detail opens THEN it shows the customer credit of the original invoice', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await mockApis(page, { ...paidInvoice, customer_credit_amount: '161.40' })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
        route.fulfill({
          json: createMockCreditNote({ id: CREDIT_NOTE_ID, originalInvoiceId: INVOICE_ID, status: 'FINALIZED', creditNumber: 'CN-2026-0003', totalGross: '161.40' }),
        }),
      )
      await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`)

      const notice = page.getByTestId('customer-credit-notice')
      await expect(notice).toContainText('161,40')
      await expectNoPageScroll(page)
      expect(errors).toEqual([])
      await testInfo.attach(`aut-1349-credit-note-credit-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    for (const withCredit of [true, false]) {
      test(`WHEN the customer ${withCredit ? 'has' : 'has no'} credit THEN the customer file ${withCredit ? 'shows it' : 'shows nothing'}`, async ({ page }, testInfo) => {
        const errors = collectFlowErrors(page)
        await mockScopeContextHandshake(page)
        for (const path of ['/api/me/sites', '/api/saved-views']) {
          await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
        }
        await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) => route.fulfill({ json: [] }))
        await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/(activity|notes)`)), (route) =>
          route.fulfill({ json: { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } } }),
        )
        await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/summary'), (route) =>
          route.fulfill({
            json: {
              referenceDate: '2026-12-08',
              totalOutstanding: '0.00',
              totalOverdue: '0.00',
              invoiceCount: 0,
              nonEurInvoiceCount: 0,
              buckets: [],
              ...(withCredit ? { customerCredit: '161.40' } : {}),
            },
          }),
        )
        await page.route(AutoCorePage.apiRouteMatcher(`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`), (route) =>
          route.fulfill({ json: { itemCount: 0, totalOutstanding: '0.00' } }),
        )
        await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
          route.fulfill({ json: createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Doe' }) }),
        )
        await page.goto(`/customers/${CUSTOMER_ID}`)

        await expect(page.getByRole('heading', { name: 'Jane Doe' })).toBeVisible()
        if (withCredit) {
          await expect(page.getByTestId('customer-credit-notice')).toContainText('161,40')
        } else {
          await expect(page.getByTestId('customer-credit-notice')).toHaveCount(0)
        }
        await expectNoPageScroll(page)
        expect(errors).toEqual([])
        await testInfo.attach(`aut-1349-customer-${withCredit ? 'credit' : 'no-credit'}-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }
  })
}
