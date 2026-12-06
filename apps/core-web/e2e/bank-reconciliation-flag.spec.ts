import { expect, test, type Page, type TestInfo } from '@playwright/test'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'

async function mockBankReconciliationApis(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            id: 'tx-flag-1',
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
            bank_ref: 'REF-FLAG-1',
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
    AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-flag-1/suggestions'),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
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
        }),
      })
    },
  )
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

/** Console/page errors and failing bank API responses ("Failed to load resource" is noise from unmocked endpoints). */
function trackBankErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    if (response.url().includes('/api/bank-reconciliation/') && response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`)
    }
  })
  return errors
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
    await mockBankReconciliationApis(page)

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

test.describe('Bank reconciliation suggestion reasons (AUT-1004 Scenario 1)', () => {
  test('shows top suggestion with all four reason chips and alternatives 2-3', async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'tx-reason-1',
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
              bank_ref: 'REF-REASON-1',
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
      AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-reason-1/suggestions'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              {
                invoiceId: 'inv-1',
                invoiceNumber: 'RE-2026-0042',
                outstandingAmount: '1250.50',
                suggestedAmount: '1250.50',
                remainingInvoiceAmount: '0.00',
                unallocatedTransferAmount: '0.00',
                score: 100,
                reasons: [
                  { code: 'AMOUNT_EXACT', value: '1250.50' },
                  { code: 'INVOICE_NO_IN_REFERENCE', value: 'RE-2026-0042' },
                  { code: 'IBAN_SEEN_BEFORE', value: '4321' },
                  { code: 'NAME_SIMILAR', value: 'Max Mustermann' },
                ],
              },
              {
                invoiceId: 'inv-2',
                invoiceNumber: 'RE-2026-0041',
                outstandingAmount: '1250.50',
                suggestedAmount: '1250.50',
                remainingInvoiceAmount: '0.00',
                unallocatedTransferAmount: '0.00',
                score: 20,
                reasons: [{ code: 'AMOUNT_EXACT', value: '1250.50' }],
              },
              {
                invoiceId: 'inv-3',
                invoiceNumber: 'RE-2026-0040',
                outstandingAmount: '1200.00',
                suggestedAmount: '1200.00',
                remainingInvoiceAmount: '0.00',
                unallocatedTransferAmount: '50.50',
                score: 5,
                reasons: [{ code: 'NAME_SIMILAR', value: 'Max Mustermann' }],
              },
            ],
          }),
        })
      },
    )

    await page.goto('/finance/bank-reconciliation')
    await expect(page.getByRole('heading', { level: 1, name: deFinance.bankReconciliation.title })).toBeVisible()
    const topSuggestion = page.locator('[data-suggestion-index="0"]')
    await expect(topSuggestion.getByText(/^Betrag\s*€\s*1\.250,50$/)).toBeVisible()
    await expect(topSuggestion.getByText('Rechnung RE-2026-0042')).toBeVisible()
    await expect(topSuggestion.getByText('IBAN •••• 4321')).toBeVisible()
    await expect(topSuggestion.getByText('Name Max Mustermann')).toBeVisible()
    await expect(page.getByText('RE-2026-0041')).toBeVisible()
    await expect(page.getByText('RE-2026-0040')).toBeVisible()

    await testInfo.attach('bank-reconciliation-reasons-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await page.getByRole('heading', { name: deFinance.bankReconciliation.suggestionsHeading }).scrollIntoViewIfNeeded()
    await expect(topSuggestion.getByText('Rechnung RE-2026-0042')).toBeVisible()
    await expect(page.getByText('RE-2026-0040')).toBeVisible()
    await testInfo.attach('bank-reconciliation-reasons-de-375', {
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

test.describe('Bank reconciliation persistent undo UI (AUT-1098)', () => {
  test('shows persistent Undo control on Zugeordnet tab and confirmation dialog at desktop and 375px', async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })

    let undone = false
    const matchedRow = {
      id: 'tx-matched-1',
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
      bank_ref: 'REF-MATCHED-1',
      status: 'MATCHED',
      version: 2,
      createdAt: '2026-11-10T10:00:00.000Z',
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), async (route) => {
      const url = new URL(route.request().url())
      const status = url.searchParams.get('status') ?? 'UNMATCHED'
      if (status === 'MATCHED' && !undone) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [matchedRow],
            meta: { nextCursor: null, hasNextPage: false },
          }),
        })
        return
      }
      if (status === 'UNMATCHED' && undone) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [{ ...matchedRow, status: 'UNMATCHED', version: 3 }],
            meta: { nextCursor: null, hasNextPage: false },
          }),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false } }),
      })
    })

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-matched-1/suggestions'),
      async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-matched-1/undo'),
      async (route) => {
        undone = true
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'tx-matched-1',
            status: 'UNMATCHED',
            version: 3,
            unallocatedAmount: '1250.50',
            allocations: [],
          }),
        })
      },
    )

    await page.goto('/finance/bank-reconciliation')
    await page.getByRole('tab', { name: deFinance.bankReconciliation.filters.matched }).click()
    await expect(page.getByRole('option', { name: /Max Mustermann/i })).toBeVisible()

    const undoButton = page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })
    await expect(undoButton).toBeVisible()
    await testInfo.attach('bank-reconciliation-persistent-undo-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await undoButton.scrollIntoViewIfNeeded()
    await expect(undoButton).toBeVisible()
    await testInfo.attach('bank-reconciliation-persistent-undo-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await undoButton.click()
    const confirmUndoButton = page.getByRole('button', { name: deFinance.bankReconciliation.undoDialog.confirm })
    await expect(confirmUndoButton).toBeVisible()
    await testInfo.attach('bank-reconciliation-undo-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await confirmUndoButton.click()
    const undoneToast = page.getByText(deFinance.bankReconciliation.toast.undone)
    await expect(undoneToast).toBeVisible()
    await expect(page.getByRole('option', { name: /Max Mustermann/i })).toHaveCount(0)

    await page.getByRole('tab', { name: deFinance.bankReconciliation.filters.unmatched }).click()
    const restoredRow = page.getByRole('option', { name: /Max Mustermann/i })
    await expect(restoredRow).toBeVisible()
    await page.setViewportSize({ width: 1280, height: 720 })
    await expect(restoredRow).toBeVisible()
    await expect(undoneToast).toBeInViewport({ ratio: 1 })
    await testInfo.attach('bank-reconciliation-undo-confirmed-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await restoredRow.scrollIntoViewIfNeeded()
    await expect(restoredRow).toBeVisible()
    await expect(undoneToast).toBeInViewport({ ratio: 1 })
    await testInfo.attach('bank-reconciliation-undo-confirmed-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('shows error toast and keeps matched row on Zugeordnet when undo fails with 409 conflict', async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), async (route) => {
      const url = new URL(route.request().url())
      const status = url.searchParams.get('status') ?? 'UNMATCHED'
      if (status === 'MATCHED') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              {
                id: 'tx-matched-conflict-1',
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
                bank_ref: 'REF-CONFLICT-1',
                status: 'MATCHED',
                version: 2,
                createdAt: '2026-11-10T10:00:00.000Z',
              },
            ],
            meta: { nextCursor: null, hasNextPage: false },
          }),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false } }),
      })
    })

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-matched-conflict-1/undo'),
      async (route) => {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Version conflict' }),
        })
      },
    )

    await page.goto('/finance/bank-reconciliation')
    await page.getByRole('tab', { name: deFinance.bankReconciliation.filters.matched }).click()
    const matchedRow = page.getByRole('option', { name: /Max Mustermann/i })
    await expect(matchedRow).toBeVisible()

    await page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }).click()
    await page.getByRole('button', { name: deFinance.bankReconciliation.undoDialog.confirm }).click()

    const errorToast = page.getByText(deFinance.bankReconciliation.toast.undoFailed)
    await expect(errorToast).toBeVisible()
    await expect(matchedRow).toBeVisible()
    await testInfo.attach('bank-reconciliation-undo-conflict-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(errorToast).toBeVisible()
    await expect(matchedRow).toBeVisible()
    await testInfo.attach('bank-reconciliation-undo-conflict-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

function undoScenarioRow(id: string, status: 'UNMATCHED' | 'MATCHED' | 'IGNORED', version: number) {
  return {
    id,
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
    bank_ref: `REF-${id}`,
    status,
    version,
    createdAt: '2026-11-10T10:00:00.000Z',
  }
}

const emptyBankPage = { data: [], meta: { nextCursor: null, hasNextPage: false } }

function aut1100Row(id: string, remitterName: string, referenceText: string | null, bankRef: string) {
  return {
    id,
    legal_entity_id: 'le-1',
    import_id: 'imp-1',
    receiving_iban: 'AT611904300234573201',
    booking_date: '2026-11-10',
    value_date: '2026-11-10',
    amount: '1250.50',
    currency: 'EUR',
    is_credit: true,
    non_eur: false,
    remitter_name: remitterName,
    remitter_iban_last4: '4321',
    reference_text: referenceText,
    bank_ref: bankRef,
    status: 'UNMATCHED',
    version: 1,
    createdAt: '2026-11-10T10:00:00.000Z',
  }
}

const AUT_1100_SUGGESTION = {
  invoiceId: 'inv-1',
  invoiceNumber: 'RE-2026-0042',
  outstandingAmount: '1250.50',
  suggestedAmount: '1250.50',
  remainingInvoiceAmount: '0.00',
  unallocatedTransferAmount: '0.00',
  score: 100,
  reasons: [
    { code: 'AMOUNT_EXACT', value: '1250.50' },
    { code: 'INVOICE_NO_IN_REFERENCE', value: 'RE-2026-0042' },
    { code: 'IBAN_SEEN_BEFORE', value: '4321' },
    { code: 'NAME_SIMILAR', value: 'Max Mustermann' },
  ],
}

test.describe('Bank reconciliation bank reference and compact reasons (AUT-1100)', () => {
  test('shows bank_ref beside reference_text on row and panel and renders short reason chips', async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            aut1100Row('tx-aut-1100-1', 'Max Mustermann', 'RE-2026-0042 zahlbar bis 20.11.', 'MREF-90042'),
            aut1100Row('tx-aut-1100-2', 'Erika Musterfrau', null, 'MREF-90043'),
          ],
          meta: { nextCursor: null, hasNextPage: false },
        }),
      })
    })

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-aut-1100-1/suggestions'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [AUT_1100_SUGGESTION] }),
        })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-aut-1100-2/suggestions'),
      async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
      },
    )

    await page.goto('/finance/bank-reconciliation')
    await expect(page.getByRole('heading', { level: 1, name: deFinance.bankReconciliation.title })).toBeVisible()

    const rowWithBoth = page.locator('[data-row-id="tx-aut-1100-1"]')
    const rowWithoutReference = page.locator('[data-row-id="tx-aut-1100-2"]')
    await expect(rowWithBoth.getByText('RE-2026-0042 zahlbar bis 20.11.')).toBeVisible()
    await expect(rowWithBoth.getByText(/MREF-90042/)).toBeVisible()
    await expect(rowWithoutReference.getByText(/MREF-90043/)).toBeVisible()

    await expect(page.getByText(deFinance.bankReconciliation.bankRefLabel)).toBeVisible()
    await expect(page.getByText('MREF-90042', { exact: true })).toBeVisible()
    await expect(page.getByText(deFinance.bankReconciliation.referenceLabel)).toBeVisible()
    expect((await rowWithBoth.boundingBox())!.height, 'transaction row touch target').toBeGreaterThanOrEqual(44)

    const topSuggestion = page.locator('[data-suggestion-index="0"]')
    await expect(topSuggestion.getByText('RE-2026-0042', { exact: true })).toBeVisible()
    const chips = (await topSuggestion.locator('[data-reasons] > *').allTextContents()).map((text) =>
      text.replace(/\s+/g, ' ').trim(),
    )
    expect(chips).toEqual(['Betrag € 1.250,50', 'Rechnung RE-2026-0042', 'IBAN •••• 4321', 'Name Max Mustermann'])
    await testInfo.attach('bank-reconciliation-bank-ref-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await testInfo.attach('bank-reconciliation-suggestion-card-de-1280', {
      body: await topSuggestion.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(rowWithBoth.getByText(/MREF-90042/)).toBeVisible()
    expect(
      await rowWithBoth
        .getByText(/MREF-90042/)
        .evaluate((node) => node.scrollWidth - node.clientWidth),
      'bank_ref clipped at 375px',
    ).toBeLessThanOrEqual(0)
    const refField = page.locator('p', { hasText: 'zahlbar bis 20.11.' })
    const bankRefField = page.locator('p', { hasText: 'MREF-90042' })
    expect(
      await refField.evaluate((node) => node.scrollWidth - node.clientWidth),
      'reference_text overflows its field at 375px',
    ).toBeLessThanOrEqual(0)
    const refBox = (await refField.boundingBox())!
    const bankRefBox = (await bankRefField.boundingBox())!
    expect(
      refBox.x < bankRefBox.x + bankRefBox.width &&
        bankRefBox.x < refBox.x + refBox.width &&
        refBox.y < bankRefBox.y + bankRefBox.height &&
        bankRefBox.y < refBox.y + refBox.height,
      'reference_text and bank_ref fields overlap at 375px',
    ).toBe(false)
    await testInfo.attach('bank-reconciliation-bank-ref-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('heading', { name: deFinance.bankReconciliation.suggestionsHeading }).scrollIntoViewIfNeeded()
    await expect(topSuggestion.getByText('IBAN •••• 4321')).toBeVisible()
    await testInfo.attach('bank-reconciliation-suggestion-card-de-375', {
      body: await topSuggestion.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Bank reconciliation undo wording (AUT-1105)', () => {
  test('undo in a locked fiscal period toasts the fiscal-lock copy and keeps the row matched', async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), async (route) => {
      const url = new URL(route.request().url())
      const status = url.searchParams.get('status') ?? 'UNMATCHED'
      const body =
        status === 'MATCHED'
          ? { data: [undoScenarioRow('tx-locked-1', 'MATCHED', 2)], meta: { nextCursor: null, hasNextPage: false } }
          : emptyBankPage
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    })

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-locked-1/undo'),
      async (route) => {
        await route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 422,
            code: 'FISCAL_PERIOD_LOCKED',
            message: 'Transaction date 2026-11-10 is in a locked fiscal period.',
          }),
        })
      },
    )

    await page.goto('/finance/bank-reconciliation')
    await page.getByRole('tab', { name: deFinance.bankReconciliation.filters.matched }).click()
    const matchedRow = page.getByRole('option', { name: /Max Mustermann/i })
    await expect(matchedRow).toBeVisible()

    await page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }).click()
    await page.getByRole('button', { name: deFinance.bankReconciliation.undoDialog.confirm }).click()

    const lockToast = page.getByText(deErrors.codes.FISCAL_PERIOD_LOCKED)
    await expect(lockToast).toBeVisible()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByText(deFinance.bankReconciliation.toast.undoFailed)).toHaveCount(0)
    await expect(matchedRow).toBeVisible()
    await expect(lockToast).toBeInViewport({ ratio: 1 })
    await testInfo.attach('bank-reconciliation-undo-locked-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(lockToast).toBeInViewport({ ratio: 1 })
    await expect(matchedRow).toBeVisible()
    await testInfo.attach('bank-reconciliation-undo-locked-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('undo of an ignore toasts the ignore wording and returns the transaction to Offen', async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
    })

    let undone = false
    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), async (route) => {
      const url = new URL(route.request().url())
      const status = url.searchParams.get('status') ?? 'UNMATCHED'
      let body = emptyBankPage
      if (status === 'IGNORED' && !undone) {
        body = { data: [undoScenarioRow('tx-ignored-1', 'IGNORED', 2)], meta: { nextCursor: null, hasNextPage: false } }
      }
      if (status === 'UNMATCHED' && undone) {
        body = { data: [undoScenarioRow('tx-ignored-1', 'UNMATCHED', 3)], meta: { nextCursor: null, hasNextPage: false } }
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    })

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-ignored-1/suggestions'),
      async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-ignored-1/undo'),
      async (route) => {
        undone = true
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'tx-ignored-1',
            status: 'UNMATCHED',
            version: 3,
            unallocatedAmount: '1250.50',
            allocations: [],
          }),
        })
      },
    )

    await page.goto('/finance/bank-reconciliation')
    await page.getByRole('tab', { name: deFinance.bankReconciliation.filters.ignored }).click()
    const ignoredRow = page.getByRole('option', { name: /Max Mustermann/i })
    await expect(ignoredRow).toBeVisible()

    await page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }).click()
    await page.getByRole('button', { name: deFinance.bankReconciliation.undoDialog.confirm }).click()

    const ignoreToast = page.getByText('Ignorierung rückgängig gemacht.')
    await expect(ignoreToast).toBeVisible()
    await expect(page.getByText(deFinance.bankReconciliation.toast.undone)).toHaveCount(0)

    await page.getByRole('tab', { name: deFinance.bankReconciliation.filters.unmatched }).click()
    const restoredRow = page.getByRole('option', { name: /Max Mustermann/i })
    await expect(restoredRow).toBeVisible()
    await expect(ignoreToast).toBeVisible()
    await testInfo.attach('bank-reconciliation-undo-ignore-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(restoredRow).toBeVisible()
    await expect(ignoreToast).toBeVisible()
    await testInfo.attach('bank-reconciliation-undo-ignore-de-375', {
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
    const errors = trackBankErrors(page)
    await mockBankReconciliationApis(page)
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
    await mockBankReconciliationApis(page)
    await page.goto('/finance/bank-reconciliation')
    await page.getByRole('searchbox', { name: manual.searchLabel }).fill('Gruber')
    await page.getByRole('button', { name: /RE-2026-0004/ }).click()
    await page.getByLabel(manual.amountLabel).fill('300,01')
    await expect(page.getByRole('alert')).toContainText('300,00')
    await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm })).toBeDisabled()
    await attachShot(page, testInfo, 'bank-manual-match-amount-too-high-de-375')
  })

  for (const [name, candidates, message] of [
    ['no-results', { status: 200, body: { data: [] } }, manual.noResults],
    ['search-error', { status: 500, body: { message: 'boom' } }, manual.searchFailed],
  ] as const) {
    test(`shows the ${name} state of the search`, async ({ page }, testInfo) => {
      await mockBankReconciliationApis(page)
      await mockManualMatchApis(page, candidates)
      await page.goto('/finance/bank-reconciliation')
      await page.getByRole('searchbox', { name: manual.searchLabel }).fill('zzz')
      await expect(page.getByText(message)).toBeVisible()
      await attachShot(page, testInfo, `bank-manual-match-${name}-de-1280`)
    })
  }
})
