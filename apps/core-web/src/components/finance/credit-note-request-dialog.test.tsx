import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Invoice } from '@/api/types'
import deFinance from '../../../../../locales/de/finance.json'
import { CreditNoteRequestDialog } from './credit-note-request-dialog'

const request = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/api/credit-note-requests', () => ({ useCreateCreditNoteRequest: () => ({ mutateAsync: request, isPending: false }) }))
vi.mock('@/api/useCreditNotes', () => ({
  useInvoiceCreditContext: () => ({ data: { remainingLines: [] }, isLoading: false }),
  fetchCreditDiscountProposal: vi.fn(),
}))

const { cause } = deFinance.creditNotes.createDialog
const { dialog } = deFinance.creditNotes.requests

function open(origin: string | null) {
  const invoice = { id: 'inv-1', invoice_number: 'RE-2026-0001', date: '2026-03-01T00:00:00.000Z', tax_mode: 'STANDARD', origin, items: [] } as unknown as Invoice
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CreditNoteRequestDialog invoice={invoice} open onOpenChange={vi.fn()} />
    </QueryClientProvider>,
  )
}

describe('CreditNoteRequestDialog on a collective invoice (AUT-4541)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('sends a wrong invoice to accounting and asks for no cause', async () => {
    request.mockResolvedValue({})
    open('COLLECTIVE_COUNTER')

    expect(screen.getByText(dialog.billingErrorNote)).toBeVisible()
    expect(screen.queryByText(cause.label)).toBeNull()
    fireEvent.change(screen.getByLabelText(deFinance.columns.reason), { target: { value: 'Ware zurück' } })
    fireEvent.click(screen.getByRole('button', { name: dialog.submit }))
    await waitFor(() => expect(request).toHaveBeenCalled())
    expect(request.mock.calls[0][0].payload).not.toHaveProperty('billingError')
  })

  it('shows no such line on an ordinary invoice', () => {
    open(null)
    expect(screen.queryByText(dialog.billingErrorNote)).toBeNull()
  })
})
