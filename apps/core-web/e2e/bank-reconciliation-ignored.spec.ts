import { expect, test, type Page } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankTransaction, mockBankTransactionSummary } from './pom/bank-reconciliation-mocks'

const CREDIT = bankTransaction({
  id: 'tx-ign-credit',
  amount: '99.99',
  status: 'IGNORED',
  version: 2,
  bank_ref: 'REF-IGN-C',
  reference_text: 'Privat',
  ignored_reason: 'Private Einzahlung',
  ignored_by: 'buchhaltung@example.com',
  ignored_at: '2026-11-12T09:30:00.000Z',
})
const DEBIT = bankTransaction({
  id: 'tx-ign-debit',
  amount: '120.00',
  is_credit: false,
  status: 'IGNORED',
  bank_ref: 'REF-IGN-D',
  remitter_name: 'Stadtwerke',
  reference_text: 'Strom Dezember',
  ignored_reason: null,
  ignored_by: null,
  ignored_at: null,
})

function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(message.text())
    }
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/bank-reconciliation') && response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`)
    }
  })
  return errors
}

test.describe('Bank reconciliation ignored tab (AUT-1321)', () => {
  test('credits show reason, user and time; skipped debits are a separate view', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })
    await mockBankTransactionSummary(page, 0)
    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/imports/accounts'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), (route) => {
      const debit = new URL(route.request().url()).searchParams.get('direction') === 'DEBIT'
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [debit ? DEBIT : CREDIT], meta: { nextCursor: null, hasNextPage: false } }),
      })
    })

    await page.goto('/finance/bank-reconciliation?status=IGNORED')
    const detail = page.getByTestId('bank-ignored-detail')
    await expect(detail).toContainText('Private Einzahlung')
    await expect(detail).toContainText('buchhaltung@example.com')
    await expect(page.getByText('Strom Dezember')).toHaveCount(0)
    await testInfo.attach('ignored-credit-reason-user-time-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(detail).toBeVisible()
    await testInfo.attach('ignored-credit-reason-user-time-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    const debitsToggle = page.getByRole('button', { name: deFinance.bankReconciliation.ignored.debits })
    await debitsToggle.click()
    await expect(debitsToggle).toHaveAttribute('aria-pressed', 'true')
    // Let the colour transition finish so the active toggle is readable in the screenshot.
    await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)))
    await expect(page.getByTestId('bank-debit-note')).toHaveText(deFinance.bankReconciliation.ignored.debitNote)
    await expect(page.getByText('Strom Dezember').first()).toBeVisible()
    await testInfo.attach('ignored-debit-separate-view-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})
