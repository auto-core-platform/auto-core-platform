import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { StockReservation } from './stock-reservation-panel'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/customers', () => ({
  useCustomer: (id: string) => ({ data: id === 'cust-1' ? { block_level: 'ALL', block_reason: 'Offene Posten' } : undefined }),
  useCustomers: () => ({ data: { data: [{ id: 'cust-9', type: 'PRIVATE', first_name: 'Pilot', last_name: 'Customer' }] } }),
}))

const base = {
  id: 'veh-1', stock_status: 'IN_STOCK', reserved_for_customer: null, reserved_until: null, reservation_note: null,
} as unknown as VehicleStockDetail
const reservedVehicle = {
  ...base,
  stock_status: 'RESERVED',
  reserved_for_customer: { id: 'cust-1', first_name: 'Susi', last_name: 'Sorglos' },
  reserved_until: '2020-01-01',
  reservation_note: 'Finanzierung in Prüfung',
  reservation_deposit: '500.00',
  reserved_by: { id: 'u-1', firstName: 'Anna', lastName: 'Admin', email: 'a@x.at' },
  reservation_history: [
    {
      id: 'h-1', occurred_at: '2019-12-30T10:00:00.000Z', event: 'RESERVED', actor_name: 'Anna Huber',
      customer_name: 'Susi Sorglos', previous_customer_name: null, reserved_until: '2020-01-01', note: null,
    },
  ],
} as unknown as VehicleStockDetail
const t = deVehicleStock.reservation

function renderPanel(vehicle: VehicleStockDetail, reserve = vi.fn().mockResolvedValue(true)) {
  render(<StockReservation vehicle={vehicle} reserving={false} reserve={reserve} />)
  return reserve
}

afterEach(cleanup)

describe('StockReservation', () => {
  it('WHEN a vehicle is not reserved THEN it offers to reserve and shows the empty state', () => {
    renderPanel(base)
    expect(screen.getByText(t.none)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: t.reserve })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t.release })).not.toBeInTheDocument()
  })

  it('WHEN the reserving customer is blocked THEN the dialog says so with the reason (AUT-3573)', async () => {
    renderPanel(reservedVehicle)
    fireEvent.click(screen.getByRole('button', { name: t.change }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.confirm.change.action }))
    expect(await screen.findByTestId('buyer-blocked')).toHaveTextContent('Kunde gesperrt: Offene Posten')
  })

  it('WHEN the release question is cancelled THEN nothing is saved', async () => {
    const reserve = renderPanel(reservedVehicle)
    fireEvent.click(screen.getByRole('button', { name: t.release }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.cancel }))
    expect(reserve).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it.each([
    { name: 'free', vehicle: base, labels: [t.reserve] },
    { name: 'reserved', vehicle: reservedVehicle, labels: [t.change, t.release] },
  ])('WHEN the vehicle is $name THEN Cmd+K offers exactly the matching reservation actions', ({ vehicle, labels }) => {
    renderPanel(vehicle)
    const { result } = renderHook(() => useCurrentRecordActions({ entity: 'vehicle_stock', id: vehicle.id }))
    expect(result.current.map((item) => item.label)).toEqual(labels)
  })
})
