import { expect, test } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock'

const BLOCKED_SALE = {
  id: 'inv-trade-in-4361',
  number: 'RE-TRADE-IN-4361',
  kind: 'INVOICE' as const,
  date: '2026-12-10',
  partyName: 'Demo Buyer',
  grossTotal: '5000.00',
  href: '/invoices/inv-trade-in-4361',
  status: 'BLOCKED' as const,
  blockerCode: 'TRADE_IN_ACCOUNT_MISSING' as const,
}

test.describe('AUT-4361: a margin sale with trade-in names the missing account setting', () => {
  for (const width of [1280, 375]) {
    test(`${width}px DE: readiness names the trade-in account setting`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page, [BLOCKED_SALE], {
        session: { role: 'ADMIN' },
      })

      await page.goto('/finance/accounting-export-readiness')
      await page.waitForLoadState('networkidle')

      await expect(
        page.getByText(deFinance.accountingExportReadiness.blockers.TRADE_IN_ACCOUNT_MISSING).filter({ visible: true }).first(),
      ).toBeVisible()
      await page
        .getByText(deFinance.accountingExportReadiness.whatToDoLabel)
        .filter({ visible: true })
        .first()
        .click()
      const whatToDo = page
        .getByText(deFinance.accountingExportReadiness.whatToDo.TRADE_IN_ACCOUNT_MISSING)
        .filter({ visible: true })
        .first()
      await expect(whatToDo).toContainText('marginScheme.tradeInAccount')
      await whatToDo.scrollIntoViewIfNeeded()

      await testInfo.attach(`trade-in-account-missing-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      expect(failedResponses).toEqual([])
      expect(consoleErrors).toEqual([])
    })
  }
})
