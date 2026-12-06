import { expect, test, type Page } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { bankTransaction, mockBankReconciliationApis } from './pom/bank-reconciliation-mocks'

const TX = bankTransaction({
  id: 'tx-weak-1',
  amount: '400.00',
  remitter_name: 'Andrea Steiner',
  reference_text: 'RE-2026-0009 Anzahlung',
  bank_ref: 'REF-WEAK-1',
})

const WEAK_SUGGESTION = {
  invoiceId: 'inv-10',
  invoiceNumber: 'RE-2026-0010',
  outstandingAmount: '19900.00',
  suggestedAmount: '400.00',
  remainingInvoiceAmount: '19500.00',
  unallocatedTransferAmount: '0.00',
  score: 5,
  reasons: [{ code: 'NAME_SIMILAR', value: 'Andrea Steiner' }],
}

// UI smoke runs without a backend, so unmocked app-shell endpoints answer 502. Only the
// bank reconciliation API, uncaught page errors and app console errors count here.
function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(message.text())
    }
  })
  page.on('requestfailed', (request) => {
    if (request.url().includes('/api/bank-reconciliation')) errors.push(`failed ${request.url()}`)
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/bank-reconciliation') && response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`)
    }
  })
  return errors
}

test.describe('Bank reconciliation weak suggestions (AUT-1316)', () => {
  test('Enter does not confirm a weak suggestion; explicit pick then Enter does', async ({ page }, testInfo) => {
    const confirmCalls: string[] = []
    const errors = watchErrors(page)
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })
    await mockBankReconciliationApis(page, {
      transaction: TX,
      suggestions: [WEAK_SUGGESTION],
      onConfirm: (url) => confirmCalls.push(url),
    })

    await page.goto('/finance/bank-reconciliation')
    await expect(page.getByText('RE-2026-0010').first()).toBeVisible()
    await expect(page.getByText(deFinance.bankReconciliation.confidence.weak)).toBeVisible()
    await expect(page.getByText(deFinance.bankReconciliation.topSuggestionBadge)).toHaveCount(0)
    await expect(page.getByRole('status').filter({ hasText: 'RE-2026-0009' })).toBeVisible()

    await page.keyboard.press('Enter')
    const hint = page.getByText(deFinance.bankReconciliation.weakNeedsSelection)
    await expect(hint).toBeVisible()
    await page.waitForTimeout(600)
    expect(confirmCalls).toHaveLength(0)
    await testInfo.attach('weak-suggestion-enter-blocked-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await testInfo.attach('weak-suggestion-enter-blocked-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.keyboard.press('1')
    await page.keyboard.press('Enter')
    await expect.poll(() => confirmCalls.length).toBe(1)
    expect(errors).toEqual([])
  })
})
