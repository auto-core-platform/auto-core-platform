import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import { CreditNoteInvoicePickerDialog } from './credit-note-invoice-picker-dialog'

const customer = { type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null }
const invoice = (id: string, number: string) => ({
  id,
  invoice_number: number,
  status: 'FINALIZED',
  date: '2026-03-01T00:00:00.000Z',
  total_gross: '120.00',
  customer,
  tax_mode: 'STANDARD',
  items: [],
})

const state = vi.hoisted(() => ({
  rows: [] as unknown[],
  isError: false,
  coverage: {} as Record<string, string>,
}))

vi.mock('@/api/sales', () => ({
  useInvoiceCursorList: () => ({ rows: state.rows, tableProps: { isLoading: false, isError: state.isError } }),
  useInvoice: (id: string) => ({ data: state.rows.find((row) => (row as { id: string }).id === id), isError: false }),
}))
vi.mock('@/api/useCreditNotes', () => ({
  useCreateCreditNote: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useInvoiceCreditContext: (id: string) => ({
    data: id ? { coverageStatus: state.coverage[id] ?? 'NONE', remainingLines: [], creditNotes: [] } : undefined,
    isLoading: false,
  }),
}))

function renderPicker() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <CreditNoteInvoicePickerDialog open onOpenChange={vi.fn()} onCreated={vi.fn()} />
    </QueryClientProvider>,
  )
}

describe('CreditNoteInvoicePickerDialog (AUT-1344)', () => {
  afterEach(() => {
    cleanup()
    state.rows = []
    state.isError = false
    state.coverage = {}
  })

  it('WHEN an invoice is picked THEN the credit note form opens for it', () => {
    state.rows = [invoice('inv-1', 'RE-2026-0007')]
    renderPicker()

    fireEvent.click(screen.getByRole('button', { name: /RE-2026-0007/ }))

    expect(screen.getByLabelText(deFinance.columns.reason)).toBeVisible()
  })

  it('WHEN an invoice is fully credited THEN it is marked and cannot be picked', () => {
    state.rows = [invoice('inv-2', 'RE-2026-0008')]
    state.coverage = { 'inv-2': 'FULLY_CREDITED' }
    renderPicker()

    expect(screen.getByText(deFinance.creditNotes.picker.fullyCredited)).toBeVisible()
    expect(screen.getByRole('button', { name: /RE-2026-0008/ })).toBeDisabled()
  })

  it('WHEN no invoice matches THEN the empty state is shown', () => {
    renderPicker()
    expect(screen.getByText(deFinance.creditNotes.picker.empty)).toBeVisible()
  })

  it('WHEN loading fails THEN the error state is shown', () => {
    state.isError = true
    renderPicker()
    expect(screen.getByRole('alert')).toHaveTextContent(deFinance.creditNotes.picker.error)
  })
})
