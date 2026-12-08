import { expect, test } from '@playwright/test'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankTransaction, mockBankReconciliationApis } from './pom/bank-reconciliation-mocks'

const CASES = [
  { code: 'BANK_STATEMENT_UNKNOWN_ACCOUNT', file: 'foreign-account.xml', shot: 'upload-unknown-account' },
  { code: 'BANK_STATEMENT_UNSUPPORTED_FORMAT', file: 'bank-export.csv', shot: 'upload-unsupported-format' },
  { code: 'BANK_STATEMENT_EMPTY', file: 'empty.xml', shot: 'upload-empty-file' },
] as const

test.describe('Bank statement upload errors (AUT-1323)', () => {
  for (const { code, file, shot } of CASES) {
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 375, height: 812 },
    ]) {
      test(`${code} shows cause and next step at ${viewport.width}px`, async ({ page }, testInfo) => {
        await page.addInitScript(() => {
          window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
        })
        await page.setViewportSize(viewport)
        await mockBankReconciliationApis(page, {
          transaction: bankTransaction({ id: 'tx-up-1', bank_ref: 'REF-UP-1' }),
          suggestions: [],
        })
        await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/imports'), (route) =>
          route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({ statusCode: 400, code }),
          }),
        )
        await page.goto('/finance/bank-reconciliation')

        await page
          .getByLabel(deFinance.bankReconciliation.aria.uploadInput)
          .setInputFiles({ name: file, mimeType: 'application/octet-stream', buffer: Buffer.from('x') })

        const toastItem = page.locator('[data-sonner-toast]').filter({ hasText: deErrors.codes[code] })
        await expect(toastItem).toBeVisible()
        if (code === 'BANK_STATEMENT_UNKNOWN_ACCOUNT') {
          await expect(
            toastItem.getByRole('button', { name: deFinance.bankReconciliation.openLegalEntitySettings }),
          ).toBeVisible()
        }
        await testInfo.attach(`${shot}-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }
  }
})
