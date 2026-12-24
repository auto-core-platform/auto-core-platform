import { expect, test, type Page, type TestInfo } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import {
  bankSuggestion,
  bankTransaction,
  mockBankReconciliationApis,
  watchBankErrors,
} from './pom/bank-reconciliation-mocks'

const TX = bankTransaction({
  id: 'tx-split-1',
  amount: '251.40',
  allocated_amount: '0.00',
  unallocated_amount: '251.40',
  reference_text: 'RE-2026-0006 und RE-2026-0008',
  bank_ref: 'REF-SPLIT-1',
  latest_allocation_amount: null,
  latest_allocation_invoice_number: null,
})
const SPLIT_ALLOCATIONS = [
  { id: 'pay-6', invoiceId: 'inv-6', amount: '204.00' },
  { id: 'pay-8', invoiceId: 'inv-8', amount: '47.40' },
]
const SPLIT_RESPONSE = {
  id: TX.id,
  status: 'MATCHED',
  version: 2,
  unallocatedAmount: '0.00',
  allocations: SPLIT_ALLOCATIONS,
}
const SUGGESTIONS = [
  bankSuggestion('inv-6', 'RE-2026-0006', '204.00', 90),
  bankSuggestion('inv-8', 'RE-2026-0008', '47.40', 80),
  // Not named in the reference: the backend sets no INVOICE_NO_IN_REFERENCE reason for it.
  bankSuggestion('inv-4', 'RE-2026-0004', '90.00', 10, [{ code: 'NAME_SIMILAR', value: 'Max Mustermann' }]),
]

async function enableBankModule(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
  })
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

// The currency symbol position depends on the browser locale, so match the amounts only.
const fullSum = /Ausgewählt\s+\D*251,40\D*von\s+\D*251,40/
const confirmButton = (page: Page) =>
  page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm })

test.describe('Bank reconciliation split across invoices (AUT-1315)', () => {
  test.beforeEach(async ({ page }) => {
    // Tall enough that cards, sum and the confirm button share one screenshot.
    await page.setViewportSize({ width: 1280, height: 1300 })
    await enableBankModule(page)
  })

  test('credit 251,40 is split onto RE-2026-0006 and RE-2026-0008 with one request', async ({ page }, testInfo) => {
    const confirmBodies: unknown[] = []
    const problems = watchBankErrors(page)
    await mockBankReconciliationApis(page, {
      transaction: TX,
      suggestions: SUGGESTIONS,
      confirmResponse: SPLIT_RESPONSE,
      onConfirm: (_url, body) => confirmBodies.push(body),
      transactionsFor: (status) => (confirmBodies.length > 0 || status !== 'UNMATCHED' ? [] : [TX]),
    })

    await page.goto('/finance/bank-reconciliation')
    await expect(page.locator('[data-selection-summary]')).toContainText(fullSum)
    await expect(page.getByText(deFinance.bankReconciliation.combinedBadge)).toHaveCount(2)
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(2)
    await attach(page, testInfo, 'bank-split-combination-preselected-de-1280')

    await page.setViewportSize({ width: 375, height: 812 })
    await page.getByRole('option').first().click()
    await page.locator('[data-selection-summary]').scrollIntoViewIfNeeded()
    await expect(page.locator('[data-selection-summary]')).toBeVisible()
    await attach(page, testInfo, 'bank-split-combination-preselected-de-375')
    await page.setViewportSize({ width: 1280, height: 1300 })

    await confirmButton(page).click()
    await expect(page.getByRole('option', { name: /Max Mustermann/i })).toHaveCount(0)
    await expect(page.getByText(deFinance.bankReconciliation.emptyTitle)).toBeVisible()
    expect(confirmBodies).toEqual([
      {
        expectedVersion: 1,
        allocations: [
          { invoiceId: 'inv-6', amount: '204.00' },
          { invoiceId: 'inv-8', amount: '47.40' },
        ],
        source: 'MANUAL',
      },
    ])
    await attach(page, testInfo, 'bank-split-confirmed-de-1280')
    expect(problems).toEqual([])
  })

  test('Enter after clicking an invoice checkbox confirms with one request (AUT-2305)', async ({ page }, testInfo) => {
    const confirmBodies: unknown[] = []
    const problems = watchBankErrors(page)
    await mockBankReconciliationApis(page, {
      transaction: TX,
      suggestions: SUGGESTIONS,
      confirmResponse: SPLIT_RESPONSE,
      onConfirm: (_url, body) => confirmBodies.push(body),
      transactionsFor: (status) => (confirmBodies.length > 0 || status !== 'UNMATCHED' ? [] : [TX]),
    })

    await page.goto('/finance/bank-reconciliation')
    await expect(page.locator('[data-selection-summary]')).toContainText(fullSum)
    // Toggle off and on again by mouse: the checkbox keeps focus, selection stays complete.
    const checkbox = page.getByRole('checkbox').nth(1)
    await checkbox.click()
    await checkbox.click()
    await expect(checkbox).toBeFocused()
    await expect(page.locator('[data-selection-summary]')).toContainText(fullSum)
    await attach(page, testInfo, 'bank-split-checkbox-focused-before-enter-de-1280')

    await page.keyboard.press('Enter')
    await expect(page.getByText(deFinance.bankReconciliation.emptyTitle)).toBeVisible()
    expect(confirmBodies).toHaveLength(1)
    expect(confirmBodies[0]).toMatchObject({
      allocations: [
        { invoiceId: 'inv-6', amount: '204.00' },
        { invoiceId: 'inv-8', amount: '47.40' },
      ],
    })
    await attach(page, testInfo, 'bank-split-enter-on-checkbox-confirmed-de-1280')
    expect(problems).toEqual([])
  })

  test('Space deselects an invoice and the sum and rest update live', async ({ page }, testInfo) => {
    const problems = watchBankErrors(page)
    await mockBankReconciliationApis(page, { transaction: TX, suggestions: SUGGESTIONS })

    await page.goto('/finance/bank-reconciliation')
    const summary = page.locator('[data-selection-summary]')
    await expect(summary).toContainText(fullSum)
    await page.locator('[data-suggestion-index="1"]').focus()
    await page.keyboard.press('Space')
    await expect(summary).toContainText(/Ausgewählt\s+\D*204,00\D*von\s+\D*251,40\D*Rest\s+\D*47,40/)
    await summary.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'bank-split-space-deselect-de-1280')

    await page.getByRole('checkbox').nth(2).check()
    await page.getByRole('checkbox').nth(1).check()
    await expect(page.getByText(deFinance.bankReconciliation.selection.overflow)).toBeVisible()
    await expect(confirmButton(page)).toBeDisabled()
    await confirmButton(page).scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'bank-split-overflow-blocked-de-1280')
    expect(problems).toEqual([])
  })

  test('a failed combined confirmation keeps the selection and raises no unexpected error', async ({ page }, testInfo) => {
    const confirmBodies: unknown[] = []
    const problems = watchBankErrors(page, (url, status) => url.includes('/confirm') && status === 409)
    await mockBankReconciliationApis(page, {
      transaction: TX,
      suggestions: SUGGESTIONS,
      confirmStatus: 409,
      onConfirm: (_url, body) => confirmBodies.push(body),
    })

    await page.goto('/finance/bank-reconciliation')
    await expect(page.locator('[data-selection-summary]')).toContainText(fullSum)
    await confirmButton(page).click()
    await expect.poll(() => confirmBodies.length).toBe(1)
    await expect(page.locator('[data-selection-summary]')).toContainText(fullSum)
    await expect(page.getByRole('option', { name: /Max Mustermann/i })).toBeVisible()
    expect(problems).toEqual([])
    await attach(page, testInfo, 'bank-split-confirm-failed-de-1280')
  })

  test('one allocation of the split is undone, the other stays booked', async ({ page }, testInfo) => {
    const matchedTx = {
      ...TX,
      status: 'MATCHED',
      version: 2,
      allocated_amount: '251.40',
      unallocated_amount: '0.00',
      // The API reports one payment of the newest confirmation here.
      latest_allocation_amount: '204.00',
      latest_allocation_invoice_number: 'RE-2026-0006',
    }
    const partialTx = { ...TX, status: 'MATCHED', version: 3, allocated_amount: '204.00', unallocated_amount: '47.40' }
    const stage = { value: 'open' as 'open' | 'split' | 'partial' }
    const undoBodies: unknown[] = []
    const problems = watchBankErrors(page)
    await mockBankReconciliationApis(page, {
      transaction: TX,
      suggestions: SUGGESTIONS,
      confirmResponse: SPLIT_RESPONSE,
      onConfirm: () => {
        stage.value = 'split'
      },
      onUndo: (body) => {
        undoBodies.push(body)
        stage.value = 'partial'
      },
      undoResponse: { id: TX.id, status: 'MATCHED', version: 3, unallocatedAmount: '47.40', allocations: [] },
      transactionsFor: (status) => {
        if (stage.value === 'open') return status === 'UNMATCHED' ? [TX] : []
        if (stage.value === 'split') return status === 'MATCHED' ? [matchedTx] : []
        return status === 'IGNORED' ? [] : [partialTx]
      },
    })

    await page.goto('/finance/bank-reconciliation')
    await expect(page.locator('[data-selection-summary]')).toContainText(fullSum)
    await confirmButton(page).click()
    await page.getByRole('tab', { name: deFinance.bankReconciliation.filters.matched }).click()
    await page.locator('[data-action-id="bankTransaction.undo"]').click()

    const dialog = page.getByRole('alertdialog')
    await expect(dialog.locator('[data-undo-allocations] li')).toHaveCount(2)
    await expect(dialog).toContainText(/zusammen\s+\D*251,40/)
    await expect(dialog).not.toContainText('Die Zuordnung RE-2026-0006')
    await attach(page, testInfo, 'bank-split-undo-dialog-de-1280')
    await dialog.getByRole('button', { name: 'RE-2026-0008 rückgängig machen' }).click()

    await expect(page.getByText(deFinance.bankReconciliation.toast.undone)).toBeVisible()
    expect(undoBodies).toEqual([{ expectedVersion: 2, allocationId: 'pay-8' }])
    const openTab = page.getByRole('tab', { name: deFinance.bankReconciliation.filters.unmatched })
    await openTab.click()
    await expect(openTab).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('[data-partial-summary]').first()).toHaveText(
      /^Zugeordnet\s+\D*204,00\D*· Rest\s+\D*47,40\D*$/,
    )
    await attach(page, testInfo, 'bank-split-one-allocation-undone-de-1280')
    expect(problems).toEqual([])
  })
})
