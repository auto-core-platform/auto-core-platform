import type { Page } from '@playwright/test'
import { AutoCorePage } from './AutoCorePage'
import { ensureDefaultScopeContextHandshake } from '../utils/scope-context-handshake'

export function bankTransaction(overrides: Record<string, unknown>) {
  return {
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
    status: 'UNMATCHED',
    version: 1,
    createdAt: '2026-11-10T10:00:00.000Z',
    ...overrides,
  }
}

export function bankSuggestion(
  invoiceId: string,
  invoiceNumber: string,
  amount: string,
  score = 90,
  reasons: { code: string; value: string }[] = [{ code: 'INVOICE_NO_IN_REFERENCE', value: invoiceNumber }],
) {
  return {
    invoiceId,
    invoiceNumber,
    customerName: 'Gerhard Moser',
    invoiceDate: '2026-11-01',
    dueDate: '2026-11-15',
    outstandingAmount: amount,
    suggestedAmount: amount,
    remainingInvoiceAmount: '0.00',
    unallocatedTransferAmount: '0.00',
    score,
    reasons,
  }
}

type MockOptions = {
  transaction: { id: string } & Record<string, unknown>
  suggestions: unknown[]
  referencedInvoices?: unknown[]
  /** Open items of the previous system named in the reference (AUT-2978). */
  legacyOpenItems?: unknown[]
  /** Transfers recorded by hand that the statement line can take over (AUT-2913). */
  recordedTransfers?: unknown[]
  onLink?: (body: unknown) => void
  onConfirm?: (url: string, body: unknown) => void
  /** Status code for the confirm call; defaults to a fully allocating 200. */
  confirmStatus?: number
  confirmResponse?: unknown
  /** Transactions per list tab; defaults to `[transaction]` for every tab. */
  transactionsFor?: (status: string) => unknown[]
  onUndo?: (body: unknown) => void
  undoResponse?: unknown
  /** Status code for the undo call; defaults to 200. */
  undoStatus?: number
  /** Tab counts per request; defaults to one open transaction with the transaction amount. */
  summaryFor?: () => { unmatchedCount: number; unmatchedOpenAmount: string; matchedCount?: number }
  /** Called for every suggestions request of the transaction. */
  onSuggestions?: () => void
}

/** Match quality of the open payments (AUT-2924); every open list load requests it. */
async function mockBankMatchOverview(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/match-overview'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  )
}

/** Tab counts and open sum; every bank page load requests them next to the list. */
export async function mockBankTransactionSummary(page: Page, unmatchedCount = 1, unmatchedOpenAmount = '0.00') {
  await mockBankMatchOverview(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/summary'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ unmatchedCount, unmatchedOpenAmount, matchedCount: 0, ignoredCount: 0 }),
    }),
  )
}

export async function mockBankReconciliationApis(page: Page, options: MockOptions) {
  const { transaction, suggestions, referencedInvoices = [], recordedTransfers = [], legacyOpenItems = [], onConfirm, onUndo, onLink } = options
  // A validated scope, as in production: without it the list offers "Liste aktualisieren" and shifts the rows.
  await ensureDefaultScopeContextHandshake(page)
  await mockBankMatchOverview(page)
  const json = (body: unknown, status = 200) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  })
  if (options.summaryFor) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/summary'), (route) =>
      route.fulfill(json({ matchedCount: 0, ignoredCount: 0, ...options.summaryFor?.() })),
    )
  } else {
    await mockBankTransactionSummary(page, 1, String(transaction.amount))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/imports/accounts'), (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), (route) => {
    const status = new URL(route.request().url()).searchParams.get('status') ?? 'UNMATCHED'
    const data = options.transactionsFor?.(status) ?? [transaction]
    return route.fulfill(json({ data, meta: { nextCursor: null, hasNextPage: false } }))
  })
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${transaction.id}/suggestions`),
    (route) => {
      options.onSuggestions?.()
      return route.fulfill(json({ data: suggestions, referencedInvoices, recordedTransfers, legacyOpenItems }))
    },
  )
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${transaction.id}/link-payment`),
    (route) => {
      onLink?.(route.request().postDataJSON())
      return route.fulfill(
        json({ id: transaction.id, status: 'MATCHED', version: 2, unallocatedAmount: '0.00', allocations: [] }),
      )
    },
  )
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${transaction.id}/confirm`),
    (route) => {
      onConfirm?.(route.request().url(), route.request().postDataJSON())
      const status = options.confirmStatus ?? 200
      return route.fulfill(
        json(
          options.confirmResponse ??
            (status === 200
              ? { id: transaction.id, status: 'MATCHED', version: 2, unallocatedAmount: '0.00', allocations: [] }
              : { message: 'Conflict' }),
          status,
        ),
      )
    },
  )
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${transaction.id}/undo`),
    (route) => {
      onUndo?.(route.request().postDataJSON())
      return route.fulfill(json(options.undoResponse ?? { id: transaction.id, status: 'UNMATCHED', version: 3, unallocatedAmount: '0.00', allocations: [] }, options.undoStatus))
    },
  )
}

/**
 * Collects page errors, app console errors and failed or 4xx/5xx bank requests. Unmocked shell
 * endpoints answer 502 in the UI smoke harness, so only bank calls count; `allow` whitelists an
 * intended failure such as a mocked 409.
 */
export function watchBankErrors(page: Page, allow: (url: string, status: number) => boolean = () => false) {
  const problems: string[] = []
  const isBank = (url: string) => url.includes('/api/bank-reconciliation')
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      problems.push(`console: ${message.text()}`)
    }
  })
  page.on('requestfailed', (request) => {
    if (isBank(request.url())) problems.push(`failed: ${request.url()}`)
  })
  page.on('response', (response) => {
    if (isBank(response.url()) && response.status() >= 400 && !allow(response.url(), response.status())) {
      problems.push(`${response.status()}: ${response.url()}`)
    }
  })
  return problems
}

const textMatches = (row: Record<string, unknown>, q: string) => {
  const term = q.trim().toLowerCase()
  if (!term) return true
  const fields = [row.remitter_name, row.reference_text, row.bank_ref].map((value) => String(value ?? '').toLowerCase())
  return fields.some((field) => field.includes(term)) || Number(row.amount) === Number(term.replace(',', '.'))
}

/** Rows that pass the `q`, `dateFrom` and `dateTo` query params, like the API does. */
export function filterBankRows(rows: Record<string, unknown>[], params: URLSearchParams) {
  const from = params.get('dateFrom') ?? ''
  const to = params.get('dateTo') ?? ''
  return rows.filter((row) => {
    const day = String(row.booking_date)
    return textMatches(row, params.get('q') ?? '') && (!from || day >= from) && (!to || day <= to)
  })
}

/** Filter-aware open list and matching summary (count and sum); `summaryStatus` simulates a failing summary. */
export async function mockFilterableBankList(
  page: Page,
  rows: Record<string, unknown>[],
  { summaryStatus = 200 }: { summaryStatus?: number } = {},
) {
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await mockBankMatchOverview(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), (route) => {
    const params = new URL(route.request().url()).searchParams
    const data = (params.get('status') ?? 'UNMATCHED') === 'UNMATCHED' ? filterBankRows(rows, params) : []
    return route.fulfill(json({ data, meta: { nextCursor: null, hasNextPage: false } }))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/summary'), (route) => {
    const hits = filterBankRows(rows, new URL(route.request().url()).searchParams)
    const sum = hits.reduce((total, row) => total + Number(row.amount), 0)
    return route.fulfill(
      json(
        { unmatchedCount: hits.length, unmatchedOpenAmount: sum.toFixed(2), matchedCount: 4, ignoredCount: 1 },
        summaryStatus,
      ),
    )
  })
  await page.route(/\/api\/bank-reconciliation\/transactions\/[^/]+\/suggestions$/, (route) =>
    route.fulfill(json({ data: [] })),
  )
  // One imported account, so the import status banner matches the listed transactions.
  const lastImport = {
    id: 'imp-1',
    legal_entity_id: 'le-1',
    receiving_iban: 'AT611904300234573201',
    file_name: 'imp-1.xml',
    statement_id: 'imp-1',
    uploaded_by: 'Anna Buchhalterin',
    imported_count: rows.length,
    duplicate_count: 0,
    total_entries: rows.length,
    booking_from: '2026-11-01',
    booking_to: '2026-11-30',
    createdAt: '2026-12-01T09:30:00.000Z',
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/imports/accounts'), (route) =>
    route.fulfill(
      json({
        data: [
          {
            legal_entity_id: 'le-1',
            receiving_iban: 'AT611904300234573201',
            last_import: lastImport,
            booked_until: '2026-11-30',
            gaps: [],
            balance_issues: [],
          },
        ],
      }),
    ),
  )
}

// UI smoke runs without a backend, so unmocked app-shell endpoints answer 502. Only the
// bank reconciliation API, uncaught page errors and app console errors count here.
export function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(message.text())
    }
  })
  page.on('requestfailed', (request) => {
    if (request.url().includes('/api/bank-reconciliation')) errors.push(`failed ${request.url()}`)
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/bank-reconciliation') && response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`)
    }
  })
  return errors
}
