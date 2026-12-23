import { expect, test, type Page } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

const DE = deFinance.bankReconciliation
const EN = enFinance.bankReconciliation
const CHF_AMOUNT = /CHF\s*500,00/

const CHF_TX = bankTransaction({
  id: 'tx-chf-1',
  amount: '500.00',
  currency: 'CHF',
  non_eur: true,
  remitter_name: 'Schweizer Kunde AG',
  reference_text: 'RE-2026-0049',
  bank_ref: 'REF-CHF-1',
  allocated_amount: '0.00',
  unallocated_amount: '500.00',
})

const IGNORED_CHF_TX = {
  ...CHF_TX,
  status: 'IGNORED',
  ignored_reason: 'Keine Rechnung in ACP',
  ignored_by: 'anna@example.test',
  ignored_at: '2026-11-11T08:00:00.000Z',
}

type OpenOptions = {
  transaction?: typeof CHF_TX
  foreignCount?: number
  path?: string
  language?: 'en'
}

async function open(page: Page, options: OpenOptions = {}) {
  const { transaction = CHF_TX, foreignCount = 1, path = '/finance/bank-reconciliation', language } = options
  const errors = watchBankErrors(page)
  await page.addInitScript((lng) => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    if (lng) window.localStorage.setItem('acp:ui-language', lng)
  }, language)
  await mockBankReconciliationApis(page, { transaction, suggestions: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/summary'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        unmatchedCount: 8,
        unmatchedOpenAmount: '1250.50',
        unmatchedForeignCount: foreignCount,
        matchedCount: 0,
        ignoredCount: 1,
        followUpCount: 1,
      }),
    }),
  )
  await page.goto(path)
  await expect(page.getByText('Schweizer Kunde AG').first()).toBeVisible()
  return errors
}

async function expectReasonInsteadOfMatching(page: Page, copy: typeof DE) {
  const notice = page.getByTestId('bank-foreign-currency')
  await expect(notice).toContainText(copy.foreignCurrency.title)
  await expect(notice).toContainText(copy.foreignCurrency.nextStep)
  await expect(page.getByText(copy.suggestionsHeading)).toHaveCount(0)
  await expect(page.getByRole('searchbox', { name: copy.manual.searchLabel })).toHaveCount(0)
  await expect(page.getByRole('button', { name: copy.actions.confirm, exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: copy.actions.ignore })).toBeVisible()
}

test.describe('Bank reconciliation foreign currency (AUT-2920)', () => {
  test('list, detail and open sum name CHF and the reason (de, 1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = await open(page)

    await expect(page.getByRole('option').first()).toContainText(CHF_AMOUNT)
    await expect(page.getByTestId('bank-open-summary')).toContainText('+ 1 in Fremdwährung')
    await expectReasonInsteadOfMatching(page, DE)
    await expect(page.getByText(/€\s*500,00/)).toHaveCount(0)
    await testInfo.attach('foreign-currency-list-detail-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('the detail sheet shows the reason at 375px (de)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = await open(page)

    await page.getByRole('option').first().click()
    await expect(page.getByTestId('bank-detail-sheet')).toContainText(CHF_AMOUNT)
    await expectReasonInsteadOfMatching(page, DE)
    const ignore = await page.getByRole('button', { name: DE.actions.ignore }).boundingBox()
    expect(ignore?.height).toBeGreaterThanOrEqual(44)
    await testInfo.attach('foreign-currency-detail-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('reason and open sum are translated (en, 1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = await open(page, { language: 'en' })

    await expect(page.getByTestId('bank-open-summary')).toContainText('+ 1 in foreign currency')
    await expectReasonInsteadOfMatching(page, EN)
    await testInfo.attach('foreign-currency-detail-en-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('the follow-up list shows the currency of the booking (de)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = await open(page)

    await page.getByRole('button', { name: new RegExp(`^${DE.accounting.open}`) }).click()
    const row = page.getByTestId('bank-follow-up-row')
    await expect(row).toContainText(CHF_AMOUNT)
    await expect(row).not.toContainText('€')
    await testInfo.attach('foreign-currency-follow-up-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('the undo dialog of an ignored booking shows the currency (de)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = await open(page, {
      transaction: IGNORED_CHF_TX,
      path: '/finance/bank-reconciliation?status=IGNORED',
    })

    await page.getByRole('button', { name: DE.actions.undo }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText(CHF_AMOUNT)
    await expect(dialog).not.toContainText('€')
    await testInfo.attach('foreign-currency-undo-dialog-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('a Euro booking keeps suggestions, search and a sum without addition (de)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = await open(page, {
      transaction: { ...CHF_TX, currency: 'EUR', non_eur: false },
      foreignCount: 0,
    })

    await expect(page.getByRole('searchbox', { name: DE.manual.searchLabel })).toBeVisible()
    await expect(page.getByText(DE.noSuggestions)).toBeVisible()
    await expect(page.getByTestId('bank-foreign-currency')).toHaveCount(0)
    await expect(page.getByTestId('bank-open-summary')).not.toContainText('Fremdwährung')
    await testInfo.attach('foreign-currency-none-euro-booking-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})
