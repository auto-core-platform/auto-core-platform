import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockCreditNote, createMockInvoiceCreditContext } from './utils/mock-factories';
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

    test('WHEN the credit note dialog opens for a paid invoice THEN a short hint says the credit raises the customer credit', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await mockApis(page, { ...paidInvoice, customer_credit_amount: '0.00' })
      await page.goto(`/sales/invoices/${INVOICE_ID}?action=invoice.createCreditNote`)

      const dialog = page.getByRole('dialog')
      const hint = dialog.getByTestId('credit-note-balance-hint')
      await expect(hint).toHaveText(deFinance.creditNotes.createDialog.balanceHint.paid)
      await hint.scrollIntoViewIfNeeded()
      expect(errors).toEqual([])
      await testInfo.attach(`aut-2660-credit-dialog-hint-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the credit note dialog opens for an unpaid invoice THEN no balance hint shows', async ({ page }, testInfo) => {
      await mockApis(page, { ...paidInvoice, status: 'ISSUED', paid_amount: '0.00', outstanding_amount: '161.40', customer_credit_amount: '0.00' })
      await page.goto(`/sales/invoices/${INVOICE_ID}?action=invoice.createCreditNote`)

      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('credit-note-preview-gross')).toBeVisible()
      await expect(dialog.getByTestId('credit-note-balance-hint')).toHaveCount(0)
      await testInfo.attach(`aut-2660-credit-dialog-no-hint-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the credit note shows Guthaben and Rest THEN both carry an explanation', async ({ page }, testInfo) => {
      await mockApis(page, { ...paidInvoice, customer_credit_amount: '82.00' })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${CREDIT_NOTE_ID}`), (route) =>
        route.fulfill({
          json: createMockCreditNote({ id: CREDIT_NOTE_ID, originalInvoiceId: INVOICE_ID, status: 'FINALIZED', creditNumber: 'CN-2026-0006', totalGross: '120.00' }),
        }),
      )
      await page.goto(`/finance/credit-notes/${CREDIT_NOTE_ID}`)

      const notice = page.getByTestId('customer-credit-notice')
      await expect(notice).toContainText('82,00')
      await notice.getByRole('button', { name: deFinance.customerCredit.noteLabel }).click()
      await expect(page.getByText(deFinance.customerCredit.note).last()).toBeVisible()
      await testInfo.attach(`aut-2660-credit-note-guthaben-hint-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.keyboard.press('Escape')
      const restHint = page.getByTestId('credit-note-remaining-hint')
      await restHint.scrollIntoViewIfNeeded()
      await restHint.click()
      await expect(page.getByText(deFinance.creditNotes.detail.remainingHint).last()).toBeVisible()
      await testInfo.attach(`aut-2660-credit-note-rest-hint-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
