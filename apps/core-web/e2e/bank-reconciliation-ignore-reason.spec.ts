import { expect, test } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import { DE_SHELL } from './helpers/de-shell'
import { AutoCorePage } from './pom/AutoCorePage'
import { bankTransaction, mockBankReconciliationApis } from './pom/bank-reconciliation-mocks'

const TX = bankTransaction({
  id: 'tx-ignore-1',
  amount: '99.99',
  remitter_name: 'Wiener Staedtische Versicherung AG',
  reference_text: 'Schadenfall 4711-2026 Kulanz',
  bank_ref: 'REF-IGN-1',
})

async function openPage(page: import('@playwright/test').Page, bodies: Array<{ reason?: string }>) {
  await page.addInitScript(() => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
  })
  await mockBankReconciliationApis(page, { transaction: TX, suggestions: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-ignore-1/ignore'), (route) => {
    bodies.push(route.request().postDataJSON())
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ id: 'tx-ignore-1', status: 'IGNORED', version: 2, unallocatedAmount: '99.99', allocations: [] }),
    })
  })
  await page.goto('/finance/bank-reconciliation')
  await expect(page.getByText('Wiener Staedtische Versicherung AG').first()).toBeVisible()
}

test.describe('Bank reconciliation ignore reason (AUT-1320)', () => {
  test('I, 2, Enter ignores with the chosen quick reason (de, 1280)', async ({ page }, testInfo) => {
    const bodies: Array<{ reason?: string }> = []
    await openPage(page, bodies)

    await page.keyboard.press('i')
    await expect(page.getByRole('dialog', { name: deFinance.bankReconciliation.ignoreDialog.title })).toBeVisible()
    expect(bodies).toHaveLength(0)
    await page.keyboard.press('2')
    await testInfo.attach('ignore-reason-dialog-quick-reason-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.keyboard.press('Enter')

    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0].reason).toBe(deFinance.bankReconciliation.ignoreDialog.reasons.insuranceLeasing)
    await expect(page.getByText(deFinance.bankReconciliation.toast.ignored)).toBeVisible()
    await testInfo.attach('ignore-reason-saved-toast-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('dialog is usable at 375px and a free-text reason is sent (de)', async ({ page }, testInfo) => {
    const bodies: Array<{ reason?: string }> = []
    await page.setViewportSize({ width: 375, height: 812 })
    await openPage(page, bodies)

    await page.getByRole('button', { name: deFinance.bankReconciliation.actions.ignore }).click()
    const input = page.getByRole('textbox', { name: deFinance.bankReconciliation.ignoreDialog.customLabel })
    await expect(input).toBeVisible()
    const saveButton = page.getByRole('button', { name: deFinance.bankReconciliation.ignoreDialog.confirm })
    await expect(saveButton).toBeDisabled()
    await testInfo.attach('ignore-reason-dialog-empty-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await input.fill('Schadenfall 4711-2026 Kulanz')
    await input.press('Enter')

    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0].reason).toBe('Schadenfall 4711-2026 Kulanz')
  })

  test('English labels and no request on cancel (en, 1280)', async ({ page }, testInfo) => {
    const bodies: Array<{ reason?: string }> = []
    await openPage(page, bodies)
    await page.getByRole('button', { name: DE_SHELL.user.accountEmail }).click()
    await page.getByTestId('language-option-en').click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await page.keyboard.press('Escape')

    await page.keyboard.press('i')
    await expect(page.getByRole('dialog', { name: enFinance.bankReconciliation.ignoreDialog.title })).toBeVisible()
    await expect(page.getByText(enFinance.bankReconciliation.ignoreDialog.reasons.noInvoice)).toBeVisible()
    await testInfo.attach('ignore-reason-dialog-en-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(bodies).toHaveLength(0)
  })
})
