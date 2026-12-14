import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

const INVITED_EMAIL = 'testauto@auto.core.at'

const matched = bankTransaction({
  id: 'tx-user-1',
  status: 'MATCHED',
  version: 2,
  amount: '127.40',
  remitter_name: 'Moser Karosserie',
  bank_ref: 'REF-USER-1',
  allocated_amount: '127.40',
  unallocated_amount: '0.00',
  latest_allocation_amount: '127.40',
  latest_allocation_invoice_number: 'RE-2026-0006',
  allocations: [
    {
      id: 'al-1',
      invoice_id: 'inv-1',
      invoice_number: 'RE-2026-0006',
      customer_name: 'Moser Karosserie',
      amount: '127.40',
      // Invited user without first/last name: the API falls back to the e-mail.
      confirmed_by_name: INVITED_EMAIL,
      confirmed_at: '2026-12-09T09:00:00.000Z',
    },
  ],
})

for (const width of [1280, 375]) {
  test(`Zugeordnet shows the e-mail of a user without a name (${width}px)`, async ({ page }, testInfo) => {
    const problems = watchBankErrors(page)
    await page.setViewportSize({ width, height: 812 })
    await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
    await mockBankReconciliationApis(page, {
      transaction: matched,
      suggestions: [],
      transactionsFor: (status) => (status === 'MATCHED' ? [matched] : []),
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/summary'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ unmatchedCount: 0, unmatchedOpenAmount: '0.00', matchedCount: 1, ignoredCount: 0 }),
      }),
    )
    await page.goto('/finance/bank-reconciliation?status=MATCHED')
    if (width < 640) await page.getByRole('option').first().click()
    const line = page.getByText(new RegExp(`Bestätigt von ${INVITED_EMAIL} am `))
    await expect(line).toBeVisible()
    await line.scrollIntoViewIfNeeded()
    await testInfo.attach(`allocation-confirmed-by-email-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })
}
