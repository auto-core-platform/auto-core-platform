import { expect, test, type Page } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import {
  bankSuggestion,
  bankTransaction,
  mockBankReconciliationApis,
  watchBankErrors,
} from './pom/bank-reconciliation-mocks'

async function openPage(page: import('@playwright/test').Page, overrides: Record<string, unknown>) {
  const errors = watchBankErrors(page)
  await page.addInitScript(() => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
  })
  const transaction = bankTransaction({
    id: 'tx-debit-1',
    amount: '120.00',
    is_credit: false,
    status: 'IGNORED',
    ...overrides,
  })
  await mockBankReconciliationApis(page, { transaction, suggestions: [] })
  // Like the API: only rows of the requested direction (the page defaults to credits).
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), (route) => {
    const params = new URL(route.request().url()).searchParams
    const direction = params.get('direction')
    const matches = direction === null || (direction === 'CREDIT') === transaction.is_credit
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: matches ? [transaction] : [], meta: { nextCursor: null, hasNextPage: false } }),
    })
  })
  await page.goto(overrides.status === 'UNMATCHED' ? '/finance/bank-reconciliation' : '/finance/bank-reconciliation?status=IGNORED')
  if (overrides.status !== 'UNMATCHED') {
    const debitsRequest = page.waitForRequest((req) => req.url().includes('direction=DEBIT'))
    await page.getByRole('button', { name: deFinance.bankReconciliation.ignored.debits }).click()
    await debitsRequest
  }
  return errors
}

test.describe('Bank reconciliation debits (AUT-1322)', () => {
  test('debit shows payee and negative amount (de, 1280)', async ({ page }, testInfo) => {
    const errors = await openPage(page, { remitter_name: 'Stadtwerke' })
    await expect(page.getByText('Stadtwerke').first()).toBeVisible()
    await expect(page.getByText(/[-−]€\s?120,00/).first()).toBeVisible()
    await expect(page.getByTestId('bank-debit-note')).toBeVisible()
    await testInfo.attach('debit-payee-negative-amount-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('debit without name shows unknown payee at 375px (de)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = await openPage(page, { remitter_name: null })
    await expect(page.getByText('Unbekannter Empfänger').first()).toBeVisible()
    // Below lg the detail opens as a sheet after tapping the row (AUT-1330).
    await page.getByRole('option').first().click()
    await expect(page.getByRole('dialog', { name: 'Unbekannter Empfänger' })).toBeVisible()
    await expect(page.getByTestId('bank-debit-note')).toBeVisible()
    await testInfo.attach('debit-unknown-payee-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('credit keeps remitter and positive amount (de)', async ({ page }) => {
    const errors = await openPage(page, { is_credit: true, status: 'UNMATCHED', remitter_name: null })
    await expect(page.getByText('Unbekannter Auftraggeber').first()).toBeVisible()
    await expect(page.getByText(/[-−]€\s?120,00/)).toHaveCount(0)
    expect(errors).toEqual([])
  })
})

const SUPPLIER_DEBIT = bankTransaction({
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
const SUPPLIER_MATCHED = {
  ...SUPPLIER_DEBIT,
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
const SKONTO_BILL = bankSuggestion('er-1', 'ER-2026-0001', '763.20', 120, [
  { code: 'SKONTO_AMOUNT', value: '15.26' },
  { code: 'INVOICE_NO_IN_REFERENCE', value: 'RE-4711' },
  { code: 'IBAN_MATCHES_VENDOR', value: 'Teile Lieferant GmbH' },
])
const LINK_BILL = bankSuggestion('er-2', 'ER-2026-0002', '747.94', 80, [
  { code: 'PAYMENT_ALREADY_RECORDED', value: '747.94' },
  { code: 'NAME_SIMILAR', value: 'Teile Lieferant GmbH' },
])

async function openSupplierDebit(page: Page, options: { matched?: boolean; suggestion?: unknown; onConfirm?: (body: unknown) => void } = {}) {
  const errors = watchBankErrors(page)
  await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
  const state = { matched: Boolean(options.matched) }
  await mockBankReconciliationApis(page, {
    transaction: SUPPLIER_DEBIT,
    suggestions: [options.suggestion ?? SKONTO_BILL],
    transactionsFor: (status) =>
      state.matched
        ? status === 'MATCHED'
          ? [SUPPLIER_MATCHED]
          : []
        : status === 'UNMATCHED'
          ? [SUPPLIER_DEBIT]
          : [],
    onConfirm: (_url, body) => {
      state.matched = true
      options.onConfirm?.(body)
    },
    onUndo: () => {
      state.matched = false
    },
    confirmResponse: {
      id: SUPPLIER_DEBIT.id,
      status: 'MATCHED',
      version: 2,
      unallocatedAmount: '0.00',
      allocations: [{ id: 'pay-1', invoiceId: 'er-1', amount: '747.94' }],
    },
  })
  await page.goto(options.matched ? '/finance/bank-reconciliation?status=MATCHED' : '/finance/bank-reconciliation')
  await page.getByRole('option', { name: /Teile Lieferant GmbH/ }).click()
  return errors
}

/** Opens the debit's detail; below lg the sheet may already be open after a tab switch. */
async function openSupplierDetail(page: Page) {
  const sheet = page.getByTestId('bank-detail-sheet')
  if ((await sheet.count()) === 0) {
    await page.getByRole('option', { name: /Teile Lieferant GmbH/ }).click()
  }
}

/** Below lg the detail is a sheet that covers the tabs; the page closes it itself once the row leaves the list. */
async function closeDetailSheet(page: Page) {
  const sheet = page.getByTestId('bank-detail-sheet')
  const closed = await expect(sheet)
    .toHaveCount(0, { timeout: 3000 })
    .then(() => true, () => false)
  if (!closed) {
    await page.getByTestId('bank-detail-back').click()
    await expect(sheet).toHaveCount(0)
  }
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Bank debits against incoming bills (AUT-2914, ${viewport.width})`, () => {
    test.use({ viewport })

    test('open debit shows the bill with Skonto and has no ignore action', async ({ page }, testInfo) => {
      const errors = await openSupplierDebit(page)
      await expect(page.getByText('ER-2026-0001').first()).toBeVisible()
      await expect(page.getByText(/Skonto .*15,26/)).toBeVisible()
      await expect(page.getByText('IBAN Teile Lieferant GmbH')).toBeVisible()
      await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.ignore })).toHaveCount(0)
      await testInfo.attach(`debit-bill-suggestion-skonto-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('confirming sends the bank version and the debit appears under Zugeordnet with the bill', async ({ page }, testInfo) => {
      let body: unknown = null
      const errors = await openSupplierDebit(page, { onConfirm: (sent) => (body = sent) })
      await page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm }).click()
      await expect.poll(() => body).toMatchObject({ expectedVersion: 1, invoiceId: 'er-1' })
      await closeDetailSheet(page)
      await page.getByRole('tab', { name: new RegExp(deFinance.bankReconciliation.filters.matched) }).click()
      await openSupplierDetail(page)
      await expect(page.getByText('ER-2026-0001').first()).toBeVisible()
      await expect(page.getByText(/747,94/).first()).toBeVisible()
      await testInfo.attach(`debit-bill-confirmed-matched-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('undo puts the debit back under Offen with its suggestion', async ({ page }, testInfo) => {
      let body: unknown = null
      const errors = await openSupplierDebit(page, { matched: true })
      await page.route('**/api/bank-reconciliation/transactions/tx-pay-1/undo', (route) => {
        body = route.request().postDataJSON()
        return route.fallback()
      })
      await page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }).first().click()
      await page.getByRole('button', { name: deFinance.bankReconciliation.undoDialog.confirm }).click()
      await expect.poll(() => body).toMatchObject({ expectedVersion: 2 })
      await closeDetailSheet(page)
      await page.getByRole('tab', { name: new RegExp(deFinance.bankReconciliation.filters.unmatched) }).click()
      await openSupplierDetail(page)
      await expect(page.getByText('ER-2026-0001').first()).toBeVisible()
      await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm })).toBeVisible()
      await testInfo.attach(`debit-bill-undone-open-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('a payment recorded by hand is offered for linking', async ({ page }, testInfo) => {
      const errors = await openSupplierDebit(page, { suggestion: LINK_BILL })
      await expect(page.getByText('ER-2026-0002').first()).toBeVisible()
      await expect(page.getByText(/Erfasst .*747,94/)).toBeVisible()
      await testInfo.attach(`debit-payment-already-recorded-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('a fee debit stays out of Offen and sits under Ignoriert with the note', async ({ page }, testInfo) => {
      const errors = watchBankErrors(page)
      await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
      const fee = bankTransaction({
        id: 'tx-fee-1',
        amount: '12.00',
        is_credit: false,
        status: 'IGNORED',
        remitter_name: 'Bank Kontoführung',
        reference_text: 'Entgelt',
        bank_ref: 'REF-FEE-1',
      })
      await mockBankReconciliationApis(page, { transaction: SUPPLIER_DEBIT, suggestions: [SKONTO_BILL], transactionsFor: (status) => (status === 'UNMATCHED' ? [SUPPLIER_DEBIT] : []) })
      await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), (route) => {
        const params = new URL(route.request().url()).searchParams
        const data =
          params.get('status') === 'IGNORED'
            ? params.get('direction') === 'DEBIT'
              ? [fee]
              : []
            : params.get('status') === 'UNMATCHED'
              ? [SUPPLIER_DEBIT]
              : []
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data, meta: { nextCursor: null, hasNextPage: false } }),
        })
      })
      await page.goto('/finance/bank-reconciliation')
      await expect(page.getByRole('option')).toHaveCount(1)
      await expect(page.getByText('Bank Kontoführung')).toHaveCount(0)
      await page.getByRole('tab', { name: new RegExp(deFinance.bankReconciliation.filters.ignored) }).click()
      await page.getByRole('button', { name: deFinance.bankReconciliation.ignored.debits }).click()
      await page.getByRole('option', { name: /Bank Kontoführung/ }).click()
      await expect(page.getByTestId('bank-debit-note')).toHaveText('Zahlungsausgang ohne passende Eingangsrechnung')
      await testInfo.attach(`debit-fee-ignored-note-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  })
}
