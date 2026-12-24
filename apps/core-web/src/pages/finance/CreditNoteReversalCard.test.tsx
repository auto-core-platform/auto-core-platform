import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import * as creditNotesApi from '@/api/useCreditNotes'
import type { CreditNoteResponseDto, CreditNoteReversalStateDto } from '@/api/useCreditNotes'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { formatCurrency } from '@/lib/utils'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import { CreditNoteReversalCard } from './CreditNoteReversalCard'

vi.mock('@/api/useCreditNotes')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const reversal = deFinance.creditNotes.reversal
const reverse = vi.fn()

const note = (status: string, extra: Partial<CreditNoteResponseDto> = {}) =>
  ({ id: 'cn-1', status, version: 3, creditNumber: 'CN-2026-0001', ...extra }) as CreditNoteResponseDto

function renderCard({
  creditNote = note('FINALIZED'),
  state = {},
  role = 'ACCOUNTING',
  hasStockLines = false,
}: {
  creditNote?: CreditNoteResponseDto
  state?: Partial<CreditNoteReversalStateDto>
  role?: 'ACCOUNTING' | 'SALES'
  hasStockLines?: boolean
} = {}) {
  vi.mocked(creditNotesApi.useCreditNoteReversalState).mockReturnValue({
    data: { blockedCode: null, paidOutAmount: '0.00', earlierMonth: false, ...state },
  } as ReturnType<typeof creditNotesApi.useCreditNoteReversalState>)
  vi.mocked(creditNotesApi.useReverseCreditNote).mockReturnValue({
    mutateAsync: reverse,
    isPending: false,
  } as unknown as ReturnType<typeof creditNotesApi.useReverseCreditNote>)
  return render(
    <MemoryRouter>
      <CreditNoteReversalCard creditNote={creditNote} hasStockLines={hasStockLines} access={accessForRole(role)} />
      <EntityActionConfirmHost />
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('CreditNoteReversalCard (AUT-2954)', () => {
  it('reverses after confirmation, naming and confirming the paid-out amount', async () => {
    reverse.mockResolvedValue({})
    renderCard({ state: { paidOutAmount: '120.00', earlierMonth: true }, hasStockLines: true })

    const warnings = screen.getAllByTestId('credit-note-reversal-warning').map((node) => node.textContent)
    expect(warnings).toEqual([
      reversal.paidOutWarning.replace('{{amount}}', formatCurrency(120)),
      reversal.earlierMonth,
      reversal.stockWarning,
    ])

    fireEvent.click(screen.getByRole('button', { name: reversal.action }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(formatCurrency(120).replace(/\s/g, ' '))
    expect(reverse).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: reversal.confirm }))

    await waitFor(() =>
      expect(reverse).toHaveBeenCalledWith({
        id: 'cn-1',
        payload: { expectedVersion: 3, confirmedPayoutAmount: '120.00' },
      }),
    )
  })

  it('shows the translated reason when the server refuses, and keeps the offer', async () => {
    reverse.mockRejectedValue(
      Object.assign(new Error('x'), { data: { code: 'CREDIT_NOTE_REVERSAL_VEHICLE_RETURNED' } }),
    )
    renderCard()

    fireEvent.click(screen.getByRole('button', { name: reversal.action }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: reversal.confirm }))

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(deErrors.codes.CREDIT_NOTE_REVERSAL_VEHICLE_RETURNED),
    )
    expect(screen.getByRole('button', { name: reversal.action, hidden: true })).toBeInTheDocument()
  })

  it('names the reason instead of the button when the vehicle was resold', () => {
    renderCard({ state: { blockedCode: 'CREDIT_NOTE_REVERSAL_VEHICLE_RESOLD' } })

    expect(screen.getByTestId('credit-note-reversal-blocked')).toHaveTextContent(
      deErrors.codes.CREDIT_NOTE_REVERSAL_VEHICLE_RESOLD,
    )
    expect(screen.queryByRole('button', { name: reversal.action })).not.toBeInTheDocument()
  })

  it('tells sales who can reverse and offers no button', () => {
    renderCard({ role: 'SALES' })

    expect(screen.getByText(reversal.readOnly)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: reversal.action })).not.toBeInTheDocument()
  })

  it('names the counter document and offers its PDF once reversed', () => {
    renderCard({
      creditNote: note('REVERSED', { reversalNumber: 'ST-GS-2026-0001', reversalDate: '2026-03-05' }),
    })

    expect(screen.getByTestId('credit-note-reversed')).toHaveTextContent('ST-GS-2026-0001')
    expect(screen.getByRole('button', { name: reversal.downloadPdf })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: reversal.action })).not.toBeInTheDocument()
  })

  it('shows nothing on a draft', () => {
    const { container } = renderCard({ creditNote: note('DRAFT') })

    expect(container.querySelector('[data-testid^="credit-note-revers"]')).toBeNull()
  })
})
