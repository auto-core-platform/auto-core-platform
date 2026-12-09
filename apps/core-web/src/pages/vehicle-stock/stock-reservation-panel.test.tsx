import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { StockReservation } from './stock-reservation-panel'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/customers', () => ({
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
      id: 'h-1', occurred_at: '2019-12-30T10:00:00.000Z', event: 'RESERVED', actor_email: 'a@x.at',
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

  it('WHEN the reservation is past its validity THEN customer, until, creator, note, deposit and the expired badge show', () => {
    renderPanel(reservedVehicle)
    const summary = screen.getByTestId('stock-reservation-summary')
    expect(summary).toHaveTextContent('Susi Sorglos bis 01.01.2020 (von Anna Admin)')
    expect(within(summary).getByText(t.expired)).toBeInTheDocument()
    expect(summary).toHaveTextContent('Finanzierung in Prüfung')
    expect(summary).toHaveTextContent('500,00')
    expect(screen.getByTestId('stock-reservation-history')).toHaveTextContent('Reserviert für Susi Sorglos')
  })

  it('WHEN a valid reservation is shown THEN no expired badge is shown', () => {
    renderPanel({ ...reservedVehicle, reserved_until: '2999-01-01' } as VehicleStockDetail)
    expect(screen.queryByText(t.expired)).not.toBeInTheDocument()
  })

  it('WHEN releasing THEN it asks first and only a confirmation saves the release', async () => {
    const reserve = renderPanel(reservedVehicle)
    fireEvent.click(screen.getByRole('button', { name: t.release }))
    const dialog = await screen.findByRole('alertdialog')
    expect(reserve).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: t.confirm.release.action }))
    expect(reserve).toHaveBeenCalledWith({ reserved_for_customer_id: null })
  })

  it('WHEN the release question is cancelled THEN nothing is saved', async () => {
    const reserve = renderPanel(reservedVehicle)
    fireEvent.click(screen.getByRole('button', { name: t.release }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.cancel }))
    expect(reserve).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('WHEN re-reserving THEN it asks first, then opens the form and saves note and deposit', async () => {
    const reserve = renderPanel(reservedVehicle)
    fireEvent.click(screen.getByRole('button', { name: t.change }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.confirm.change.action }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('combobox'))
    fireEvent.click(await screen.findByText('Pilot Customer'))
    fireEvent.change(within(dialog).getByLabelText(t.note), { target: { value: 'Barzahler' } })
    fireEvent.change(within(dialog).getByLabelText(t.deposit), { target: { value: '250,50' } })
    fireEvent.click(within(dialog).getByRole('button', { name: t.save }))
    expect(reserve).toHaveBeenCalledWith(
      expect.objectContaining({ reserved_for_customer_id: 'cust-9', reservation_note: 'Barzahler', reservation_deposit: 250.5 }),
    )
  })

  it('WHEN the server rejects the reservation THEN the dialog stays open', async () => {
    renderPanel(base, vi.fn().mockResolvedValue(false))
    fireEvent.click(screen.getByRole('button', { name: t.reserve }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: t.save })).toBeDisabled()
    fireEvent.click(within(dialog).getByRole('combobox'))
    fireEvent.click(await screen.findByText('Pilot Customer'))
    fireEvent.click(within(dialog).getByRole('button', { name: t.save }))
    await vi.waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
  })
})
