import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Invoice } from '@/api/types'
import { todayInputValue } from '@/lib/date-utils'
import deFinance from '../../../../../locales/de/finance.json'
import { CreateCreditNoteDialog } from './create-credit-note-dialog-content'

vi.mock('@/api/useCreditNotes', () => ({
  useCreateCreditNote: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useInvoiceCreditContext: () => ({ data: undefined, isLoading: false }),
}))

const invoice = {
  id: 'inv-1',
  invoice_number: 'RE-2026-0001',
  date: '2026-03-01T00:00:00.000Z',
  tax_mode: 'STANDARD',
  items: [],
} as unknown as Invoice

function renderDialog() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <CreateCreditNoteDialog invoice={invoice} open onOpenChange={vi.fn()} onCreated={vi.fn()} />
    </QueryClientProvider>,
  )
}

describe('CreateCreditNoteDialog date field (AUT-1336)', () => {
  afterEach(cleanup)

  it('WHEN the dialog opens THEN the date cannot be picked after today and Create is enabled', () => {
    renderDialog()

    expect(screen.getByLabelText(deFinance.creditNotes.createDialog.creditDate)).toHaveAttribute(
      'max',
      todayInputValue(),
    )
    expect(screen.getByRole('button', { name: deFinance.actions.createDraft })).toBeEnabled()
  })

  it('WHEN a future date is typed THEN a hint is shown and Create is disabled', () => {
    renderDialog()

    const dateInput = screen.getByLabelText(deFinance.creditNotes.createDialog.creditDate)
    fireEvent.change(dateInput, { target: { value: '2999-06-01' } })

    expect(screen.getByText(deFinance.creditNotes.createDialog.futureDateHint)).toBeVisible()
    expect(dateInput).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: deFinance.actions.createDraft })).toBeDisabled()
  })

  it('AUT-1337: WHEN a date before the invoice date is typed THEN min, field hint and disabled Create show', () => {
    renderDialog()

    const dateInput = screen.getByLabelText(deFinance.creditNotes.createDialog.creditDate)
    expect(dateInput).toHaveAttribute('min', '2026-03-01')
    fireEvent.change(dateInput, { target: { value: '2026-02-28' } })

    expect(screen.getByRole('alert')).toHaveTextContent(deFinance.creditNotes.createDialog.beforeInvoiceDateHint.split('{{')[0].trim())
    expect(dateInput).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: deFinance.actions.createDraft })).toBeDisabled()
  })
})
