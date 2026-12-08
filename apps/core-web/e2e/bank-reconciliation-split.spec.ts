import { expect, test, type Page, type TestInfo } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankTransaction } from './pom/bank-reconciliation-mocks'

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

function suggestion(invoiceId: string, invoiceNumber: string, amount: string, score: number) {
  return {
    invoiceId,
    invoiceNumber,
    outstandingAmount: amount,
    suggestedAmount: amount,
    remainingInvoiceAmount: '0.00',
    unallocatedTransferAmount: '0.00',
    score,
    reasons: [{ code: 'INVOICE_NO_IN_REFERENCE', value: invoiceNumber }],
  }
}

const SUGGESTIONS = [
  suggestion('inv-6', 'RE-2026-0006', '204.00', 90),
  suggestion('inv-8', 'RE-2026-0008', '47.40', 80),
  suggestion('inv-4', 'RE-2026-0004', '90.00', 10),
]

async function mockSplitApis(page: Page, confirmStatus: number, confirmBodies: unknown[]) {
  const json = (status: number, body: unknown) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  })
  await page.addInitScript(() => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), (route) =>
    route.fulfill(json(200, { data: [TX], meta: { nextCursor: null, hasNextPage: false } })),
  )
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${TX.id}/suggestions`),
    (route) => route.fulfill(json(200, { data: SUGGESTIONS })),
  )
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${TX.id}/confirm`),
    (route) => {
      confirmBodies.push(route.request().postDataJSON())
      if (confirmStatus !== 200) {
        return route.fulfill(json(confirmStatus, { message: 'Conflict' }))
      }
      return route.fulfill(
        json(200, {
          id: TX.id,
          status: 'MATCHED',
          version: 2,
          unallocatedAmount: '0.00',
          allocations: [
            { id: 'pay-6', invoiceId: 'inv-6', amount: '204.00' },
            { id: 'pay-8', invoiceId: 'inv-8', amount: '47.40' },
          ],
        }),
      )
    },
  )
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

// The currency symbol position depends on the browser locale, so match the amounts only.
const fullSum = /Ausgewählt\s+\D*251,40\D*von\s+\D*251,40/

test.describe('Bank reconciliation split across invoices (AUT-1315)', () => {
  test('credit 251,40 is split onto RE-2026-0006 and RE-2026-0008 with one request', async ({ page }, testInfo) => {
    const confirmBodies: unknown[] = []
    await mockSplitApis(page, 200, confirmBodies)

    await page.goto('/finance/bank-reconciliation')
    await expect(page.locator('[data-selection-summary]')).toContainText(fullSum)
    await expect(page.getByText(deFinance.bankReconciliation.combinedBadge)).toHaveCount(2)
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(2)
    await attach(page, testInfo, 'bank-split-combination-preselected-de-1280')

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(page.locator('[data-selection-summary]')).toBeVisible()
    await attach(page, testInfo, 'bank-split-combination-preselected-de-375')
    await page.setViewportSize({ width: 1280, height: 800 })

    await page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm }).click()
    await expect(page.getByRole('option', { name: /Max Mustermann/i })).toHaveCount(0)
    await expect(page.getByText(deFinance.bankReconciliation.emptyTitle)).toBeVisible()
    expect(confirmBodies).toEqual([
      {
        transactionVersion: 1,
        allocations: [
          { invoiceId: 'inv-6', amount: '204.00' },
          { invoiceId: 'inv-8', amount: '47.40' },
        ],
        source: 'MANUAL',
      },
    ])
    await attach(page, testInfo, 'bank-split-confirmed-de-1280')
  })

  test('Space deselects an invoice and the sum and rest update live', async ({ page }, testInfo) => {
    await mockSplitApis(page, 200, [])

    await page.goto('/finance/bank-reconciliation')
    await expect(page.locator('[data-selection-summary]')).toContainText(fullSum)
    await page.locator('[data-suggestion-index="1"]').focus()
    await page.keyboard.press('Space')
    await expect(page.locator('[data-selection-summary]')).toContainText(
      /Ausgewählt\s+\D*204,00\D*von\s+\D*251,40\D*Rest\s+\D*47,40/,
    )
    await attach(page, testInfo, 'bank-split-space-deselect-de-1280')

    await page.getByRole('checkbox').nth(2).check()
    await page.getByRole('checkbox').nth(1).check()
    await expect(page.getByText(deFinance.bankReconciliation.selection.overflow)).toBeVisible()
    await expect(
      page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm }),
    ).toBeDisabled()
    await attach(page, testInfo, 'bank-split-overflow-blocked-de-1280')
  })

  test('a failed combined confirmation keeps the selection and reports no unhandled error', async ({ page }, testInfo) => {
    const confirmBodies: unknown[] = []
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await mockSplitApis(page, 409, confirmBodies)

    await page.goto('/finance/bank-reconciliation')
    await expect(page.locator('[data-selection-summary]')).toContainText(fullSum)
    await page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm }).click()
    await expect.poll(() => confirmBodies.length).toBe(1)
    await expect(page.locator('[data-selection-summary]')).toContainText(fullSum)
    await expect(page.getByRole('option', { name: /Max Mustermann/i })).toBeVisible()
    expect(pageErrors).toEqual([])
    await attach(page, testInfo, 'bank-split-confirm-failed-de-1280')
  })
})
