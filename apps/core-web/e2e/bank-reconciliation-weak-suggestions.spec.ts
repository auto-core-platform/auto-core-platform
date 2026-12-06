import { expect, test, type Page } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'

const TX = {
  id: 'tx-weak-1',
  legal_entity_id: 'le-1',
  import_id: 'imp-1',
  receiving_iban: 'AT611904300234573201',
  booking_date: '2026-11-10',
  value_date: '2026-11-10',
  amount: '400.00',
  currency: 'EUR',
  is_credit: true,
  non_eur: false,
  remitter_name: 'Andrea Steiner',
  remitter_iban_last4: '4321',
  reference_text: 'RE-2026-0009 Anzahlung',
  bank_ref: 'REF-WEAK-1',
  status: 'UNMATCHED',
  version: 1,
  createdAt: '2026-11-10T10:00:00.000Z',
}

async function mockApis(page: Page, confirmCalls: string[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [TX], meta: { nextCursor: null, hasNextPage: false } }),
    })
  })
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${TX.id}/suggestions`),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              invoiceId: 'inv-10',
              invoiceNumber: 'RE-2026-0010',
              outstandingAmount: '19900.00',
              suggestedAmount: '400.00',
              remainingInvoiceAmount: '19500.00',
              unallocatedTransferAmount: '0.00',
              score: 5,
              reasons: [{ code: 'NAME_SIMILAR', value: 'Andrea Steiner' }],
            },
          ],
        }),
      })
    },
  )
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${TX.id}/confirm`),
    async (route) => {
      confirmCalls.push(route.request().url())
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: TX.id, status: 'MATCHED', version: 2, unallocatedAmount: '0.00', allocations: [] }),
      })
    },
  )
}

test.describe('Bank reconciliation weak suggestions (AUT-1316)', () => {
  test('Enter does not confirm a weak suggestion; explicit pick then Enter does', async ({ page }, testInfo) => {
    const confirmCalls: string[] = []
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })
    await mockApis(page, confirmCalls)

    await page.goto('/finance/bank-reconciliation')
    await expect(page.getByText('RE-2026-0010').first()).toBeVisible()
    await expect(page.getByText(deFinance.bankReconciliation.confidence.weak)).toBeVisible()
    await expect(page.getByText(deFinance.bankReconciliation.topSuggestionBadge)).toHaveCount(0)
    await expect(page.getByRole('alert').filter({ hasText: 'RE-2026-0009' })).toBeVisible()

    await page.keyboard.press('Enter')
    await expect(page.getByText(deFinance.bankReconciliation.weakNeedsSelection)).toBeVisible()
    expect(confirmCalls).toHaveLength(0)
    await testInfo.attach('weak-suggestion-enter-blocked-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await testInfo.attach('weak-suggestion-enter-blocked-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.keyboard.press('1')
    await page.keyboard.press('Enter')
    await expect.poll(() => confirmCalls.length).toBe(1)
  })
})
