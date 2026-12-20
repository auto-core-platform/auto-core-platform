import { expect, test, type Page } from '@playwright/test'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankSuggestion, bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

const MATCHED = bankTransaction({
  id: 'tx-undo-1',
  status: 'MATCHED',
  version: 2,
  amount: '188.00',
  remitter_name: 'Moser Karosserie',
  bank_ref: 'REF-UNDO-1',
  allocated_amount: '188.00',
  unallocated_amount: '0.00',
  latest_allocation_amount: '188.00',
  latest_allocation_invoice_number: 'RE-2026-0083',
  allocations: [
    {
      id: 'al-1',
      invoice_id: 'inv-1',
      invoice_number: 'RE-2026-0083',
      customer_name: 'Moser Karosserie',
      amount: '188.00',
      confirmed_by_name: 'Anna Buchhalterin',
      confirmed_at: '2026-12-09T09:00:00.000Z',
    },
  ],
})

const REFUSALS = [
  { code: 'BANK_UNDO_NOT_LATEST', status: 409, name: 'not-latest' },
  { code: 'BANK_UNDO_INVOICE_CHANGED', status: 409, name: 'invoice-changed' },
  { code: 'BANK_PERIOD_LOCKED', status: 422, name: 'period-locked' },
] as const

async function openAndUndo(page: Page, code: string, status: number, extra: Record<string, string> = {}) {
  const errors = watchBankErrors(page, (_url, s) => s === status)
  await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
  await mockBankReconciliationApis(page, {
    transaction: MATCHED,
    suggestions: [],
    transactionsFor: () => [MATCHED],
    undoStatus: status,
    undoResponse: { statusCode: status, code, message: 'refused', ...extra },
  })
  await page.goto('/finance/bank-reconciliation')
  await page.getByRole('option', { name: /Moser Karosserie/ }).click()
  await page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }).click()
  await page.getByRole('button', { name: deFinance.bankReconciliation.undoDialog.confirm }).click()
  return errors
}

test.describe('Bank undo refusals name the reason and next step (AUT-2659)', () => {
  for (const viewport of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    for (const { code, status, name } of REFUSALS) {
      test(`${code} shows the German text and keeps the allocation (${viewport.width})`, async ({ page }, testInfo) => {
        await page.setViewportSize(viewport)
        const errors = await openAndUndo(page, code, status)
        await expect(page.getByText(deErrors.codes[code], { exact: true })).toBeVisible()
        await expect(page.getByText(deFinance.bankReconciliation.toast.undoFailed, { exact: true })).toHaveCount(0)
        await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })).toBeVisible()
        await testInfo.attach(`bank-undo-${name}-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
        expect(errors).toEqual([])
      })
    }
  }
})

// AUT-2907: a payment on a locked booking day is refused with the lock date named in the toast.
const LOCK_DAY_TEXT = (code: 'FISCAL_PERIOD_LOCKED' | 'BANK_PERIOD_LOCKED') =>
  deErrors.lockedOn[code].replace('{{lockDay}}', '30.11.2026')

test.describe('Bank refusals name the lock date (AUT-2907)', () => {
  for (const viewport of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    test(`undo on a locked booking day names the lock date (${viewport.width})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const errors = await openAndUndo(page, 'BANK_PERIOD_LOCKED', 422, { lockDay: '2026-11-30' })
      await expect(page.getByText(LOCK_DAY_TEXT('BANK_PERIOD_LOCKED'), { exact: true })).toBeVisible()
      await testInfo.attach(`bank-undo-lock-date-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test(`ignore on a locked booking day names the lock date (${viewport.width})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const errors = watchBankErrors(page, (url, status) => url.includes('/ignore') && status === 422)
      await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
      const tx = bankTransaction({ id: 'tx-lock-ign-1', amount: '188.00', remitter_name: 'Moser Karosserie' })
      await mockBankReconciliationApis(page, { transaction: tx, suggestions: [] })
      await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-lock-ign-1/ignore'), (route) =>
        route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 422, code: 'FISCAL_PERIOD_LOCKED', message: 'locked', lockDay: '2026-11-30' }),
        }),
      )
      await page.goto('/finance/bank-reconciliation')
      await page.getByRole('option', { name: /Moser Karosserie/ }).click()
      await page.getByRole('button', { name: deFinance.bankReconciliation.actions.ignore }).click()
      await page.getByRole('button', { name: deFinance.bankReconciliation.ignoreDialog.reasons.insuranceLeasing }).click()
      await page.getByRole('button', { name: deFinance.bankReconciliation.ignoreDialog.confirm }).click()
      const toast = page.locator('[data-sonner-toast]').filter({ hasText: LOCK_DAY_TEXT('FISCAL_PERIOD_LOCKED') })
      await expect(toast).toBeVisible()
      await expect(toast).toHaveAttribute('data-mounted', 'true')
      await expect(toast).toHaveCSS('opacity', '1')
      await expect(page.getByText(deFinance.bankReconciliation.toast.ignoreFailed, { exact: true })).toHaveCount(0)
      await testInfo.attach(`bank-ignore-lock-date-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test(`confirm on a locked booking day names the lock date (${viewport.width})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const errors = watchBankErrors(page, (url, status) => url.includes('/confirm') && status === 422)
      await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
      await mockBankReconciliationApis(page, {
        transaction: bankTransaction({ id: 'tx-lock-1', amount: '188.00', remitter_name: 'Moser Karosserie' }),
        suggestions: [bankSuggestion('inv-1', 'RE-2026-0031', '188.00', 90)],
        confirmStatus: 422,
        confirmResponse: { statusCode: 422, code: 'FISCAL_PERIOD_LOCKED', message: 'locked', lockDay: '2026-11-30' },
      })
      await page.goto('/finance/bank-reconciliation')
      // Below lg the detail sheet with the confirm button opens from the row (AUT-1330).
      await page.getByRole('option', { name: /Moser Karosserie/ }).click()
      await page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm }).click()
      await expect(page.getByText(LOCK_DAY_TEXT('FISCAL_PERIOD_LOCKED'), { exact: true })).toBeVisible()
      await testInfo.attach(`bank-confirm-lock-date-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }
})
