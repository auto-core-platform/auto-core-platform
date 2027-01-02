import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { RecordPage } from '@/components/page/RecordPage'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { toast } from 'sonner'
import { useCreditNoteVehicleReturn } from './use-credit-note-vehicle-return'
import deFinance from '../../../../../locales/de/finance.json'

type Role = 'OWNER' | 'SALES' | 'ACCOUNTING'
const member = vi.hoisted(() => ({ role: 'OWNER' as Role }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(member.role) }))
vi.mock('@/api/vehicle-stock')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>
const hint = deFinance.creditNotes.detail.vehicleReturn

const creditNote = { id: 'cn-1', creditNumber: 'CN-2026-0025', status: 'FINALIZED' } as CreditNoteResponseDto

const reversal = (over: Record<string, unknown> = {}) => ({
  saleId: 'sale-1',
  saleNumber: 'VS-2026-0001',
  vehicleId: 'veh-1',
  status: 'INVOICED',
  eligible: true,
  blockedCode: null,
  tradeIn: null,
  ...over,
})

const mutateAsync = vi.fn()

function Page({ note }: { note: CreditNoteResponseDto }) {
  const { actions, card, notice, dialog } = useCreditNoteVehicleReturn(note, 'sale-1', accessForRole(member.role), 'CN-2026-0025')
  return (
    <RecordPage back={{ to: '/finance/credit-notes', label: 'back' }} title="CN-2026-0025" actions={actions} notices={notice ? [notice] : []} side={card}>
      {dialog}
    </RecordPage>
  )
}

function renderPage(role: Role, data: unknown, note = creditNote) {
  member.role = role
  asMock(vehicleStockApi.useVehicleSaleReversal).mockReturnValue({ data })
  asMock(vehicleStockApi.useReverseVehicleSale).mockReturnValue({ mutateAsync, isPending: false })
  return render(
    <MemoryRouter>
      <Page note={note} />
      <EntityActionConfirmHost />
    </MemoryRouter>,
  )
}

describe('useCreditNoteVehicleReturn (AUT-2946)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mutateAsync.mockResolvedValue(reversal({ status: 'REVERSED', eligible: false }))
  })
  afterEach(() => cleanup())

  it('WHEN the sale is fully credited THEN the action asks once and takes the vehicle back after confirming', async () => {
    renderPage('OWNER', reversal())
    expect(screen.getByTestId('credit-note-vehicle-return-hint')).toHaveTextContent('VS-2026-0001')

    fireEvent.click(screen.getByRole('button', { name: hint.action }))
    expect(mutateAsync).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: hint.confirm }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'sale-1', tradeIn: undefined }))
  })

  it('WHEN the role may not reverse sales THEN a hint names who does it and no button shows', () => {
    renderPage('ACCOUNTING', reversal())
    expect(screen.getByTestId('credit-note-vehicle-return-readonly')).toHaveTextContent(hint.readOnly)
    expect(screen.queryByRole('button', { name: hint.action })).not.toBeInTheDocument()
  })

  it.each([
    ['open', reversal()],
    ['blocked', reversal({ eligible: false, blockedCode: 'VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD' })],
    ['done', reversal({ status: 'REVERSED', eligible: false })],
  ])('WHEN the return is %s THEN only a role that may open the vehicle gets the link', (_state, data) => {
    renderPage('OWNER', data)
    expect(screen.getByRole('link', { name: hint.openVehicle })).toHaveAttribute('href', '/vehicles/veh-1')
    cleanup()
    renderPage('ACCOUNTING', data)
    expect(screen.getByText(/VS-2026-0001/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: hint.openVehicle })).not.toBeInTheDocument()
  })

  it('WHEN the take-back clears fields of the former owner THEN the message names them (AUT-4284)', async () => {
    mutateAsync.mockResolvedValue(reversal({ status: 'REVERSED', eligible: false, cleared_custom_fields: [{ key: 'flotte', label: 'Flottennummer', label_en: null }] }))
    renderPage('OWNER', reversal())
    fireEvent.click(screen.getByRole('button', { name: hint.action }))
    fireEvent.click(await screen.findByRole('button', { name: hint.confirm }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(hint.toast.done, { description: 'Geleerte Felder: Flottennummer', duration: 10_000 }))
  })

  it('WHEN the take-back fails THEN the reason shows and the button stays', async () => {
    mutateAsync.mockRejectedValue(new Error())
    renderPage('OWNER', reversal())
    fireEvent.click(screen.getByRole('button', { name: hint.action }))
    fireEvent.click(await screen.findByRole('button', { name: hint.confirm }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(hint.toast.failed))
    await waitFor(() => expect(screen.getByRole('button', { name: hint.action })).toBeEnabled())
  })

  const withTradeIn = (returnBlockedCode: string | null = null) =>
    reversal({ tradeIn: { vehicleLabel: '2016 Skoda Octavia', returnBlockedCode } })
  const openDialog = async () => {
    fireEvent.click(screen.getByRole('button', { name: hint.action }))
    return screen.findByRole('dialog')
  }

  it('WHEN the sale had a trade-in THEN the dialog asks about that car with "keep" preselected', async () => {
    renderPage('OWNER', withTradeIn())
    const dialog = await openDialog()
    expect(dialog).toHaveTextContent('2016 Skoda Octavia')
    expect(screen.getByRole('radio', { name: hint.tradeIn.keep })).toBeChecked()
    expect(mutateAsync).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: hint.confirm }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'sale-1', tradeIn: 'KEEP' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('WHEN the kept car is already sold THEN the dialog says to correct it by hand (AUT-4240)', async () => {
    renderPage('OWNER', reversal({ tradeIn: { vehicleLabel: '2016 Skoda Octavia', returnBlockedCode: null, correctByHand: true } }))
    const dialog = await openDialog()
    expect(dialog).toHaveTextContent('von Hand korrigieren')
    fireEvent.click(screen.getByRole('radio', { name: hint.tradeIn.return }))
    expect(dialog).not.toHaveTextContent('von Hand korrigieren')
  })

  it('WHEN "return" is picked THEN the car goes back with the take-back', async () => {
    renderPage('OWNER', withTradeIn())
    await openDialog()
    fireEvent.click(screen.getByRole('radio', { name: hint.tradeIn.return }))
    fireEvent.click(screen.getByRole('button', { name: hint.confirm }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'sale-1', tradeIn: 'RETURN' }))
  })

  it.each([
    ['VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD', hint.tradeIn.blocked.sold],
    ['VEHICLE_PURCHASE_REVERSAL_IN_PREP', hint.tradeIn.blocked.inPrep],
    ['VEHICLE_PURCHASE_REVERSAL_RESERVED', hint.tradeIn.blocked.reserved],
    ['FISCAL_PERIOD_LOCKED', hint.tradeIn.blocked.periodLocked],
    ['VEHICLE_SALE_TRADE_IN_CREDIT_USED', hint.tradeIn.blocked.creditUsed],
  ])('WHEN %s blocks the return THEN only keeping is offered, with the reason', async (code, reason) => {
    renderPage('OWNER', withTradeIn(code))
    await openDialog()
    const back = screen.getByRole('radio', { name: hint.tradeIn.return })
    expect(back).toBeDisabled()
    expect(back).toHaveAccessibleDescription(reason)
    expect(screen.getByRole('radio', { name: hint.tradeIn.keep })).toBeChecked()
  })

  it('WHEN the bank of the trade-in car was paid THEN the reason names the payment (AUT-4601)', async () => {
    renderPage(
      'OWNER',
      reversal({
        tradeIn: {
          vehicleLabel: '2016 Skoda Octavia',
          returnBlockedCode: 'VEHICLE_PURCHASE_REVERSAL_BANK_PAID',
          bankPayment: { bank: 'Testbank', amount: '9000.00', paidOn: '2031-02-01' },
        },
      }),
    )
    await openDialog()
    expect(screen.getByRole('radio', { name: hint.tradeIn.return })).toHaveAccessibleDescription(/Testbank.*9\.000,00.*01\.02\.2031/)
  })

  it('WHEN the take-back with a trade-in fails THEN the dialog stays open', async () => {
    mutateAsync.mockRejectedValue(new Error('nope'))
    renderPage('OWNER', withTradeIn())
    await openDialog()
    fireEvent.click(screen.getByRole('button', { name: hint.confirm }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('WHEN the vehicle was sold again THEN the action is blocked with the resold reason', () => {
    renderPage(
      'OWNER',
      reversal({ eligible: false, blockedCode: 'VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD' }),
    )
    expect(screen.getByTestId('credit-note-vehicle-return-blocked')).toHaveTextContent(
      hint.blocked.VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD,
    )
    expect(screen.queryByRole('button', { name: hint.action })).not.toBeInTheDocument()
  })

  it('WHEN the credit is only partial THEN nothing shows', () => {
    renderPage(
      'OWNER',
      reversal({ eligible: false, blockedCode: 'VEHICLE_SALE_REVERSAL_NOT_FULLY_CREDITED' }),
    )
    expect(screen.queryByTestId('credit-note-vehicle-return-hint')).not.toBeInTheDocument()
  })

  it('WHEN the sale is already reversed THEN a done notice links to the vehicle', () => {
    renderPage('OWNER', reversal({ status: 'REVERSED', eligible: false, blockedCode: 'VEHICLE_SALE_REVERSAL_NOT_INVOICED' }))
    expect(screen.getByTestId('credit-note-vehicle-return-done')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: hint.openVehicle })).toHaveAttribute('href', '/vehicles/veh-1')
  })

  it('WHEN the credit note is still a draft THEN nothing shows', () => {
    renderPage('OWNER', reversal(), { ...creditNote, status: 'DRAFT' })
    expect(screen.queryByTestId('credit-note-vehicle-return-hint')).not.toBeInTheDocument()
  })
})
