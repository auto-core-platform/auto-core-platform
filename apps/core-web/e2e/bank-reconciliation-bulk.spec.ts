import { expect, test, type Page, type TestInfo } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

const fin = deFinance.bankReconciliation
const BASE = '/api/bank-reconciliation/transactions'

const PAYMENTS = [
  { id: 'tx-b-1', name: 'Anna Huber', amount: '120.00', quality: 'UNAMBIGUOUS', invoice: 'RE-2026-0101' },
  { id: 'tx-b-2', name: 'Bernd Maier', amount: '240.00', quality: 'UNAMBIGUOUS', invoice: 'RE-2026-0102' },
  { id: 'tx-b-3', name: 'Carla Wolf', amount: '360.00', quality: 'UNAMBIGUOUS', invoice: 'RE-2026-0103' },
  { id: 'tx-b-4', name: 'Dora Berger', amount: '75.50', quality: 'REVIEW', invoice: null },
  { id: 'tx-b-5', name: 'Emil Fuchs', amount: '9.99', quality: 'NONE', invoice: null },
] as const

const rows = PAYMENTS.map((payment) =>
  bankTransaction({
    id: payment.id,
    remitter_name: payment.name,
    amount: payment.amount,
    unallocated_amount: payment.amount,
    reference_text: payment.invoice ?? 'Zahlung',
    bank_ref: `REF-${payment.id}`,
  }),
)

const overview = PAYMENTS.map((payment) => ({
  transactionId: payment.id,
  version: 1,
  quality: payment.quality,
  bookingDate: '2026-11-10',
  remitterName: payment.name,
  referenceText: payment.invoice ?? 'Zahlung',
  isCredit: true,
  amount: payment.amount,
  match: payment.invoice
    ? { invoiceId: `inv-${payment.id}`, invoiceNumber: payment.invoice, customerName: payment.name, outstandingAmount: payment.amount }
    : null,
}))

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

/** Stateful mock: confirmed rows leave the overview and the list; `tx-b-2` is refused. */
async function open(page: Page) {
  const confirms: { id: string; body: unknown }[] = []
  const undos: string[] = []
  const booked = new Set<string>()
  await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
  await mockBankReconciliationApis(page, {
    transaction: rows[0],
    suggestions: [],
    summaryFor: () => ({ unmatchedCount: rows.length - booked.size, unmatchedOpenAmount: '805.49' }),
  })
  await page.route(AutoCorePage.apiRouteMatcher(BASE), (route) => {
    const match = new URL(route.request().url()).searchParams.get('match')
    const ids = overview.filter((item) => !match || item.quality === match).map((item) => item.transactionId)
    const data = rows.filter((row) => ids.includes(row.id as never) && !booked.has(row.id as string))
    return route.fulfill(json({ data, meta: { nextCursor: null, hasNextPage: false } }))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`${BASE}/match-overview`), (route) =>
    route.fulfill(json({ data: overview.filter((item) => !booked.has(item.transactionId)) })),
  )
  await page.route(/\/api\/bank-reconciliation\/transactions\/[^/]+\/suggestions$/, (route) =>
    route.fulfill(json({ data: [], referencedInvoices: [], recordedTransfers: [] })),
  )
  await page.route(/\/api\/bank-reconciliation\/transactions\/[^/]+\/(confirm|undo)$/, (route) => {
    const [id, action] = new URL(route.request().url()).pathname.split('/').slice(-2)
    if (action === 'undo') {
      undos.push(id)
      booked.delete(id)
      return route.fulfill(json({ id, status: 'UNMATCHED', version: 3, unallocatedAmount: '0.00', allocations: [] }))
    }
    confirms.push({ id, body: route.request().postDataJSON() })
    if (id === 'tx-b-2') {
      return route.fulfill(json({ code: 'BANK_INVOICE_NOT_OPEN', message: 'Invoice not open.', invoiceStatus: 'PAID' }, 409))
    }
    booked.add(id)
    return route.fulfill(json({ id, status: 'MATCHED', version: 2, unallocatedAmount: '0.00', allocations: [] }))
  })
  await page.goto('/finance/bank-reconciliation')
  return { confirms, undos }
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

const review = (page: Page) => page.locator('[data-action-id="bankTransaction.reviewMatches"]')
const book = (page: Page) => page.locator('[data-action-id="bankTransaction.bookMatches"]')

for (const width of [375, 1280]) {
  test.describe(`Bank reconciliation unambiguous matches, ${width}px (AUT-2924)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('list shows the match quality and filters by it', async ({ page }, testInfo) => {
      const errors = watchBankErrors(page)
      await open(page)
      await expect(page.getByTestId('bank-bulk-summary')).toContainText('3 von 5 eindeutig')
      await expect(page.locator('[data-match-quality="UNAMBIGUOUS"]')).toHaveCount(3)
      await expect(page.locator('[data-match-quality="REVIEW"]')).toHaveCount(1)
      await expect(page.locator('[data-match-quality="NONE"]')).toHaveCount(1)
      await page.getByRole('option').last().scrollIntoViewIfNeeded()
      await attach(testInfo, `bank-match-list-symbols-de-${width}`, page)

      await page.getByRole('button', { name: fin.match.NONE, exact: true }).click()
      await expect(page.getByRole('option')).toHaveCount(1)
      await expect(page.getByRole('option')).toContainText('Emil Fuchs')
      await page.getByRole('option').scrollIntoViewIfNeeded()
      await attach(testInfo, `bank-match-filter-none-de-${width}`, page)
      expect(errors).toEqual([])
    })

    test('overview first, one deselected, per-row result and joint undo', async ({ page }, testInfo) => {
      const errors = watchBankErrors(page, (url, status) => status === 409 && url.includes('tx-b-2'))
      const calls = await open(page)
      await review(page).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('checkbox')).toHaveCount(3)
      await expect(dialog).toContainText('RE-2026-0101')
      await expect(dialog).toContainText('Anna Huber')
      await attach(testInfo, `bank-bulk-review-de-${width}`, page)
      expect(calls.confirms).toHaveLength(0)

      await dialog.getByRole('checkbox', { name: /RE-2026-0103/ }).uncheck()
      await expect(book(page)).toHaveText('2 buchen')
      await book(page).click()
      await expect(dialog.locator('[data-bulk-result="booked"]')).toHaveCount(1)
      await expect(dialog.locator('[data-bulk-result="failed"]')).toContainText('Rechnung ist nicht offen')
      expect(calls.confirms.map(({ id }) => id)).toEqual(['tx-b-1', 'tx-b-2'])
      expect(calls.confirms[0].body).toEqual({
        expectedVersion: 1,
        allocations: [{ invoiceId: 'inv-tx-b-1', amount: '120.00' }],
        source: 'RULES',
      })
      await attach(testInfo, `bank-bulk-result-partial-failure-de-${width}`, page)

      await dialog.getByRole('button', { name: fin.bulk.close }).first().click()
      const notice = page.getByTestId('bank-batch-notice')
      await expect(notice).toContainText('1 Zahlung gesammelt gebucht')
      await attach(testInfo, `bank-bulk-batch-notice-de-${width}`, page)
      await notice.getByRole('button', { name: fin.bulk.undoAll }).click()
      await expect(dialog.locator('[data-bulk-result="undone"]')).toHaveCount(1)
      expect(calls.undos).toEqual(['tx-b-1'])
      await attach(testInfo, `bank-bulk-undone-de-${width}`, page)
      expect(errors).toEqual([])
    })

    test('no selection disables booking and says why', async ({ page }, testInfo) => {
      const errors = watchBankErrors(page)
      const calls = await open(page)
      await review(page).click()
      for (const box of await page.getByRole('dialog').getByRole('checkbox').all()) await box.uncheck()
      await expect(book(page)).toBeDisabled()
      await expect(page.getByTestId('disabled-reason')).toHaveText(fin.bulk.noneSelected)
      expect(calls.confirms).toHaveLength(0)
      await attach(testInfo, `bank-bulk-none-selected-de-${width}`, page)
      expect(errors).toEqual([])
    })
  })
}
