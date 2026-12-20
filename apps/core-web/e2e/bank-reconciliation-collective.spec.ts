import { expect, test } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import { bankSuggestion, bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

// AUT-2911: a collective booking whose payments cannot be split stays one row with a localized hint.
for (const [locale, fin] of [
  ['de', deFinance.bankReconciliation],
  ['en', enFinance.bankReconciliation],
] as const) {
  test(`collective booking row shows the ${locale} hint, both names and both purposes`, async ({ page }, testInfo) => {
    const errors = watchBankErrors(page)
    await page.addInitScript((lng) => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
      window.localStorage.setItem('acp:ui-language', lng)
    }, locale)
    await mockBankReconciliationApis(page, {
      transaction: bankTransaction({
        id: 'tx-collective-1',
        amount: '5000.00',
        remitter_name: 'Johanna Huber / Markus Gruber',
        reference_text: 'RE-2026-0034 / RE-2026-0036',
        collective_count: 2,
        bank_ref: 'SAMMEL-1',
      }),
      suggestions: [bankSuggestion('inv-34', 'RE-2026-0034', '2780.16')],
    })
    await page.goto('/finance/bank-reconciliation')
    const hint = fin.collectiveBooking.replace('{{n}}', '2')
    await expect(page.getByTestId('bank-collective-hint')).toHaveText(hint)
    await expect(page.getByText('Johanna Huber / Markus Gruber').first()).toBeVisible()
    await expect(page.getByText('RE-2026-0034 / RE-2026-0036').first()).toBeVisible()
    await testInfo.attach(`collective-booking-hint-${locale}-1280`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
}
