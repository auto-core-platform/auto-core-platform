import type { Page } from '@playwright/test'
import { AutoCorePage } from './AutoCorePage'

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

export function bankSuggestion(invoiceId: string, invoiceNumber: string, amount: string, score = 90) {
  return {
    invoiceId,
    invoiceNumber,
    outstandingAmount: amount,
    suggestedAmount: amount,
    remainingInvoiceAmount: '0.00',
    unallocatedTransferAmount: '0.00',
    score,
    reasons: [{ code: 'INVOICE_NO_IN_REFERENCE', value: invoiceNumber }],
  }
}

type MockOptions = {
  transaction: { id: string } & Record<string, unknown>
  suggestions: unknown[]
  referencedInvoices?: unknown[]
  onConfirm?: (url: string, body: unknown) => void
  /** Status code for the confirm call; defaults to a fully allocating 200. */
  confirmStatus?: number
  confirmResponse?: unknown
  /** Transactions per list tab; defaults to `[transaction]` for every tab. */
  transactionsFor?: (status: string) => unknown[]
  onUndo?: (body: unknown) => void
  undoResponse?: unknown
}

export async function mockBankReconciliationApis(page: Page, options: MockOptions) {
  const { transaction, suggestions, referencedInvoices = [], onConfirm, onUndo } = options
  const json = (body: unknown, status = 200) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  })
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
    (route) => route.fulfill(json({ data: suggestions, referencedInvoices })),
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
      return route.fulfill(json(options.undoResponse ?? { id: transaction.id, status: 'UNMATCHED', version: 3, unallocatedAmount: '0.00', allocations: [] }))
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
