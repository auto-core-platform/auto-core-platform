import { expect, test, type Page } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import { bankSuggestion, bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

// AUT-2916: one payment for four invoices, all named in the reference.
const NUMBERS = ['RE-2026-0032', 'RE-2026-0033', 'RE-2026-0050', 'RE-2026-0051']
const AMOUNTS = ['2346.24', '2346.24', '2346.24', '2346.24']
const SUGGESTIONS = NUMBERS.map((number, index) => bankSuggestion(`inv-${index}`, number, AMOUNTS[index], 60))

async function open(page: Page, amount: string, locale: string, onConfirm?: (body: unknown) => void) {
  await page.addInitScript((lng) => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    window.localStorage.setItem('acp:ui-language', lng)
  }, locale)
  await mockBankReconciliationApis(page, {
    transaction: bankTransaction({
      id: 'tx-four-1',
      amount,
      remitter_name: 'Leitner Bau GmbH',
      reference_text: NUMBERS.join(', '),
      bank_ref: 'REF-FOUR-1',
    }),
    suggestions: SUGGESTIONS,
    onConfirm: (_url, body) => onConfirm?.(body),
  })
  await page.goto('/finance/bank-reconciliation')
}

for (const [locale, fin] of [
  ['de', deFinance.bankReconciliation],
  ['en', enFinance.bankReconciliation],
] as const) {
  for (const [width, height] of [
    [1280, 1400],
    [375, 812],
  ]) {
    test.describe(`Bank collective payment ${locale} ${width} (AUT-2916)`, () => {
      test.use({ viewport: { width, height } })

      const openDetail = async (page: Page) => {
        if (width < 768) await page.getByRole('option').first().click()
      }

      test('matching sum preselects all four and one confirmation books them', async ({ page }, testInfo) => {
        const errors = watchBankErrors(page)
        const confirms: unknown[] = []
        await open(page, '9384.96', locale, (body) => confirms.push(body))
        await openDetail(page)
        await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(4)
        await expect(page.getByText(fin.combinedBadge)).toHaveCount(4)
        await expect(page.locator('[data-named-difference]')).toHaveCount(0)
        await page.locator('[data-selection-summary]').scrollIntoViewIfNeeded()
        await testInfo.attach(`collective-payment-preselected-${locale}-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
        // Enter is a desktop shortcut; on the phone the same single confirmation is one tap.
        if (width < 768) await page.getByRole('button', { name: fin.actions.confirm }).click()
        else await page.keyboard.press('Enter')
        await expect.poll(() => confirms.length).toBe(1)
        expect(confirms[0]).toMatchObject({
          allocations: NUMBERS.map((_, index) => ({ invoiceId: `inv-${index}`, amount: AMOUNTS[index] })),
        })
        expect(errors).toEqual([])
      })

      test('sum mismatch shows the difference and preselects nothing', async ({ page }, testInfo) => {
        const errors = watchBankErrors(page)
        await open(page, '9000.00', locale)
        await openDetail(page)
        const difference = page.locator('[data-named-difference]')
        await expect(difference).toContainText(/384[.,]96/)
        await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0)
        await difference.scrollIntoViewIfNeeded()
        await testInfo.attach(`collective-payment-difference-${locale}-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
        expect(errors).toEqual([])
      })
    })
  }
}
