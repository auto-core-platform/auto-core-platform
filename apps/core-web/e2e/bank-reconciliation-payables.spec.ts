import { expect, test, type Page } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

const DEBIT = bankTransaction({
  id: 'tx-pay-1',
  amount: '747.94',
  is_credit: false,
  remitter_name: 'Teile Lieferant GmbH',
  reference_text: 'RE-4711',
  bank_ref: 'REF-PAY-1',
  allocated_amount: '0.00',
  unallocated_amount: '747.94',
  allocations: [],
})

const SKONTO_BILL = {
  invoiceId: 'er-1',
  invoiceNumber: 'ER-2026-0001',
  outstandingAmount: '763.20',
  suggestedAmount: '747.94',
  remainingInvoiceAmount: '0.00',
  unallocatedTransferAmount: '0.00',
  score: 120,
  reasons: [
    { code: 'SKONTO_AMOUNT', value: '15.26' },
    { code: 'INVOICE_NO_IN_REFERENCE', value: 'RE-4711' },
    { code: 'IBAN_MATCHES_VENDOR', value: 'Teile Lieferant GmbH' },
  ],
}

const MATCHED = {
  ...DEBIT,
  status: 'MATCHED',
  version: 2,
  allocated_amount: '747.94',
  unallocated_amount: '0.00',
  latest_allocation_amount: '747.94',
  latest_allocation_invoice_number: 'ER-2026-0001',
  allocations: [
    {
      id: 'pay-1',
      invoice_id: 'er-1',
      invoice_number: 'ER-2026-0001',
      customer_name: 'Teile Lieferant GmbH',
      amount: '747.94',
      confirmed_by_name: 'Anna Buchhalterin',
      confirmed_at: '2026-12-09T09:00:00.000Z',
    },
  ],
}

async function openDebit(page: Page, options: { matched?: boolean; onConfirm?: (body: unknown) => void; onUndo?: (body: unknown) => void } = {}) {
  const errors = watchBankErrors(page)
  await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
  const transaction = options.matched ? MATCHED : DEBIT
  await mockBankReconciliationApis(page, {
    transaction,
    suggestions: options.matched ? [] : [SKONTO_BILL],
    transactionsFor: () => [transaction],
    onConfirm: (_url, body) => options.onConfirm?.(body),
    onUndo: options.onUndo,
    confirmResponse: {
      id: DEBIT.id,
      status: 'MATCHED',
      version: 2,
      unallocatedAmount: '0.00',
      allocations: [{ id: 'pay-1', invoiceId: 'er-1', amount: '747.94' }],
    },
  })
  await page.goto('/finance/bank-reconciliation')
  await page.getByRole('option', { name: /Teile Lieferant GmbH/ }).click()
  return errors
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Bank debits against incoming bills (AUT-2914, ${viewport.width})`, () => {
    test.use({ viewport })

    test('open debit shows the bill with Skonto and has no ignore action', async ({ page }, testInfo) => {
      const errors = await openDebit(page)
      await expect(page.getByText('ER-2026-0001').first()).toBeVisible()
      await expect(page.getByText(/Skonto .*15,26/)).toBeVisible()
      await expect(page.getByText(deFinance.bankReconciliation.reasons.IBAN_MATCHES_VENDOR)).toBeVisible()
      await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.ignore })).toHaveCount(0)
      await testInfo.attach(`debit-bill-suggestion-skonto-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('confirming books the bill with the bank version', async ({ page }, testInfo) => {
      let body: unknown = null
      const errors = await openDebit(page, { onConfirm: (sent) => (body = sent) })
      await page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm }).click()
      await expect.poll(() => body).toMatchObject({ expectedVersion: 1, invoiceId: 'er-1' })
      await expect(page.getByText(/ER-2026-0001/).first()).toBeVisible()
      await testInfo.attach(`debit-bill-confirmed-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('undo offers the allocation of the confirmed bill', async ({ page }, testInfo) => {
      let body: unknown = null
      const errors = await openDebit(page, { matched: true, onUndo: (sent) => (body = sent) })
      await expect(page.getByText('ER-2026-0001').first()).toBeVisible()
      await page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }).first().click()
      await expect(page.getByRole('alertdialog')).toBeVisible()
      await testInfo.attach(`debit-bill-undo-dialog-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await page.getByRole('button', { name: deFinance.bankReconciliation.undoDialog.confirm }).click()
      await expect.poll(() => body).toMatchObject({ expectedVersion: 2 })
      expect(errors).toEqual([])
    })
  })
}
