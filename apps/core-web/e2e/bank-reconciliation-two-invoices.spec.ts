import { expect, test, type Page } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { bankSuggestion, bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

const fin = deFinance.bankReconciliation

async function open(
  page: Page,
  referenceText: string,
  onConfirm?: (url: string, body: unknown) => void,
  suggestedNamed = true,
) {
  await page.addInitScript(() => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
  })
  await mockBankReconciliationApis(page, {
    transaction: bankTransaction({
      id: 'tx-two-1',
      amount: '1689.60',
      reference_text: referenceText,
      bank_ref: 'REF-TWO-1',
    }),
    suggestions: [
      {
        ...bankSuggestion('inv-21', 'RE-2026-0021', '1689.60'),
        // The backend only sets INVOICE_NO_IN_REFERENCE when the suggested invoice is named.
        reasons: suggestedNamed
          ? [{ code: 'INVOICE_NO_IN_REFERENCE', value: 'RE-2026-0021' }]
          : [
              { code: 'AMOUNT_EXACT', value: '1689.60' },
              { code: 'NAME_SIMILAR', value: 'Max Mustermann' },
            ],
      },
    ],
    onConfirm,
  })
  await page.goto('/finance/bank-reconciliation')
}

test.describe('Bank reconciliation reference naming two invoices (AUT-2303)', () => {
  test('suggested invoice named next to another is best match without warning and Enter confirms', async ({
    page,
  }, testInfo) => {
    const errors = watchBankErrors(page)
    const confirms: unknown[] = []
    await open(page, 'RE-2026-0048 und RE-2026-0021', (_url, body) => confirms.push(body))
    await expect(page.getByText(fin.topSuggestionBadge)).toBeVisible()
    await expect(page.getByText(/Verwendungszweck nennt/)).toHaveCount(0)
    await expect(page.getByText(fin.confidence.weak)).toHaveCount(0)
    await testInfo.attach('two-invoices-own-named-best-match-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    await page.keyboard.press('Enter')
    await expect.poll(() => confirms.length).toBe(1)
    expect(JSON.stringify(confirms[0])).toContain('inv-21')
    expect(errors).toEqual([])
  })

  test('reference naming only other invoices keeps the weak warning', async ({ page }, testInfo) => {
    const errors = watchBankErrors(page)
    await open(page, 'RE-2026-0048 und RE-2026-0049', undefined, false)
    await expect(page.getByText(fin.confidence.weak)).toBeVisible()
    await expect(page.locator('[data-reference-conflict]')).toContainText('RE-2026-0048')
    await testInfo.attach('two-invoices-only-others-weak-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})
