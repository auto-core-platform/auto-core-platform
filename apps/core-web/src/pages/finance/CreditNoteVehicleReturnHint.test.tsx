import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { CreditNoteVehicleReturnHint } from './CreditNoteVehicleReturnHint'
import deFinance from '../../../../../locales/de/finance.json'

vi.mock('@/api/vehicle-stock')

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
  costBasis: '15000.00',
  ...over,
})

const mutateAsync = vi.fn()

function renderHint(role: 'OWNER' | 'SALES' | 'TECH', data: unknown, note = creditNote) {
  asMock(vehicleStockApi.useVehicleSaleReversal).mockReturnValue({ data })
  asMock(vehicleStockApi.useReverseVehicleSale).mockReturnValue({ mutateAsync, isPending: false })
  return render(
    <MemoryRouter>
      <CreditNoteVehicleReturnHint creditNote={note} vehicleSaleId="sale-1" access={accessForRole(role)} />
      <EntityActionConfirmHost />
    </MemoryRouter>,
  )
}

describe('CreditNoteVehicleReturnHint (AUT-2946)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mutateAsync.mockResolvedValue(reversal({ status: 'REVERSED', eligible: false }))
  })
  afterEach(() => cleanup())

  it('WHEN the sale is fully credited THEN the action asks once and takes the vehicle back after confirming', async () => {
    renderHint('OWNER', reversal())
    expect(screen.getByTestId('credit-note-vehicle-return-hint')).toHaveTextContent('VS-2026-0001')

    fireEvent.click(screen.getByRole('button', { name: hint.action }))
    expect(mutateAsync).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: hint.confirm }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith('sale-1'))
  })

  it('WHEN the role may not reverse sales THEN a hint names who does it and no button shows', () => {
    renderHint('TECH', reversal())
    expect(screen.getByTestId('credit-note-vehicle-return-readonly')).toHaveTextContent(hint.readOnly)
    expect(screen.queryByRole('button', { name: hint.action })).not.toBeInTheDocument()
  })

  it('WHEN a trade-in blocks the reversal THEN the reason shows and no button', () => {
    renderHint(
      'OWNER',
      reversal({ eligible: false, blockedCode: 'VEHICLE_SALE_REVERSAL_TRADE_IN' }),
    )
    expect(screen.getByTestId('credit-note-vehicle-return-blocked')).toHaveTextContent(
      hint.blocked.VEHICLE_SALE_REVERSAL_TRADE_IN,
    )
    expect(screen.queryByRole('button', { name: hint.action })).not.toBeInTheDocument()
  })

  it('WHEN the vehicle was sold again THEN the action is blocked with the resold reason', () => {
    renderHint(
      'OWNER',
      reversal({ eligible: false, blockedCode: 'VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD' }),
    )
    expect(screen.getByTestId('credit-note-vehicle-return-blocked')).toHaveTextContent(
      hint.blocked.VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD,
    )
  })

  it('WHEN the credit is only partial THEN nothing shows', () => {
    renderHint(
      'OWNER',
      reversal({ eligible: false, blockedCode: 'VEHICLE_SALE_REVERSAL_NOT_FULLY_CREDITED' }),
    )
    expect(screen.queryByTestId('credit-note-vehicle-return-hint')).not.toBeInTheDocument()
  })

  it('WHEN the sale is already reversed THEN a done notice links to the vehicle', () => {
    renderHint('OWNER', reversal({ status: 'REVERSED', eligible: false, blockedCode: 'VEHICLE_SALE_REVERSAL_NOT_INVOICED' }))
    expect(screen.getByTestId('credit-note-vehicle-return-done')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: hint.openVehicle })).toHaveAttribute('href', '/vehicles/veh-1')
  })

  it('WHEN the credit note is still a draft THEN nothing shows', () => {
    renderHint('OWNER', reversal(), { ...creditNote, status: 'DRAFT' })
    expect(screen.queryByTestId('credit-note-vehicle-return-hint')).not.toBeInTheDocument()
  })
})
