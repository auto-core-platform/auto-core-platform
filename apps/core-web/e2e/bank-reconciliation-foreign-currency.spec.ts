import { expect, test } from './fixtures/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

const DE = deFinance.bankReconciliation

const CHF_TX = bankTransaction({
  id: 'tx-chf-1',
  amount: '500.00',
  currency: 'CHF',
  non_eur: true,
  remitter_name: 'Schweizer Kunde AG',
  reference_text: 'RE-2026-0049',
  bank_ref: 'REF-CHF-1',
  allocated_amount: '0.00',
  unallocated_amount: '500.00',
})

// Texts, languages, dialogs and the Euro case are component tests: BankReconciliationForeignCurrency.test.tsx.
test.describe('Bank reconciliation foreign currency (AUT-2920)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('the detail sheet shows CHF and the reason at 375px (de)', async ({ page }, testInfo) => {
    const errors = watchBankErrors(page)
    await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
    await mockBankReconciliationApis(page, { transaction: CHF_TX, suggestions: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/summary'), (route) =>
      route.fulfill({
        json: {
          unmatchedCount: 8,
          unmatchedOpenAmount: '1250.50',
          unmatchedForeignCount: 1,
          matchedCount: 0,
          ignoredCount: 0,
          followUpCount: 0,
        },
      }),
    )
    await page.goto('/finance/bank-reconciliation')
    await expect(page.getByTestId('bank-open-summary')).toContainText(/Offen: 7 Umsätze · .*\+ 1 in Fremdwährung/)

    await page.getByRole('option').first().click()
    const sheet = page.getByTestId('bank-detail-sheet')
    await expect(sheet).toContainText(/CHF\s*500,00/)
    await expect(sheet.getByTestId('bank-foreign-currency')).toContainText(DE.foreignCurrency.nextStep)
    const ignore = sheet.getByRole('button', { name: DE.actions.ignore })
    await expect(ignore).toBeInViewport({ ratio: 1 })
    await expect.poll(async () => Math.round((await ignore.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('foreign-currency-detail-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})
