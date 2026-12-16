import { expect, test, type Page, type TestInfo } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

async function mockFlagApis(page: Page) {
  await mockBankReconciliationApis(page, {
    transaction: bankTransaction({ id: 'tx-flag-1', bank_ref: 'REF-FLAG-1' }),
    suggestions: [
      {
        invoiceId: 'inv-1',
        invoiceNumber: 'RE-2026-0042',
        outstandingAmount: '1250.50',
        suggestedAmount: '1250.50',
        remainingInvoiceAmount: '0.00',
        unallocatedTransferAmount: '0.00',
        score: 100,
        reasons: [{ code: 'AMOUNT_EXACT', value: '1250.50' }],
      },
    ],
  })
  await mockManualMatchApis(page)
}

const manual = deFinance.bankReconciliation.manual
const CANDIDATE = {
  invoiceId: 'inv-0004',
  invoiceNumber: 'RE-2026-0004',
  customerName: 'Markus Gruber',
  outstandingAmount: '300.00',
  suggestedAmount: '300.00',
}

async function mockManualMatchApis(
  page: Page,
  candidates: { status: number; body: unknown } = { status: 200, body: { data: [CANDIDATE] } },
) {
  const base = '/api/bank-reconciliation/transactions/tx-flag-1'
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`${base}/candidates`), (route) =>
    route.fulfill(json(candidates.body, candidates.status)),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`${base}/confirm`), (route) =>
    route.fulfill(
      json({
        id: 'tx-flag-1',
        status: 'MATCHED',
        version: 2,
        unallocatedAmount: '0.00',
        allocations: [{ id: 'alloc-manual-1', invoiceId: 'inv-0004', amount: '120.50' }],
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`${base}/undo`), (route) =>
    route.fulfill(json({ id: 'tx-flag-1', status: 'UNMATCHED', version: 3, unallocatedAmount: '1250.50', allocations: [] })),
  )
}

async function attachShot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Bank reconciliation feature flag (AUT-1004 Scenario 5)', () => {
  test('flag OFF hides sidebar entry, Cmd+K navigation, and renders NotFoundPage on direct URL', async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'false')
    })

    await page.goto('/dashboard')
    await expect(page.locator('a[href="/settings"]')).toBeVisible()
    await expect(page.locator('a[href="/finance/bank-reconciliation"]')).toHaveCount(0)

    await page.keyboard.press('Control+k')
    const searchInput = page.getByPlaceholder(deNav.globalSearch.placeholder)
    await expect(searchInput).toBeVisible()
    await searchInput.fill(deNav.modules.bankReconciliation)
    await expect(page.getByRole('option', { name: new RegExp(deNav.modules.bankReconciliation) })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await page.goto('/finance/bank-reconciliation')
    await expect(page.getByRole('heading', { name: deNav.routeTitles.notFound })).toBeVisible()
    await testInfo.attach('bank-reconciliation-flag-off-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(page.getByRole('heading', { name: deNav.routeTitles.notFound })).toBeVisible()
    await testInfo.attach('bank-reconciliation-flag-off-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('flag ON shows sidebar entry, Cmd+K navigation/actions, and renders BankReconciliationPage', async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })
    await mockFlagApis(page)

    await page.goto('/dashboard')
    await expect(page.locator('a[href="/finance/bank-reconciliation"]')).toBeVisible()

    await page.keyboard.press('Control+k')
    const searchInput = page.getByPlaceholder(deNav.globalSearch.placeholder)
    await expect(searchInput).toBeVisible()
    await searchInput.fill(deNav.modules.bankReconciliation)
    await expect(page.getByRole('option', { name: new RegExp(deNav.modules.bankReconciliation) })).toBeVisible()
    await page.keyboard.press('Escape')

    await page.goto('/finance/bank-reconciliation')
    await expect(page.getByRole('heading', { level: 1, name: deFinance.bankReconciliation.title })).toBeVisible()
    await expect(page.getByText('RE-2026-0042').first()).toBeVisible()
    await testInfo.attach('bank-reconciliation-flag-on-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(page.getByRole('heading', { level: 1, name: deFinance.bankReconciliation.title })).toBeVisible()
    await testInfo.attach('bank-reconciliation-flag-on-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Bank reconciliation hard reload (AUT-1089)', () => {
  test('WHEN /finance/bank-reconciliation is hard-reloaded with flag ON THEN it never flashes 404 before settling', async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })
    let releaseTransactions!: () => void
    const transactionsGate = new Promise<void>((resolve) => {
      releaseTransactions = resolve
    })
    let gatedOnce = false

    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), async (route) => {
      if (!gatedOnce) {
        gatedOnce = true
        await transactionsGate
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'tx-reload-1',
              legal_entity_id: 'le-1',
              import_id: 'imp-1',
              receiving_iban: 'AT611904300234573201',
              booking_date: '2026-11-10',
              value_date: '2026-11-10',
              amount: '1250.50',
              currency: 'EUR',
              is_credit: true,
              non_eur: false,
              remitter_name: 'Max Mustermann',
              remitter_iban_last4: '4321',
              reference_text: 'Rechnung RE-2026-0042',
              bank_ref: 'REF-RELOAD-1',
              status: 'UNMATCHED',
              version: 1,
              createdAt: '2026-11-10T10:00:00.000Z',
            },
          ],
          meta: { nextCursor: null, hasNextPage: false },
        }),
      })
    })
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-reload-1/suggestions'),
      async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
      },
    )

    await page.goto('/finance/bank-reconciliation')
    await expect(page.getByRole('heading', { level: 1, name: deFinance.bankReconciliation.title })).toBeVisible()
    await expect(page.getByRole('heading', { name: deNav.routeTitles.notFound })).toHaveCount(0)

    gatedOnce = false
    const reloadGate = new Promise<void>((resolve) => {
      releaseTransactions = resolve
    })
    await page.unroute(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), async (route) => {
      if (!gatedOnce) {
        gatedOnce = true
        await reloadGate
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'tx-reload-1',
              legal_entity_id: 'le-1',
              import_id: 'imp-1',
              receiving_iban: 'AT611904300234573201',
              booking_date: '2026-11-10',
              value_date: '2026-11-10',
              amount: '1250.50',
              currency: 'EUR',
              is_credit: true,
              non_eur: false,
              remitter_name: 'Max Mustermann',
              remitter_iban_last4: '4321',
              reference_text: 'Rechnung RE-2026-0042',
              bank_ref: 'REF-RELOAD-1',
              status: 'UNMATCHED',
              version: 1,
              createdAt: '2026-11-10T10:00:00.000Z',
            },
          ],
          meta: { nextCursor: null, hasNextPage: false },
        }),
      })
    })

    await page.reload()
    await expect(page.getByRole('heading', { name: deNav.routeTitles.notFound })).toHaveCount(0)
    releaseTransactions()

    await expect(page.getByRole('heading', { level: 1, name: deFinance.bankReconciliation.title })).toBeVisible()
    await expect(page.getByText('RE-2026-0042').first()).toBeVisible()
    await testInfo.attach('bank-reconciliation-hard-reload-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(page.getByRole('heading', { level: 1, name: deFinance.bankReconciliation.title })).toBeVisible()
    await testInfo.attach('bank-reconciliation-hard-reload-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Bank reconciliation manual invoice search (AUT-1314)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })
  })

  test('picks another invoice despite an existing suggestion, confirms with Enter and undoes it', async ({ page }, testInfo) => {
    const errors = watchBankErrors(page)
    await mockFlagApis(page)
    await page.goto('/finance/bank-reconciliation')
    await expect(page.getByText('RE-2026-0042').first()).toBeVisible()

    await page.keyboard.press('/')
    const search = page.getByRole('searchbox', { name: manual.searchLabel })
    await expect(search).toBeFocused()
    await search.fill('0004')
    await page.getByRole('button', { name: /RE-2026-0004/ }).click()
    const amount = page.getByLabel(manual.amountLabel)
    await expect(amount).toHaveValue('300,00')
    await expect(page.getByRole('button', { name: /RE-2026-0004/ })).toHaveAttribute('aria-pressed', 'true')
    await attachShot(page, testInfo, 'bank-manual-match-picked-with-suggestion-de-1280')

    const confirmRequest = page.waitForRequest((request) => request.url().endsWith('/confirm'))
    await amount.fill('120,50')
    await amount.press('Enter')
    expect((await confirmRequest).postDataJSON()).toEqual({
      transactionVersion: 1,
      allocations: [{ invoiceId: 'inv-0004', amount: '120.50' }],
      source: 'MANUAL',
    })

    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'RE-2026-0004' })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveAttribute('data-mounted', 'true')
    await expect(toast.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })).toBeVisible()
    // Wait until the slide-in animation has finished and the toast lies inside the viewport.
    await expect
      .poll(async () => {
        const box = await toast.boundingBox()
        const viewport = page.viewportSize()
        return Boolean(box && viewport && box.y >= 0 && box.y + box.height <= viewport.height)
      })
      .toBe(true)
    await page.waitForTimeout(500)
    await testInfo.attach('bank-manual-match-confirmed-undo-toast-de-1280', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    const undoRequest = page.waitForRequest((request) => request.url().endsWith('/undo'))
    await toast.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }).click()
    expect((await undoRequest).postDataJSON()).toEqual({ expectedVersion: 2, allocationId: 'alloc-manual-1' })
    await expect(
      page.locator('[data-sonner-toast]').filter({ hasText: deFinance.bankReconciliation.toast.undone }),
    ).toBeVisible()
    expect(errors).toEqual([])
  })

  test('blocks an amount above the open amount with plain text at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockFlagApis(page)
    await page.goto('/finance/bank-reconciliation')
    await page.getByRole('option').first().click()
    await page.getByRole('searchbox', { name: manual.searchLabel }).fill('Gruber')
    await page.getByRole('button', { name: /RE-2026-0004/ }).click()
    await page.getByLabel(manual.amountLabel).fill('300,01')
    await expect(page.getByRole('alert')).toContainText('300,00')
    await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm })).toBeDisabled()
    await attachShot(page, testInfo, 'bank-manual-match-amount-too-high-de-375')
  })

  for (const width of [375, 1280]) {
    test(`AUT-2477 amount 1.234 shows the German field message and blocks confirming at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 800 })
      await mockFlagApis(page)
      await page.goto('/finance/bank-reconciliation')
      await page.getByRole('option').first().click()
      await page.getByRole('searchbox', { name: manual.searchLabel }).fill('Gruber')
      await page.getByRole('button', { name: /RE-2026-0004/ }).click()
      const amount = page.getByLabel(manual.amountLabel)
      await amount.fill('1.234')
      await expect(page.getByRole('alert')).toHaveText(manual.amountInvalid)
      await expect(amount).toHaveAttribute('aria-invalid', 'true')
      await expect(page.getByText(/regular expression/)).toHaveCount(0)
      await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm })).toBeDisabled()
      // The panel scrolls: bring the field, its message and the disabled confirm button into the screenshot.
      await page.getByRole('alert').scrollIntoViewIfNeeded()
      await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm })).toBeInViewport()
      await attachShot(page, testInfo, `bank-manual-match-amount-invalid-de-${width}`)
    })
  }

  for (const [name, candidates, message] of [
    ['no-results', { status: 200, body: { data: [] } }, manual.noResults],
    ['search-error', { status: 500, body: { message: 'boom' } }, manual.searchFailed],
  ] as const) {
    test(`shows the ${name} state of the search`, async ({ page }, testInfo) => {
      await mockFlagApis(page)
      await mockManualMatchApis(page, candidates)
      await page.goto('/finance/bank-reconciliation')
      await page.getByRole('searchbox', { name: manual.searchLabel }).fill('zzz')
      await expect(page.getByText(message)).toBeVisible()
      await attachShot(page, testInfo, `bank-manual-match-${name}-de-1280`)
    })
  }
})
