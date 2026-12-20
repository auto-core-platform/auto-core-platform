import { expect, test, type Locator } from '@playwright/test'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankSuggestion, bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

const TX = bankTransaction({
  id: 'tx-conflict-1',
  amount: '188.00',
  remitter_name: 'Moser Karosserie',
  bank_ref: 'REF-CONFLICT-1',
})
const CONFLICT = { statusCode: 409, code: 'BANK_RECONCILIATION_CONFLICT', message: 'conflict' }

// AUT-2910: person B loses against person A. The toast names the reason and the handled transaction leaves "Offen".
async function openWithConflict(page: import('@playwright/test').Page, action: 'confirm' | 'ignore') {
  const errors = watchBankErrors(page, (_url, status) => status === 409)
  const handledElsewhere = { value: false }
  await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
  await mockBankReconciliationApis(page, {
    summaryFor: () => ({
      unmatchedCount: handledElsewhere.value ? 0 : 1,
      unmatchedOpenAmount: handledElsewhere.value ? '0.00' : '188.00',
    }),
    transaction: TX,
    suggestions: [bankSuggestion('inv-1', 'RE-2026-0031', '188.00', 90)],
    transactionsFor: (status) => (status === 'UNMATCHED' && !handledElsewhere.value ? [TX] : []),
    confirmStatus: 409,
    confirmResponse: CONFLICT,
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${TX.id}/ignore`), (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify(CONFLICT) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${TX.id}/${action}`), (route) => {
    handledElsewhere.value = true
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify(CONFLICT) })
  })
  await page.goto('/finance/bank-reconciliation')
  await page.getByRole('option', { name: /Moser Karosserie/ }).click()
  return errors
}

/** Waits until the toast finished its enter animation, so the screenshot shows it fully opaque. */
async function settledToast(page: import('@playwright/test').Page, text: string): Promise<Locator> {
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: text })
  await expect(toast).toBeVisible()
  await expect(toast).toHaveAttribute('data-mounted', 'true')
  await expect(toast).toHaveCSS('opacity', '1')
  return toast
}

test.describe('Bank conflict names the reason and reloads the list (AUT-2910)', () => {
  for (const viewport of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    test(`confirm conflict shows the reason and drops the handled row (${viewport.width})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const errors = await openWithConflict(page, 'confirm')
      await page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm }).click()
      await settledToast(page, deErrors.codes.BANK_RECONCILIATION_CONFLICT)
      await expect(page.getByText(deFinance.bankReconciliation.toast.confirmFailed, { exact: true })).toHaveCount(0)
      await expect(page.getByRole('option', { name: /Moser Karosserie/ })).toHaveCount(0)
      await expect(page.getByRole('tab', { name: /Offen/ })).toContainText('0')
      await testInfo.attach(`bank-confirm-conflict-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test(`ignore conflict shows the reason and drops the handled row (${viewport.width})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const errors = await openWithConflict(page, 'ignore')
      await page.getByRole('button', { name: deFinance.bankReconciliation.actions.ignore }).click()
      await page.getByRole('button', { name: deFinance.bankReconciliation.ignoreDialog.reasons.insuranceLeasing }).click()
      await page.getByRole('button', { name: deFinance.bankReconciliation.ignoreDialog.confirm }).click()
      await settledToast(page, deErrors.codes.BANK_RECONCILIATION_CONFLICT)
      await expect(page.getByText(deFinance.bankReconciliation.toast.ignoreFailed, { exact: true })).toHaveCount(0)
      await expect(page.getByRole('option', { name: /Moser Karosserie/ })).toHaveCount(0)
      await expect(page.getByRole('tab', { name: /Offen/ })).toContainText('0')
      await testInfo.attach(`bank-ignore-conflict-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }
})
