import { expect, test } from '@playwright/test'
import { bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

async function openPage(page: import('@playwright/test').Page, overrides: Record<string, unknown>) {
  const errors = watchBankErrors(page)
  await page.addInitScript(() => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
  })
  await mockBankReconciliationApis(page, {
    transaction: bankTransaction({ id: 'tx-debit-1', amount: '120.00', is_credit: false, status: 'IGNORED', ...overrides }),
    suggestions: [],
  })
  await page.goto(overrides.status === 'UNMATCHED' ? '/finance/bank-reconciliation' : '/finance/bank-reconciliation?status=IGNORED')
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
