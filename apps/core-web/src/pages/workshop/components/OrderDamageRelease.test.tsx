// @vitest-environment jsdom
import { fireEvent, render, renderHook, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as loanerApi from '@/api/loaner-vehicles'
import type { WorkshopOrder } from '@/api/types'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { accessForRole } from '@/access/test-access'
import { OrderDamageReleaseButton } from './OrderDamageReleaseButton'
import { useOrderDamageRepair } from './use-order-damage-repair'

vi.mock('@/api/loaner-vehicles')
const role = vi.hoisted(() => ({ current: 'SALES' as 'SALES' | 'TECH' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current) }))
const repairLoanerDamages = vi.hoisted(() => vi.fn())
vi.mock('@/features/actions/use-work-order-action-run-context', () => ({
  useWorkOrderActionRunContext: () => ({ repairLoanerDamages }),
}))

const order = { id: 'order-1', status: 'COMPLETED', loanerVehicleId: 'loaner-1', vehicle: { id: 'veh-1' } } as unknown as WorkshopOrder
const damage = { id: 'd1', loanerVehicleId: 'loaner-1', zone: 'REAR', note: 'Delle', repairOrderId: 'order-1' }

function mockData(damages: unknown[]) {
  vi.mocked(loanerApi.useLoanerVehicleDamages).mockReturnValue({ data: { data: damages } } as never)
}

describe('AUT-3996: damage repaired question on the order', () => {
  beforeEach(() => {
    role.current = 'SALES'
    repairLoanerDamages.mockReset()
    mockData([damage])
  })

  it('WHEN the damage order is finished THEN confirming marks the damage repaired and frees the car', () => {
    const { result } = renderHook(() => useOrderDamageRepair(order))
    render(
      <>
        <OrderDamageReleaseButton repair={result.current!} />
        <EntityActionConfirmHost />
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Prüfen' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Schaden repariert? Wagen wieder verfügbar?')
    expect(repairLoanerDamages).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Ja, freigeben' }))
    expect(repairLoanerDamages).toHaveBeenCalledWith('loaner-1', ['d1'], true)
  })

  it('WHEN the order is still open, has no damage or the role may not edit loaners THEN nothing is asked', () => {
    const open = { ...order, status: 'IN_PROGRESS' } as WorkshopOrder
    expect(renderHook(() => useOrderDamageRepair(open)).result.current).toBeNull()
    // A customer's car asks for no damages at all.
    vi.mocked(loanerApi.useLoanerVehicleDamages).mockClear()
    renderHook(() => useOrderDamageRepair({ ...order, loanerVehicleId: undefined }))
    expect(loanerApi.useLoanerVehicleDamages).toHaveBeenLastCalledWith(undefined)
    mockData([{ ...damage, repairOrderId: 'other' }])
    expect(renderHook(() => useOrderDamageRepair(order)).result.current).toBeNull()
    mockData([damage])
    role.current = 'TECH'
    expect(renderHook(() => useOrderDamageRepair(order)).result.current).toBeNull()
  })
})
