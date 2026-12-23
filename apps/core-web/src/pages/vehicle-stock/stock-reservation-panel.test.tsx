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

  it('WHEN a journal entry carries a deposit THEN the history names the amount (AUT-3575)', () => {
    const [entry] = reservedVehicle.reservation_history!
    renderPanel({ ...reservedVehicle, reservation_history: [{ ...entry, deposit: '1000.00' }] })
    expect(screen.getByTestId('stock-reservation-history')).toHaveTextContent(/Anzahlung .*1\.000,00/)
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

  const conflict = { customerId: 'cust-7', customerName: 'Max Mustermann', reservedByName: 'Bert Berger', reservedAt: '2026-01-02T10:00:00.000Z' }
  /** The server refuses the first write with the reservation that got there first. */
  const refuseOnce = (with_: typeof conflict | Record<keyof typeof conflict, null>) =>
    vi.fn().mockImplementationOnce((_patch, onConflict) => {
      onConflict(with_)
      return Promise.resolve(false)
    }).mockResolvedValue(true)

  it('WHEN someone else reserved first THEN the dialog names customer and seller and re-reserves against that', async () => {
    const reserve = renderPanel(base, refuseOnce(conflict))
    fireEvent.click(screen.getByRole('button', { name: t.reserve }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('combobox'))
    fireEvent.click(await screen.findByText('Pilot Customer'))
    fireEvent.change(within(dialog).getByLabelText(t.deposit), { target: { value: '200' } })
    fireEvent.click(within(dialog).getByRole('button', { name: t.save }))

    expect(await within(dialog).findByText('Inzwischen für Max Mustermann reserviert (von Bert Berger).')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: t.save })).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: t.confirm.change.action }))
    expect(within(dialog).getByLabelText(t.deposit)).toHaveValue('')
    fireEvent.click(within(dialog).getByRole('button', { name: t.save }))

    expect(reserve).toHaveBeenLastCalledWith(
      expect.objectContaining({
        reserved_for_customer_id: 'cust-9',
        expected_reserved_for_customer_id: 'cust-7',
        expected_reserved_at: conflict.reservedAt,
        reservation_deposit: null,
      }),
      expect.any(Function),
    )
  })

  it('WHEN the reservation was released meanwhile THEN the dialog says so', async () => {
    renderPanel(reservedVehicle, refuseOnce({ customerId: null, customerName: null, reservedByName: null, reservedAt: null }))
    fireEvent.click(screen.getByRole('button', { name: t.change }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.confirm.change.action }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: t.save }))

    expect(await within(dialog).findByText(t.conflict.released)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: t.conflict.continue })).toBeInTheDocument()
  })

  it('WHEN another customer is picked while re-reserving THEN the deposit does not travel with them', async () => {
    renderPanel(reservedVehicle)
    fireEvent.click(screen.getByRole('button', { name: t.change }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.confirm.change.action }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(t.deposit)).toHaveValue('500,00')
    fireEvent.click(within(dialog).getByRole('combobox'))
    fireEvent.click(await screen.findByText('Pilot Customer'))
    expect(within(dialog).getByLabelText(t.deposit)).toHaveValue('')
  })

  it('WHEN the history holds deposits THEN each step shows its amount and the replaced one', () => {
    renderPanel({
      ...reservedVehicle,
      reservation_history: [
        { id: 'h-3', occurred_at: '2019-12-31T10:00:00.000Z', event: 'RESERVATION_RELEASED', actor_name: null, customer_name: 'Max', previous_customer_name: 'Max', reserved_until: null, deposit: null, previous_deposit: '200.00', note: null },
        { id: 'h-2', occurred_at: '2019-12-30T10:00:00.000Z', event: 'RESERVATION_CHANGED', actor_name: null, customer_name: 'Max', previous_customer_name: 'Susi', reserved_until: null, deposit: '200.00', previous_deposit: '1000.00', note: null },
      ],
    })
    const [released, changed] = within(screen.getByTestId('stock-reservation-history')).getAllByRole('listitem')
    expect(released.textContent).toMatch(/Anzahlung.*200,00/)
    expect(changed.textContent).toMatch(/Anzahlung.*200,00.*vorher.*1\.000,00/)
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
