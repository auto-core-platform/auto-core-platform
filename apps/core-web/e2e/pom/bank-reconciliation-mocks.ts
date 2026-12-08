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

type MockOptions = {
  transaction: { id: string } & Record<string, unknown>
  suggestions: unknown[]
  onConfirm?: (url: string) => void
}

export async function mockBankReconciliationApis(page: Page, options: MockOptions) {
  const { transaction, suggestions, onConfirm } = options
  const json = (body: unknown) => ({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), (route) =>
    route.fulfill(json({ data: [transaction], meta: { nextCursor: null, hasNextPage: false } })),
  )
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${transaction.id}/suggestions`),
    (route) => route.fulfill(json({ data: suggestions })),
  )
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/bank-reconciliation/transactions/${transaction.id}/confirm`),
    (route) => {
      onConfirm?.(route.request().url())
      return route.fulfill(
        json({ id: transaction.id, status: 'MATCHED', version: 2, unallocatedAmount: '0.00', allocations: [] }),
      )
    },
  )
}

/** Console/page errors and failing bank API responses ("Failed to load resource" is noise from unmocked endpoints). */
export function trackBankErrors(page: Page) {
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
