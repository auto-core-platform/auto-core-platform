import { expect, test, type Page } from '@playwright/test'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import { bankTransaction, mockBankReconciliationApis } from './pom/bank-reconciliation-mocks'

async function loginAs(page: Page, role: 'ACCOUNTING' | 'SALES') {
  await page.addInitScript((activeRole) => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    window.localStorage.setItem('e2e-active-role', activeRole)
  }, role)
}

test.describe('Bank reconciliation role access (AUT-1328)', () => {
  test('ACCOUNTING sees the menu entry and opens the reconciliation page', async ({ page }, testInfo) => {
    await loginAs(page, 'ACCOUNTING')
    await mockBankReconciliationApis(page, { transaction: bankTransaction({ id: 'tx-acct-1', bank_ref: 'REF-ACCT-1' }), suggestions: [] })

    await page.goto('/dashboard')
    const menuLink = page.locator('a[href="/finance/bank-reconciliation"]')
    await expect(menuLink).toBeVisible()
    await menuLink.scrollIntoViewIfNeeded()
    await testInfo.attach('bank-reconciliation-accounting-menu-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.setViewportSize({ width: 375, height: 812 })
    await page.getByRole('button', { name: deNav.phoneNav.more, exact: true }).click()
    await expect(menuLink).toBeVisible()
    await menuLink.scrollIntoViewIfNeeded()
    await testInfo.attach('bank-reconciliation-accounting-menu-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto('/finance/bank-reconciliation')
    await expect(page.getByRole('heading', { level: 1, name: deFinance.bankReconciliation.title })).toBeVisible()
    await testInfo.attach('bank-reconciliation-accounting-allowed-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(page.getByRole('heading', { level: 1, name: deFinance.bankReconciliation.title })).toBeVisible()
    await testInfo.attach('bank-reconciliation-accounting-allowed-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('a role without bank_reconciliation.read sees the no-access state, not "page not found"', async ({ page }, testInfo) => {
    await loginAs(page, 'SALES')
    await page.goto('/finance/bank-reconciliation')
    await expect(page.getByText(deCommon.access.none)).toBeVisible()
    await expect(page.getByRole('heading', { name: deNav.routeTitles.notFound })).toHaveCount(0)
    await testInfo.attach('bank-reconciliation-no-access-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(page.getByText(deCommon.access.none)).toBeVisible()
    await testInfo.attach('bank-reconciliation-no-access-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
