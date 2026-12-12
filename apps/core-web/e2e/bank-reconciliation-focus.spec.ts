import { expect, test } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import {
  bankSuggestion,
  bankTransaction,
  mockBankReconciliationApis,
  watchBankErrors,
} from './pom/bank-reconciliation-mocks'

const TX_1 = bankTransaction({ id: 'tx-focus-1', remitter_name: 'Max Mustermann', bank_ref: 'REF-F-1' })
const TX_2 = bankTransaction({
  id: 'tx-focus-2',
  remitter_name: 'Erika Musterfrau',
  amount: '480.00',
  reference_text: 'Ohne Rechnungsnummer',
  bank_ref: 'REF-F-2',
})

test.describe('Bank reconciliation focus after confirm (AUT-1332)', () => {
  for (const width of [1280, 375]) {
    test(`Enter on a focused row moves focus to the next transaction (de, ${width})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = watchBankErrors(page)
      let confirmed = false
      await page.addInitScript(() => {
        window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
      })
      await mockBankReconciliationApis(page, {
        transaction: TX_1,
        suggestions: [bankSuggestion('inv-1', 'RE-2026-0042', '1250.50')],
        onConfirm: () => {
          confirmed = true
        },
        transactionsFor: () => (confirmed ? [TX_2] : [TX_1, TX_2]),
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-focus-2/suggestions'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
      )
      await page.goto('/finance/bank-reconciliation')

      const first = page.getByRole('option', { name: /Max Mustermann/ })
      await expect(first).toBeVisible()
      await first.focus()
      await expect(first).toBeFocused()
      await page.keyboard.press('Enter')
      if (width < 1024) {
        // Below lg Enter on a row opens the detail sheet (AUT-1330); confirming happens there.
        await page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm }).click()
      }

      const next = page.getByRole('option', { name: /Erika Musterfrau/ })
      await expect(next).toHaveAttribute('aria-selected', 'true')
      if (width >= 1024) await expect(next).toBeFocused()
      await testInfo.attach(`bank-focus-next-transaction-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('I plus reason moves focus to the next transaction (de, 1280)', async ({ page }, testInfo) => {
    const errors = watchBankErrors(page)
    let removed = false
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })
    await mockBankReconciliationApis(page, {
      transaction: TX_1,
      suggestions: [],
      transactionsFor: () => (removed ? [TX_2] : [TX_1, TX_2]),
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-focus-2/suggestions'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-focus-1/ignore'), (route) => {
      removed = true
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'tx-focus-1', status: 'IGNORED', version: 2, unallocatedAmount: '1250.50', allocations: [] }),
      })
    })
    await page.goto('/finance/bank-reconciliation')

    const first = page.getByRole('option', { name: /Max Mustermann/ })
    await expect(first).toBeVisible()
    await first.focus()
    await page.keyboard.press('i')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('2')
    await page.keyboard.press('Enter')

    const next = page.getByRole('option', { name: /Erika Musterfrau/ })
    await expect(next).toHaveAttribute('aria-selected', 'true')
    await expect(next).toBeFocused()
    await testInfo.attach('bank-focus-next-transaction-ignore-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('confirming the last transaction moves focus to the empty state (de, 1280)', async ({ page }, testInfo) => {
    const errors = watchBankErrors(page)
    let confirmed = false
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })
    await mockBankReconciliationApis(page, {
      transaction: TX_1,
      suggestions: [bankSuggestion('inv-1', 'RE-2026-0042', '1250.50')],
      onConfirm: () => {
        confirmed = true
      },
      transactionsFor: () => (confirmed ? [] : [TX_1]),
    })
    await page.goto('/finance/bank-reconciliation')

    const only = page.getByRole('option', { name: /Max Mustermann/ })
    await expect(only).toBeVisible()
    await expect(page.getByText('RE-2026-0042').first()).toBeVisible()
    await only.focus()
    await page.keyboard.press('Enter')

    const empty = page.locator('[data-empty-list]')
    await expect(empty).toBeVisible()
    await expect(empty).toBeFocused()
    await testInfo.attach('bank-focus-empty-state-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})
