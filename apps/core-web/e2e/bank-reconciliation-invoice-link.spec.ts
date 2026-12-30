import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

/** AUT-2931: from an invoice to its bank transaction and back, without retyping the number. */
const INVOICE_ID = 'inv-2931'
const BANK_PATH = '/finance/bank-reconciliation'

const matched = bankTransaction({
  id: 'tx-matched',
  status: 'MATCHED',
  remitter_name: 'Johanna Huber',
  reference_text: 'Rechnung 76',
  bank_ref: 'A02',
  amount: '156.80',
  allocated_amount: '120.00',
  unallocated_amount: '36.80',
  allocations: [
    {
      id: 'alloc-1',
      invoice_id: INVOICE_ID,
      invoice_number: 'RE-2026-0076',
      customer_name: 'Johanna Huber',
      amount: '120.00',
      recorded_transfer: false,
    },
  ],
})

const openTransfer = bankTransaction({
  id: 'tx-open',
  remitter_name: 'Johanna Huber',
  reference_text: 'Rechnung 76',
  amount: '120.00',
  allocated_amount: '0.00',
  unallocated_amount: '120.00',
})

async function mockBank(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
  await mockBankReconciliationApis(page, { transaction: matched as { id: string }, suggestions: [] })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${openTransfer.id}/suggestions`), (route) =>
    route.fulfill({ json: { data: [], referencedInvoices: [], recordedTransfers: [] } }),
  )
  const listRequests: URLSearchParams[] = []
  // Filters like the API does: tab, deep link and the search over the allocated invoice.
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), (route) => {
    const params = new URL(route.request().url()).searchParams
    listRequests.push(params)
    const status = params.get('status') ?? 'UNMATCHED'
    const id = params.get('transaction_id')
    const q = params.get('q')
    const data = (status === 'MATCHED' ? [matched] : status === 'UNMATCHED' ? [openTransfer] : []).filter(
      (row) =>
        (!id || row.id === id) &&
        (!q || ['RE-2026-0076', '120,00'].includes(q) || String(row.remitter_name).includes(q)),
    )
    return route.fulfill({ json: { data, meta: { nextCursor: null, hasNextPage: false } } })
  })
  return listRequests
}

async function mockInvoice(page: Page, status: 'ISSUED' | 'PAID') {
  const json = (path: string, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }))
  await json(`/api/sales/invoices/${INVOICE_ID}`, {
    id: INVOICE_ID,
    status,
    invoice_number: 'RE-2026-0076',
    date: '2026-09-21T00:00:00.000Z',
    due_date: '2026-10-05T00:00:00.000Z',
    total_net: '100.00',
    total_tax: '20.00',
    total_gross: '120.00',
    tax_mode: 'STANDARD',
    workshop_order_id: null,
    customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Johanna', last_name: 'Huber', company_name: null },
    items: [],
  })
  await json(`/api/invoices/${INVOICE_ID}/settlement`, {
    invoiceId: INVOICE_ID,
    invoiceStatus: status,
    rksvMode: 'OFF',
    payment: null,
    outstanding: status === 'PAID' ? '0.00' : '120.00',
    ...(status === 'PAID'
      ? {
          bankPayments: [
            {
              id: 'pay-1',
              method: 'BANK_TRANSFER',
              status: 'SETTLED',
              amount: '120.00',
              currency: 'EUR',
              bookingDate: '2026-11-10',
              reference: 'A02',
              bankTransactionId: matched.id,
              bankTransactionStatus: 'MATCHED',
            },
          ],
        }
      : {}),
  })
  await json(`/api/invoices/${INVOICE_ID}/credit-notes`, {
    originalInvoiceId: INVOICE_ID,
    coverageStatus: 'NONE',
    creditedGross: '0.00',
    remainingGross: '120.00',
    creditNotes: [],
  })
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

const row = (page: Page) => page.getByRole('option', { name: /Johanna Huber/ })
const search = (page: Page) => page.getByRole('searchbox', { name: 'Umsätze durchsuchen' })

test.describe('Invoice and bank transaction are linked (AUT-2931)', () => {
  test('searching the invoice number finds the matched transaction', async ({ page }, testInfo) => {
    const problems = watchBankErrors(page)
    await mockBank(page)
    await page.goto(`${BANK_PATH}?status=MATCHED`)
    await search(page).fill('RE-2026-0076')
    await expect(page).toHaveURL(/q=RE-2026-0076/)
    await expect(row(page)).toBeVisible()
    await attach(page, testInfo, 'aut-2931-search-invoice-number-de-1280')
    expect(problems).toEqual([])
  })

  for (const width of [1280, 375]) {
    test(`the payment on the invoice opens its transaction on the matched tab at ${width}px`, async ({ page }, testInfo) => {
      const problems = watchBankErrors(page)
      await page.setViewportSize({ width, height: 812 })
      const listRequests = await mockBank(page)
      await mockInvoice(page, 'PAID')
      await page.goto(`/sales/invoices/${INVOICE_ID}`)

      const link = page.getByTestId('invoice-payment-row').getByRole('link', { name: 'Bankabgleich' })
      await expect(link).toBeVisible()
      // 44px for a finger, less for a mouse at the desk.
      if (width === 375) await expect.poll(async () => Math.round((await link.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await link.click()

      await expect(page).toHaveURL(/status=MATCHED&tx=tx-matched/)
      // Below `lg` the detail is a sheet; the deep link opens it without a further tap.
      if (width < 1024) await expect(page.getByTestId('bank-detail-sheet')).toBeVisible()
      else await expect(page.getByRole('tab', { name: /Zugeordnet/ })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByText('RE-2026-0076').first()).toBeVisible()
      expect(listRequests.at(-1)?.get('transaction_id')).toBe('tx-matched')
      await attach(page, testInfo, `aut-2931-payment-link-opens-transaction-de-${width}`)
      expect(problems).toEqual([])
    })

    test(`"Über Bankabgleich verbuchen" opens the open transactions of that amount at ${width}px`, async ({ page }, testInfo) => {
      const problems = watchBankErrors(page)
      await page.setViewportSize({ width, height: 812 })
      // ACCOUNTING may not record a cash or card payment, so the invoice offers the bank reconciliation.
      await page.addInitScript(() => {
        window.localStorage.setItem('e2e-active-role', 'ACCOUNTING')
        window.localStorage.setItem(
          'e2e-permissions-override',
          JSON.stringify(['invoice.read', 'invoice.settlement.read', 'invoice.issue', 'customer.read', 'bank_reconciliation.read']),
        )
      })
      const listRequests = await mockBank(page)
      await mockInvoice(page, 'ISSUED')
      await page.goto(`/sales/invoices/${INVOICE_ID}`)
      await page.getByRole('link', { name: 'Über Bankabgleich verbuchen' }).click()

      await expect(search(page)).toHaveValue('120,00')
      await expect(row(page)).toBeVisible()
      expect(listRequests.at(-1)?.get('q')).toBe('120,00')
      await attach(page, testInfo, `aut-2931-record-link-filtered-de-${width}`)
      expect(problems).toEqual([])
    })
  }

  test('a linked transaction that is gone shows the empty state, and reset shows the list again', async ({ page }, testInfo) => {
    const problems = watchBankErrors(page)
    await mockBank(page)
    await page.goto(`${BANK_PATH}?status=MATCHED&tx=gone`)
    await expect(page.getByText('Keine Treffer')).toBeVisible()
    await attach(page, testInfo, 'aut-2931-linked-transaction-gone-de-1280')

    await page.getByRole('button', { name: 'Filter zurücksetzen' }).click()
    await expect(page).not.toHaveURL(/tx=/)
    await expect(row(page)).toBeVisible()
    expect(problems).toEqual([])
  })
})
