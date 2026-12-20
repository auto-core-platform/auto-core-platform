import { expect, test, type Page } from '@playwright/test'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankSuggestion, bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

const TX = bankTransaction({
  id: 'tx-rec-1',
  amount: '1336.32',
  remitter_name: 'Andrea Steiner',
  reference_text: 'RE-2026-0016',
  bank_ref: 'REF-REC-1',
})

const RECORDED = {
  paymentId: 'pay-1',
  invoiceId: 'inv-16',
  invoiceNumber: 'RE-2026-0016',
  amount: '1336.32',
  transferDate: '2026-11-03',
}

const rec = deFinance.bankReconciliation.recorded

async function open(page: Page, extra: Record<string, unknown> = {}) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
  await mockBankReconciliationApis(page, {
    transaction: TX,
    suggestions: [bankSuggestion('inv-35', 'RE-2026-0035', '1336.32', 40)],
    recordedTransfers: [RECORDED],
    ...extra,
  })
  await page.goto('/finance/bank-reconciliation')
  await page.getByRole('option', { name: /Andrea Steiner/ }).click()
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test(`recorded transfer is the first suggestion and links with one click (${viewport.width})`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    const errors = watchBankErrors(page)
    const linked: unknown[] = []
    await open(page, { onLink: (body) => linked.push(body) })

    const notice = page.locator('[data-recorded-transfers]')
    await expect(notice).toContainText('RE-2026-0016')
    await expect(notice).toContainText(/03\.11\.2026/)
    await expect(notice.getByRole('heading', { name: rec.heading })).toBeVisible()
    const button = notice.getByRole('button', { name: rec.link })
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(viewport.width === 375 ? 44 : 30)
    const fits = await button.evaluate((element) => element.scrollWidth <= element.clientWidth)
    expect(fits).toBe(true)
    await testInfo.attach(`recorded-transfer-suggestion-de-${viewport.width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await button.click()
    await expect(page.getByText(rec.linked.replace('{{invoiceNumber}}', 'RE-2026-0016'))).toBeVisible()
    expect(linked).toEqual([{ expectedVersion: 1, paymentId: 'pay-1' }])
    await testInfo.attach(`recorded-transfer-linked-de-${viewport.width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
}

test('no recorded transfer: no link suggestion (empty state)', async ({ page }, testInfo) => {
  await open(page, { recordedTransfers: [] })
  await expect(page.locator('[data-recorded-transfers]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: rec.link })).toHaveCount(0)
  await testInfo.attach('recorded-transfer-none-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('a second payment of the same amount needs a deliberate decision', async ({ page }, testInfo) => {
  const errors = watchBankErrors(page, (_url, status) => status === 409)
  const bodies: Record<string, unknown>[] = []
  await open(page, { recordedTransfers: [] })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${TX.id}/confirm`), (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    bodies.push(body)
    const json = (data: unknown, status: number) => ({ status, contentType: 'application/json', body: JSON.stringify(data) })
    return route.fulfill(
      body.acknowledgeRecordedTransfer
        ? json({ id: TX.id, status: 'MATCHED', version: 2, unallocatedAmount: '0.00', allocations: [] }, 200)
        : json({ statusCode: 409, code: 'BANK_DUPLICATE_MANUAL_PAYMENT', message: 'duplicate' }, 409),
    )
  })

  await page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(rec.duplicateTitle)
  await expect(dialog).toContainText(rec.duplicateMessage)
  expect(bodies).toHaveLength(1)
  expect(bodies[0].acknowledgeRecordedTransfer).toBeUndefined()
  await testInfo.attach('recorded-transfer-duplicate-dialog-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })

  await dialog.getByRole('button', { name: rec.duplicateConfirm }).click()
  await expect(dialog).toHaveCount(0)
  expect(bodies).toHaveLength(2)
  expect(bodies[1].acknowledgeRecordedTransfer).toBe(true)
  expect(deErrors.codes.BANK_DUPLICATE_MANUAL_PAYMENT).toBeTruthy()
  expect(errors).toEqual([])
})

test('undo of a linked transfer only removes the link', async ({ page }, testInfo) => {
  const matched = bankTransaction({
    id: 'tx-rec-2',
    status: 'MATCHED',
    version: 2,
    amount: '1336.32',
    remitter_name: 'Andrea Steiner',
    bank_ref: 'REF-REC-2',
    allocated_amount: '1336.32',
    unallocated_amount: '0.00',
    latest_allocation_amount: '1336.32',
    latest_allocation_invoice_number: 'RE-2026-0016',
    allocations: [
      {
        id: 'pay-1',
        invoice_id: 'inv-16',
        invoice_number: 'RE-2026-0016',
        customer_name: 'Andrea Steiner',
        amount: '1336.32',
        confirmed_by_name: 'Anna Buchhalterin',
        confirmed_at: '2026-11-03T09:00:00.000Z',
        recorded_transfer: true,
      },
    ],
  })
  await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
  await mockBankReconciliationApis(page, { transaction: matched, suggestions: [], transactionsFor: () => [matched] })
  await page.goto('/finance/bank-reconciliation')
  await page.getByRole('option', { name: /Andrea Steiner/ }).click()
  await page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(
    deFinance.bankReconciliation.undoDialog.linkedMessage
      .replace('{{remitter}}', 'Andrea Steiner')
      .replace('{{amount}}', '€ 1.336,32'),
  )
  await testInfo.attach('recorded-transfer-undo-link-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
