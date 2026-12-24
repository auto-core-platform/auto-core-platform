import { expect, test, type Page, type TestInfo } from './fixtures/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

const TX = bankTransaction({
  id: 'tx-legacy-1',
  amount: '450.00',
  remitter_name: 'Franz Huber',
  reference_text: 'RE-A-1001',
  bank_ref: 'REF-LEGACY-1',
})

const ITEM = { id: 'legacy-1', docNo: 'RE-A-1001', customerName: 'Franz Huber', remainingAmount: '450.00' }

type Options = { items?: unknown[]; fileStatus?: number; lang?: 'en' }

async function open(page: Page, { items = [ITEM], fileStatus = 200, lang }: Options = {}) {
  const filed: unknown[] = []
  const undone: unknown[] = []
  await page.addInitScript((language) => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    if (language) window.localStorage.setItem('acp:ui-language', language)
  }, lang ?? null)
  await mockBankReconciliationApis(page, {
    transaction: TX,
    suggestions: [],
    legacyOpenItems: items,
    onUndo: (body) => undone.push(body),
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${TX.id}/file-legacy`), (route) => {
    filed.push(route.request().postDataJSON())
    return route.fulfill({
      status: fileStatus,
      contentType: 'application/json',
      body: JSON.stringify(
        fileStatus === 200
          ? { id: TX.id, status: 'IGNORED', version: 2, unallocatedAmount: '450.00', allocations: [] }
          : { message: 'Conflict' },
      ),
    })
  })
  await page.goto('/finance/bank-reconciliation')
  return { filed, undone }
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Bank reconciliation: open item of the previous system (AUT-2978)', () => {
  test('names the item with customer and remaining amount and links the filtered list (de, 1280)', async ({
    page,
  }, testInfo) => {
    const errors = watchBankErrors(page)
    await open(page)
    const notice = page.locator('[data-legacy-open-items]')
    await expect(notice).toContainText('Altposten RE-A-1001, Franz Huber, Rest')
    await expect(notice).toContainText('450,00')
    await notice.getByRole('button', { name: deFinance.bankReconciliation.legacy.infoLabel }).click()
    await expect(page.getByRole('dialog')).toContainText(deFinance.bankReconciliation.legacy.settlementHint)
    await expect(notice.getByRole('link', { name: deFinance.bankReconciliation.legacy.open })).toHaveAttribute(
      'href',
      '/finance/legacy-open-items?search=RE-A-1001',
    )
    await attach(page, testInfo, 'legacy-open-item-hint-de-1280')
    expect(errors).toEqual([])
  })

  test('one click files the credit and undo restores it (de)', async ({ page }, testInfo) => {
    const errors = watchBankErrors(page)
    const calls = await open(page)
    await page.getByRole('button', { name: deFinance.bankReconciliation.legacy.file }).click()
    const toast = page.getByText(deFinance.bankReconciliation.legacy.filed.replace('{{number}}', 'RE-A-1001'))
    await expect(toast).toBeVisible()
    expect(calls.filed).toEqual([{ expectedVersion: 1, legacyDocumentId: 'legacy-1' }])
    await attach(page, testInfo, 'legacy-open-item-filed-toast-de-1280')

    await page.locator('[data-sonner-toast]').getByRole('button', { name: deFinance.bankReconciliation.actions.undo }).click()
    await expect(page.getByText(deFinance.bankReconciliation.toast.undoneIgnore)).toBeVisible()
    expect(calls.undone).toEqual([{ expectedVersion: 2 }])
    expect(errors).toEqual([])
  })

  test('filed credit shows reason and number in the ignored tab (de)', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
    await mockBankReconciliationApis(page, {
      transaction: bankTransaction({
        ...TX,
        status: 'IGNORED',
        version: 2,
        ignored_reason: 'Altposten Vorsystem',
        ignored_legacy_doc_no: 'RE-A-1001',
        ignored_at: '2026-11-10T10:00:00.000Z',
      }) as { id: string },
      suggestions: [],
    })
    await page.goto('/finance/bank-reconciliation?status=IGNORED')
    await expect(page.getByTestId('bank-ignored-detail')).toContainText(
      deFinance.bankReconciliation.legacy.reason.replace('{{number}}', 'RE-A-1001'),
    )
    await attach(page, testInfo, 'legacy-open-item-ignored-reason-de-1280')
  })

  test('refused filing shows an error and keeps the credit open (de)', async ({ page }, testInfo) => {
    await open(page, { fileStatus: 409 })
    await page.getByRole('button', { name: deFinance.bankReconciliation.legacy.file }).click()
    await expect(page.locator('[data-sonner-toast]')).toBeVisible()
    await expect(page.locator('[data-legacy-open-items]')).toBeVisible()
    await attach(page, testInfo, 'legacy-open-item-conflict-de-1280')
  })

  test('empty state: no hint without a matching item', async ({ page }, testInfo) => {
    await open(page, { items: [] })
    await expect(page.getByText(deFinance.bankReconciliation.noSuggestions)).toBeVisible()
    await expect(page.locator('[data-legacy-open-items]')).toHaveCount(0)
    await attach(page, testInfo, 'legacy-open-item-none-de-1280')
  })

  test('English copy', async ({ page }, testInfo) => {
    await open(page, { lang: 'en' })
    const notice = page.locator('[data-legacy-open-items]')
    await expect(notice).toContainText('Legacy item RE-A-1001, Franz Huber, remaining')
    await expect(notice.getByRole('button', { name: enFinance.bankReconciliation.legacy.file })).toBeVisible()
    await notice.getByRole('button', { name: enFinance.bankReconciliation.legacy.infoLabel }).click()
    await expect(page.getByRole('dialog')).toContainText(enFinance.bankReconciliation.legacy.settlementHint)
    await attach(page, testInfo, 'legacy-open-item-hint-en-1280')
  })

  test('is usable at 375px with 44px targets', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await open(page)
    await page.getByRole('option').first().click()
    const button = page.getByRole('button', { name: deFinance.bankReconciliation.legacy.file })
    await button.scrollIntoViewIfNeeded()
    const link = page.getByRole('link', { name: deFinance.bankReconciliation.legacy.open })
    const info = page.getByRole('button', { name: deFinance.bankReconciliation.legacy.infoLabel })
    for (const target of [button, link, info]) {
      await expect.poll(async () => Math.round((await target.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    }
    await attach(page, testInfo, 'legacy-open-item-hint-de-375')
  })
})
