import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import { CreditNoteInvoicePickerDialog } from './credit-note-invoice-picker-dialog'

const toastError = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }))

const row = {
  id: 'inv-1',
  invoice_number: 'RE-2026-0007',
  status: 'FINALIZED',
  date: '2026-03-01T00:00:00.000Z',
  total_gross: '120.00',
  customer: { type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null },
}

vi.mock('@/api/sales', () => ({
  useInvoiceCursorList: () => ({ rows: [row], tableProps: { isLoading: false, isError: false } }),
  // The picked invoice cannot be loaded.
  useInvoice: () => ({ data: undefined, isError: true }),
}))

describe('CreditNoteInvoicePickerDialog (AUT-1344)', () => {
  afterEach(cleanup)

  it('WHEN the picked invoice cannot be loaded THEN a toast shows and the picker stays usable', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CreditNoteInvoicePickerDialog open onOpenChange={vi.fn()} onCreated={vi.fn()} />
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /RE-2026-0007/ }))

    expect(toastError).toHaveBeenCalledWith(deFinance.creditNotes.picker.loadFailed)
    expect(screen.getByRole('button', { name: /RE-2026-0007/ })).toBeEnabled()
  })
})
