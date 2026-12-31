import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import * as creditNotesApi from '@/api/useCreditNotes'
import type { CreditNoteResponseDto, CreditNoteReversalStateDto } from '@/api/useCreditNotes'
import { RecordPage } from '@/components/page/RecordPage'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { triggerBlobDownload } from '@/lib/download'
import { formatCurrency } from '@/lib/utils'
import { openMoreMenu } from '@/test/more-menu'
import deCommon from '../../../../../locales/de/common.json'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import { useCreditNoteReversal } from './use-credit-note-reversal'

const member = vi.hoisted(() => ({ role: 'ACCOUNTING' as 'ACCOUNTING' | 'SALES' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(member.role) }))
vi.mock('@/api/useCreditNotes')
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const reversal = deFinance.creditNotes.reversal
const reverse = vi.fn()
const MORE = deCommon.peek.moreActions

const note = (status: string, extra: Partial<CreditNoteResponseDto> = {}) =>
  ({ id: 'cn-1', status, version: 3, creditNumber: 'CN-2026-0001', ...extra }) as CreditNoteResponseDto

function Page({ creditNote, hasStockLines }: { creditNote: CreditNoteResponseDto; hasStockLines: boolean }) {
  const { actions, card } = useCreditNoteReversal(creditNote, hasStockLines, 'CN-2026-0001')
  return <RecordPage back={{ to: '/finance/credit-notes', label: 'back' }} title="CN-2026-0001" actions={actions} side={card}>lines</RecordPage>
}

function renderPage({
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
  member.role = role
  vi.mocked(creditNotesApi.useCreditNoteReversalState).mockReturnValue({
    data: { blockedCode: null, paidOutAmount: '0.00', earlierMonth: false, ...state },
  } as ReturnType<typeof creditNotesApi.useCreditNoteReversalState>)
  vi.mocked(creditNotesApi.useReverseCreditNote).mockReturnValue({
    mutateAsync: reverse,
    isPending: false,
  } as unknown as ReturnType<typeof creditNotesApi.useReverseCreditNote>)
  return render(
    <MemoryRouter>
      <Page creditNote={creditNote} hasStockLines={hasStockLines} />
      <EntityActionConfirmHost />
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

/** The step stands in the "⋯" menu. */
async function openStep() {
  openMoreMenu(MORE)
  return screen.findByRole('menuitem', { name: new RegExp(reversal.action) })
}

describe('useCreditNoteReversal (AUT-2954)', () => {
  it('reverses after confirmation, naming and confirming the paid-out amount', async () => {
    reverse.mockResolvedValue({})
    renderPage({ state: { paidOutAmount: '120.00', earlierMonth: true }, hasStockLines: true })

    fireEvent.click(await openStep())
    const dialog = await screen.findByRole('alertdialog')
    for (const warning of [reversal.paidOutWarning.replace('{{amount}}', formatCurrency(120)), reversal.earlierMonth, reversal.stockWarning]) {
      expect(dialog).toHaveTextContent(warning.replace(/\s/g, ' '))
    }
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
    renderPage()

    fireEvent.click(await openStep())
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: reversal.confirm }))

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(deErrors.codes.CREDIT_NOTE_REVERSAL_VEHICLE_RETURNED),
    )
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(await openStep()).not.toHaveAttribute('aria-disabled')
  })

  it('blocks the step with the reason when the vehicle was resold', async () => {
    renderPage({ state: { blockedCode: 'CREDIT_NOTE_REVERSAL_VEHICLE_RESOLD' } })

    const step = await openStep()
    expect(step).toHaveAttribute('aria-disabled', 'true')
    expect(step).toHaveTextContent(deErrors.codes.CREDIT_NOTE_REVERSAL_VEHICLE_RESOLD)
  })

  it.each([
    'CREDIT_NOTE_REVERSAL_DELIVERY_REBILLED',
    'CREDIT_NOTE_REVERSAL_DELIVERY_RETURNED',
    'CREDIT_NOTE_REVERSAL_BILLING_ERROR_EXISTS',
  ] as const)('AUT-4541: blocks the step with the reason of %s', async (blockedCode) => {
    renderPage({ state: { blockedCode } })

    const step = await openStep()
    expect(step).toHaveAttribute('aria-disabled', 'true')
    expect(step).toHaveTextContent(deErrors.codes[blockedCode])
  })

  it.each([true, false])('AUT-4541: WHEN the billing error is %s THEN the question says whether the deliveries go back', async (billingError) => {
    renderPage({ creditNote: note('FINALIZED', { billingError }) })

    fireEvent.click(await openStep())
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent?.includes(reversal.deliveriesWarning)).toBe(billingError)
    // The open question outlives the page and would cover the next one.
    fireEvent.click(within(dialog).getByRole('button', { name: deCommon.actions.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('tells sales who can reverse and offers no button', () => {
    renderPage({ role: 'SALES' })

    expect(screen.getByText(reversal.readOnly)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: MORE })).not.toBeInTheDocument()
  })

  it('tells sales the reason when nobody can reverse', () => {
    renderPage({ role: 'SALES', state: { blockedCode: 'CREDIT_NOTE_REVERSAL_VEHICLE_RESOLD' } })

    expect(screen.getByTestId('credit-note-reversal-blocked')).toHaveTextContent(
      deErrors.codes.CREDIT_NOTE_REVERSAL_VEHICLE_RESOLD,
    )
    expect(screen.queryByText(reversal.readOnly)).not.toBeInTheDocument()
  })

  it('names the counter document and downloads its PDF once reversed', async () => {
    const blob = new Blob(['pdf'])
    vi.mocked(creditNotesApi.downloadCreditNoteReversalPdf).mockResolvedValue(blob)
    renderPage({
      creditNote: note('REVERSED', { reversalNumber: 'ST-GS-2026-0001', reversalDate: '2026-03-05' }),
    })

    expect(screen.getByTestId('credit-note-reversed')).toHaveTextContent('ST-GS-2026-0001')
    expect(screen.queryByRole('button', { name: MORE })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: reversal.downloadPdf }))
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledWith(blob, 'ST-GS-2026-0001.pdf'))
  })

  it('says so when the PDF of the counter document cannot be loaded', async () => {
    vi.mocked(creditNotesApi.downloadCreditNoteReversalPdf).mockRejectedValue(new Error())
    renderPage({ creditNote: note('REVERSED', { reversalNumber: 'ST-GS-2026-0001', reversalDate: '2026-03-05' }) })

    fireEvent.click(screen.getByRole('button', { name: reversal.downloadPdf }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deFinance.creditNotes.detail.toast.pdfFailed))
    expect(triggerBlobDownload).not.toHaveBeenCalled()
  })

  it('shows nothing on a draft', () => {
    const { container } = renderPage({ creditNote: note('DRAFT') })

    expect(screen.queryByRole('button', { name: MORE })).not.toBeInTheDocument()
    expect(container.querySelector('[data-testid^="credit-note-revers"]')).toBeNull()
  })
})
