import { expect, test, type Page, type TestInfo } from './fixtures/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import {
  bankSuggestion,
  bankTransaction,
  mockBankReconciliationApis,
  mockFilterableBankList,
  watchBankErrors,
} from './pom/bank-reconciliation-mocks'

const t = deFinance.bankReconciliation
const rows = Array.from({ length: 50 }, (_, index) => {
  const n = String(index + 1).padStart(2, '0')
  return bankTransaction({
    id: `tx-${n}`,
    remitter_name: `Kunde ${n}`,
    reference_text: `Zahlung ${n} Werkstattrechnung`,
    bank_ref: `REF-${n}`,
    amount: `${100 + index}.50`,
  })
})

const suggestions = (count: number, amount = '149.50') =>
  Array.from({ length: count }, (_, index) =>
    bankSuggestion(`inv-${index + 1}`, `RE-2026-000${index + 1}`, amount, 90 - index),
  )

async function openDesktop(page: Page, { suggestionCount = 1, listRows = rows, amount = '149.50' } = {}) {
  await page.addInitScript(() => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
  })
  await mockBankReconciliationApis(page, { transaction: rows[0] as { id: string }, suggestions: [] })
  await mockFilterableBankList(page, listRows)
  await page.route(/\/api\/bank-reconciliation\/transactions\/[^/]+\/suggestions$/, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ data: suggestions(suggestionCount, amount), referencedInvoices: [], recordedTransfers: [] }),
    }),
  )
  await page.goto('/finance/bank-reconciliation')
}

const row = (page: Page, id: string) => page.locator(`[role="option"][data-row-id="${id}"]`)
const detail = (page: Page) => page.getByTestId('bank-detail-column')
const confirmButton = (page: Page) => page.locator('[data-action-id="bankTransaction.confirm"]')
const suggestionCard = (page: Page, index: number) => detail(page).locator(`[data-suggestion-card="${index}"]`)

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

const pageScroll = (page: Page) => page.evaluate(() => window.scrollY)

test.describe('Bank reconciliation desktop workspace (AUT-2919)', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('first row starts above 400px and the filters share one row', async ({ page }, testInfo) => {
    const problems = watchBankErrors(page)
    await openDesktop(page)
    await expect(row(page, 'tx-01')).toBeVisible()
    await expect(page.getByTestId('bank-import-account')).toHaveCount(1)
    await expect.poll(async () => (await row(page, 'tx-01').boundingBox())?.y ?? 999).toBeLessThan(400)
    await expect(async () => {
      const search = await page.getByRole('searchbox', { name: t.filter.searchLabel }).boundingBox()
      const dateTo = await page.getByLabel(t.filter.dateTo, { exact: true }).boundingBox()
      expect(Math.abs((search?.y ?? 0) - (dateTo?.y ?? 999))).toBeLessThan(10)
    }).toPass()
    await shot(page, testInfo, 'bank-desktop-first-row-de-1440')
    expect(problems).toEqual([])
  })

  test('the 50th row shows amount, suggestion and confirm without scrolling the page', async ({ page }, testInfo) => {
    const problems = watchBankErrors(page)
    await openDesktop(page)
    await row(page, 'tx-50').click()
    await expect(row(page, 'tx-50')).toBeInViewport()
    await expect(detail(page).getByText('€ 149,50', { exact: true }).first()).toBeInViewport()
    await expect(suggestionCard(page, 0)).toBeInViewport({ ratio: 1 })
    await expect(confirmButton(page)).toBeInViewport({ ratio: 1 })
    expect(await pageScroll(page)).toBe(0)
    await shot(page, testInfo, 'bank-desktop-row-50-de-1440')
    expect(problems).toEqual([])
  })

  test('long detail content scrolls inside the detail while the actions stay visible', async ({ page }, testInfo) => {
    const problems = watchBankErrors(page)
    await openDesktop(page, { suggestionCount: 3 })
    await expect(suggestionCard(page, 0)).toBeVisible()
    expect(await detail(page).evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0)
    await expect(confirmButton(page)).toBeInViewport({ ratio: 1 })

    // Key 3 picks the suggestion Enter would book: it is scrolled clear of the pinned actions.
    await page.keyboard.press('3')
    await expect(suggestionCard(page, 2)).toBeInViewport({ ratio: 1 })
    await expect(async () => {
      const card = await suggestionCard(page, 2).boundingBox()
      const actions = await detail(page).locator('[data-detail-actions]').boundingBox()
      expect((card?.y ?? 0) + (card?.height ?? 0)).toBeLessThanOrEqual((actions?.y ?? 0) + 1)
    }).toPass()
    await expect(confirmButton(page)).toBeInViewport({ ratio: 1 })
    expect(await pageScroll(page)).toBe(0)
    await shot(page, testInfo, 'bank-desktop-long-detail-de-1440')

    // Picking upwards again shows the whole first card, with its number and amount.
    await page.keyboard.press('1')
    await expect(suggestionCard(page, 0)).toBeInViewport({ ratio: 1 })

    // The next transaction starts at the top of its detail again.
    await row(page, 'tx-02').click()
    await expect.poll(() => detail(page).evaluate((el) => el.scrollTop)).toBe(0)
    expect(problems).toEqual([])
  })

  for (const [suggestionCount, state] of [
    [1, 'short'],
    [3, 'pinned'],
  ] as const) {
    test(`the undo toast stays clear of the next row's confirm button (${state} detail)`, async ({ page }, testInfo) => {
      const problems = watchBankErrors(page)
      // The amount of the first row, so it can be confirmed.
      await openDesktop(page, { suggestionCount, amount: '100.50' })
      await confirmButton(page).click()
      await expect(row(page, 'tx-02')).toHaveAttribute('aria-selected', 'true')
      await expect(suggestionCard(page, 0)).toBeVisible()
      const toast = page.locator('[data-sonner-toast]')
      await expect(toast).toHaveAttribute('data-mounted', 'true')
      await toast.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
      await expect(async () => {
        const toastBox = await toast.boundingBox()
        const buttonBox = await confirmButton(page).boundingBox()
        expect(toastBox).not.toBeNull()
        expect(buttonBox).not.toBeNull()
        expect((toastBox?.y ?? 0) + (toastBox?.height ?? 0)).toBeLessThanOrEqual(buttonBox?.y ?? 0)
      }).toPass()
      await shot(page, testInfo, `bank-desktop-toast-${state}-de-1440`)
      expect(problems).toEqual([])
    })
  }

  test('a partly matched transaction keeps confirm below undo, at the bottom edge', async ({ page }, testInfo) => {
    const partial = bankTransaction({
      id: 'tx-part',
      status: 'MATCHED',
      version: 2,
      amount: '251.40',
      allocated_amount: '204.00',
      unallocated_amount: '47.40',
      latest_allocation_amount: '204.00',
      latest_allocation_invoice_number: 'RE-2026-0006',
      allocations: [],
    })
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })
    await mockBankReconciliationApis(page, { transaction: partial, suggestions: suggestions(1, '47.40') })
    await page.goto('/finance/bank-reconciliation')
    await page.getByRole('tab', { name: t.filters.matched }).click()
    const undo = detail(page).locator('[data-action-id="bankTransaction.undo"]')
    await expect(confirmButton(page)).toBeInViewport({ ratio: 1 })
    // At the end of the content both action rows are in their natural order, whether or not it overflows.
    await detail(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await expect(async () => {
      const confirmBox = await confirmButton(page).boundingBox()
      const undoBox = await undo.boundingBox()
      expect((undoBox?.y ?? 999) + (undoBox?.height ?? 0)).toBeLessThanOrEqual(confirmBox?.y ?? 0)
      expect(confirmBox?.y ?? 0).toBeGreaterThan(764)
    }).toPass()
    await shot(page, testInfo, 'bank-desktop-partial-actions-de-1440')
  })

  test('arrow keys keep the selected row visible in the list', async ({ page }, testInfo) => {
    await openDesktop(page)
    await expect(confirmButton(page)).toBeVisible()
    for (let step = 0; step < 15; step += 1) await page.keyboard.press('ArrowDown')
    await expect(row(page, 'tx-16')).toHaveAttribute('aria-selected', 'true')
    await expect(row(page, 'tx-16')).toBeInViewport({ ratio: 1 })
    await expect(confirmButton(page)).toBeInViewport({ ratio: 1 })
    expect(await pageScroll(page)).toBe(0)
    await shot(page, testInfo, 'bank-desktop-arrow-keys-de-1440')
  })

  test('empty list shows the empty state inside the workspace', async ({ page }, testInfo) => {
    const problems = watchBankErrors(page)
    await openDesktop(page, { listRows: [] })
    await expect(page.getByText(t.emptyTitle)).toBeInViewport()
    await shot(page, testInfo, 'bank-desktop-empty-de-1440')
    expect(problems).toEqual([])
  })

  test('a failed list shows the error and retry inside the workspace', async ({ page }, testInfo) => {
    await openDesktop(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    )
    await page.reload()
    await expect(page.getByText(t.loadFailed)).toBeInViewport({ timeout: 15_000 })
    await shot(page, testInfo, 'bank-desktop-load-error-de-1440')
  })

  test('English: 50th row keeps confirm visible', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await openDesktop(page)
    await row(page, 'tx-50').click()
    await expect(page.getByRole('button', { name: enFinance.bankReconciliation.actions.confirm })).toBeInViewport()
    await shot(page, testInfo, 'bank-desktop-row-50-en-1440')
  })
})

for (const viewport of [
  { width: 768, height: 1024 },
  { width: 375, height: 812 },
]) {
  test(`${viewport.width}px: the page scrolls as before and the detail opens as a sheet`, async ({ page }, testInfo) => {
    const problems = watchBankErrors(page)
    await page.setViewportSize(viewport)
    await openDesktop(page)
    await expect(row(page, 'tx-01')).toBeVisible()
    const column = page.getByTestId('bank-list-column')
    expect(await column.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
    await row(page, 'tx-50').click()
    await expect(page.getByTestId('bank-detail-sheet')).toBeVisible()
    await expect(page.getByTestId('bank-detail-sheet').locator('[data-action-id="bankTransaction.confirm"]')).toBeInViewport()
    await shot(page, testInfo, `bank-compact-sheet-row-50-de-${viewport.width}`)
    expect(problems).toEqual([])
  })
}
