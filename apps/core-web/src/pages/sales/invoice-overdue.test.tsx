import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Invoice } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InvoiceDueDateCell, InvoiceStatusCell } from './invoice-list-cells'
import { InvoiceOverdueBadge } from './InvoiceOverdueBadge'
import { getInvoiceOverdueDays } from './invoice-overdue'

registerGermanUiForTests()
afterEach(cleanup)

// Fixed clock: the cut-off is the UTC day, like the API list filter.
const NOW = Date.parse('2026-12-06T10:00:00.000Z')
const invoice = (overrides: Partial<Invoice> = {}) =>
  ({ status: 'FINALIZED', due_date: '2026-11-22T00:00:00.000Z', outstanding_amount: '1068.00', ...overrides }) as Invoice

describe('getInvoiceOverdueDays (AUT-1587)', () => {
  it('counts whole days past the due date for an open invoice', () => {
    expect(getInvoiceOverdueDays(invoice(), NOW)).toBe(14)
    expect(getInvoiceOverdueDays(invoice({ status: 'ISSUED' }), NOW)).toBe(14)
  })

  it('is not overdue on the due day itself', () => {
    expect(getInvoiceOverdueDays(invoice({ due_date: '2026-12-06T00:00:00.000Z' }), NOW)).toBe(0)
    expect(getInvoiceOverdueDays(invoice({ due_date: '2026-12-07T00:00:00.000Z' }), NOW)).toBe(0)
  })

  it('never flags paid, credited, draft, cancelled or balance-less invoices', () => {
    expect(getInvoiceOverdueDays(invoice({ outstanding_amount: '0.00' }), NOW)).toBe(0)
    expect(getInvoiceOverdueDays(invoice({ outstanding_amount: '-50.00' }), NOW)).toBe(0)
    expect(getInvoiceOverdueDays(invoice({ outstanding_amount: undefined }), NOW)).toBe(0)
    expect(getInvoiceOverdueDays(invoice({ status: 'PAID' }), NOW)).toBe(0)
    expect(getInvoiceOverdueDays(invoice({ status: 'DRAFT' }), NOW)).toBe(0)
    expect(getInvoiceOverdueDays(invoice({ status: 'CANCELLED' }), NOW)).toBe(0)
  })
})

// The components read the real clock, so their dates are derived from it.
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

describe('overdue list cells (AUT-1587)', () => {
  it('shows "Überfällig · 14 Tage" and the due date for an open overdue invoice', () => {
    const row = invoice({ due_date: daysAgo(14) })
    render(<InvoiceStatusCell invoice={row} />)
    expect(screen.getByText('Überfällig · 14 Tage')).toBeInTheDocument()
    expect(screen.getByText('Abgeschlossen')).toBeInTheDocument()
    cleanup()
    render(<InvoiceDueDateCell invoice={row} />)
    expect(screen.getByText(/\d{1,2}\. \p{L}+\.? \d{4}/u)).toHaveClass('text-destructive')
  })

  it('uses the singular for one day', () => {
    render(<InvoiceOverdueBadge invoice={invoice({ due_date: daysAgo(1) })} />)
    expect(screen.getByText('Überfällig · 1 Tag')).toBeInTheDocument()
  })

  it('shows no badge for a paid invoice or a credit balance', () => {
    render(
      <>
        <InvoiceStatusCell invoice={invoice({ status: 'PAID', due_date: daysAgo(14), outstanding_amount: '0.00' })} />
        <InvoiceStatusCell invoice={invoice({ due_date: daysAgo(14), outstanding_amount: '-10.00' })} />
      </>,
    )
    expect(screen.queryByText(/Überfällig/)).not.toBeInTheDocument()
  })
})
