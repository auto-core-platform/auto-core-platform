import { expect, test, type Page, type TestInfo } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { bankSuggestion, bankTransaction, mockBankReconciliationApis, watchErrors } from './pom/bank-reconciliation-mocks'

const tx = bankTransaction({ id: 'tx-tie-1', amount: '3486.72', reference_text: 'Danke für die Reparatur' })
const reasons = [
  { code: 'AMOUNT_EXACT', value: '3486.72' },
  { code: 'NAME_SIMILAR', value: 'Max Mustermann' },
]
const tied = [
  bankSuggestion('inv-12', 'RE-2026-0012', '3486.72', 25, reasons),
  bankSuggestion('inv-21', 'RE-2026-0021', '3486.72', 25, reasons),
]
const hint = deFinance.bankReconciliation.tiedSuggestions.replace('{{count}}', '2')

async function openPage(page: Page, suggestions: unknown[], confirmed: unknown[]) {
  await page.addInitScript(() => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
  })
  await mockBankReconciliationApis(page, {
    transaction: tx,
    suggestions,
    onConfirm: (_url, body) => confirmed.push(body),
    transactionsFor: (status) => (confirmed.length > 0 || status !== 'UNMATCHED' ? [] : [tx]),
  })
  await page.goto('/finance/bank-reconciliation')
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Bank reconciliation with equally good matches (AUT-2917)', () => {
  for (const width of [375, 1280]) {
    test(`${width}px: a tie preselects nothing and Enter books nothing until one is picked`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const problems = watchErrors(page)
      const confirmed: unknown[] = []
      await openPage(page, tied, confirmed)
      // Below lg the detail opens in a sheet.
      if (width < 1024) await page.locator('[role="option"][data-row-id="tx-tie-1"]').click()

      const confirm = page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm, exact: true })
      await confirm.scrollIntoViewIfNeeded()
      await expect(page.getByText(hint)).toBeInViewport()
      await expect(confirm).toBeDisabled()
      await page.locator('body').press('Enter')
      await expect(page.getByText(hint)).toBeVisible()
      expect(confirmed).toEqual([])
      await attach(page, testInfo, `bank-tie-nothing-preselected-de-${width}`)

      await page.locator('[data-suggestion-index="1"]').click()
      await expect(page.getByText(hint)).toHaveCount(0)
      await expect(confirm).toBeEnabled()
      await attach(page, testInfo, `bank-tie-picked-de-${width}`)
      // The compact sheet is used by touch; on desktop one Enter books the picked invoice.
      if (width < 1024) await confirm.click()
      else await page.keyboard.press('Enter')
      await expect.poll(() => confirmed).toMatchObject([{ invoiceId: 'inv-21' }])
      expect(problems).toEqual([])
    })
  }

  test('a clear best match is still confirmed with one Enter', async ({ page }, testInfo) => {
    const problems = watchErrors(page)
    const confirmed: unknown[] = []
    await openPage(page, [tied[0], { ...tied[1], score: 20 }], confirmed)
    await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm, exact: true })).toBeEnabled()
    await expect(page.getByText(hint)).toHaveCount(0)
    await attach(page, testInfo, 'bank-tie-clear-best-preselected-de-1280')
    await page.keyboard.press('Enter')
    await expect.poll(() => confirmed).toMatchObject([{ invoiceId: 'inv-12' }])
    await expect(page.getByText(deFinance.bankReconciliation.emptyTitle)).toBeVisible()
    await attach(page, testInfo, 'bank-tie-clear-best-confirmed-de-1280')
    expect(problems).toEqual([])
  })
})
