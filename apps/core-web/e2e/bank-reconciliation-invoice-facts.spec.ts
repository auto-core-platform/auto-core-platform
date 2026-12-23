import { expect, test, type Page, type TestInfo } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankSuggestion, bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

const copy = deFinance.bankReconciliation
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
const german = (iso: string) => iso.split('-').reverse().join('.')

const OVERDUE = day(-20)
const UPCOMING = day(10)

const hit = (id: string, number: string, customerName: string, dueDate: string) => ({
  ...bankSuggestion(id, number, '250.00', 5, [{ code: 'NAME_SIMILAR', value: customerName }]),
  customerName,
  invoiceDate: day(-34),
  dueDate,
})

async function open(page: Page, language: 'de' | 'en' = 'de') {
  const problems = watchBankErrors(page)
  await page.addInitScript((lng) => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    window.localStorage.setItem('acp:ui-language', lng)
  }, language)
  await mockBankReconciliationApis(page, {
    transaction: bankTransaction({ id: 'tx-facts-1', amount: '250.00', remitter_name: 'Johanna Huber', reference_text: 'Danke' }),
    suggestions: [
      hit('inv-old', 'RE-2026-0029', 'Johanna Huber-Obermayer Karosseriebau', OVERDUE),
      hit('inv-new', 'RE-2026-0031', 'Johanna Huber', UPCOMING),
    ],
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-facts-1/candidates'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            invoiceId: 'inv-0004',
            invoiceNumber: 'RE-2026-0004',
            customerName: 'Gerhard Moser',
            invoiceDate: day(-34),
            dueDate: OVERDUE,
            outstandingAmount: '300.00',
            suggestedAmount: '250.00',
          },
        ],
      }),
    }),
  )
  await page.goto('/finance/bank-reconciliation')
  return problems
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

test.describe('Bank reconciliation invoice facts (AUT-2918)', () => {
  test('card and search hit show customer, invoice date and due date, overdue in red', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const problems = await open(page)

    const overdue = page.locator('[data-suggestion-card="0"]')
    await expect(overdue).toContainText('Johanna Huber-Obermayer Karosseriebau')
    await expect(overdue).toContainText(german(day(-34)))
    await expect(overdue.locator('[data-overdue="true"]')).toContainText(`überfällig seit ${german(OVERDUE)}`)
    await expect(page.locator('[data-suggestion-card="1"] [data-overdue="false"]')).toContainText(
      `fällig ${german(UPCOMING)}`,
    )
    await attach(page, testInfo, 'bank-invoice-facts-cards-de-1280')

    await page.getByRole('searchbox', { name: copy.manual.searchLabel }).fill('Moser')
    const row = page.getByRole('button', { name: /RE-2026-0004/ })
    await expect(row).toContainText('Gerhard Moser')
    await expect(row).toContainText(german(day(-34)))
    await expect(row).toContainText(german(OVERDUE))
    await row.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'bank-invoice-facts-search-de-1280')
    expect(problems).toEqual([])
  })

  test('the number opens the invoice in a new tab and keeps the picked card', async ({ page, context }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const problems = await open(page)

    // Clicking the card body (not the number) picks it.
    await page.locator('[data-suggestion-card="1"] [data-invoice-facts]').click()
    await expect(page.locator('[data-suggestion-card="1"]')).toHaveClass(/border-foreground/)

    const popupPromise = context.waitForEvent('page')
    await page.getByRole('link', { name: 'RE-2026-0029 in neuem Tab öffnen' }).click()
    const popup = await popupPromise
    expect(new URL(popup.url()).pathname).toBe('/sales/invoices/inv-old')
    await popup.close()

    expect(new URL(page.url()).pathname).toBe('/finance/bank-reconciliation')
    await expect(page.locator('[data-suggestion-card="1"]')).toHaveClass(/border-foreground/)
    await expect(page.locator('[data-suggestion-card="0"]')).not.toHaveClass(/border-foreground/)
    await attach(page, testInfo, 'bank-invoice-facts-new-tab-keeps-selection-de-1280')
    expect(problems).toEqual([])
  })

  for (const language of ['de', 'en'] as const) {
    test(`390px: card and search hit do not overflow (${language})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 390, height: 844 })
      const problems = await open(page, language)
      const labels = (language === 'de' ? deFinance : enFinance).bankReconciliation
      await page.getByRole('option', { name: /Johanna Huber/ }).click()
      const link = page.getByRole('link', { name: labels.facts.openInNewTab.replace('{{number}}', 'RE-2026-0029') })
      await expect(link).toBeVisible()
      await expect.poll(async () => (await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expect.poll(() => noOverflow(page)).toBe(true)
      await page.locator('[data-suggestion-card="0"]').scrollIntoViewIfNeeded()
      await attach(page, testInfo, `bank-invoice-facts-cards-${language}-390`)

      await page.getByRole('searchbox', { name: labels.manual.searchLabel }).fill('Moser')
      const row = page.getByRole('button', { name: /RE-2026-0004/ })
      await row.scrollIntoViewIfNeeded()
      await expect.poll(() => noOverflow(page)).toBe(true)
      for (const card of await page.locator('[data-suggestion-card]').all()) {
        await expect.poll(() => card.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
      }
      await attach(page, testInfo, `bank-invoice-facts-search-${language}-390`)
      expect(problems).toEqual([])
    })
  }
})
