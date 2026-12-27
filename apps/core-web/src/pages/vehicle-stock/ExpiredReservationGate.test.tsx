import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { format, subDays } from 'date-fns'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { viennaToday } from '@/lib/remaining-days'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { blockingExpiredReservation } from './expired-reservation'
import { useExpiredReservationGate } from './ExpiredReservationGate'

const patch = vi.hoisted(() => vi.fn())
const invalidate = vi.hoisted(() => vi.fn())
const toastError = vi.hoisted(() => vi.fn())
vi.mock('@/api/vehicle-stock', () => ({
  usePatchVehicleStock: () => ({ mutateAsync: patch, isPending: false }),
  vehicleStockKeys: { all: ['vehicle-stock'] },
}))
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: invalidate }) }))
vi.mock('sonner', () => ({ toast: { error: toastError } }))

const t = deVehicleStock.reservation
const today = viennaToday()
const daysAgo = (days: number) => format(subDays(new Date(`${today}T12:00:00`), days), 'yyyy-MM-dd')

const vehicle = (overrides: Record<string, unknown> = {}) => ({
  id: 'veh-1',
  stock_status: 'RESERVED',
  reserved_for_customer_id: 'cust-susi',
  reserved_for_customer: { id: 'cust-susi', first_name: 'Susi', last_name: 'Sorglos', company_name: null },
  reserved_until: daysAgo(19),
  reserved_at: '2026-01-02T10:00:00.000Z',
  reservation_deposit: null,
  ...overrides,
}) as unknown as VehicleStockDetail

function Sale({ car, buyerId = 'cust-max', active = true }: { car: VehicleStockDetail; buyerId?: string; active?: boolean }) {
  const gate = useExpiredReservationGate({ vehicle: car, buyer: { id: buyerId }, sale: undefined, locked: !active })
  return (
    <>
      <p>{gate.editable ? 'free' : 'blocked'}</p>
      {gate.notice}
    </>
  )
}

const question = 'Reservierung für Susi Sorglos ist seit 19 Tagen abgelaufen. Aufheben und verkaufen?'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('blockingExpiredReservation', () => {
  it.each<[string, Partial<Record<string, unknown>>, string, string | undefined, boolean]>([
    ['another buyer', {}, 'cust-max', undefined, true],
    ['a car in preparation', { stock_status: 'IN_PREP' }, 'cust-max', undefined, true],
    ['the reserving customer', {}, 'cust-susi', undefined, false],
    ['the reserving leasing driver', {}, 'cust-bank', 'cust-susi', false],
    ['the last valid day', { reserved_until: today }, 'cust-max', undefined, false],
    ['no validity day', { reserved_until: null }, 'cust-max', undefined, false],
    ['a sold car', { stock_status: 'SOLD' }, 'cust-max', undefined, false],
  ])('WHEN %s THEN the block is as expected', (_case, overrides, buyer, driver, blocks) => {
    expect(blockingExpiredReservation(vehicle(overrides), buyer, driver, today) !== null).toBe(blocks)
  })
})

describe('useExpiredReservationGate (AUT-3596)', () => {
  it('WHEN another customer buys THEN one question releases the reservation', async () => {
    patch.mockResolvedValue({})
    render(<Sale car={vehicle()} />)
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(question)
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: t.expiredSale.action }))

    expect(patch).toHaveBeenCalledExactlyOnceWith({
      reserved_for_customer_id: null,
      expected_reserved_for_customer_id: 'cust-susi',
      expected_reserved_at: '2026-01-02T10:00:00.000Z',
    })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('WHEN a deposit is held THEN the question names it and asks what happens with it', async () => {
    patch.mockResolvedValue({})
    render(<Sale car={vehicle({ reservation_deposit: '500.00' })} />)
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(/Anzahlung .*500,00.*Was passiert mit dem Geld/)
    const confirm = within(dialog).getByRole('button', { name: t.expiredSale.action })
    expect(confirm).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(t.blocked.resolution)

    fireEvent.click(within(dialog).getByRole('radio', { name: t.resolutions.CUSTOMER_CREDIT }))
    fireEvent.click(confirm)

    expect(patch).toHaveBeenCalledWith(expect.objectContaining({ reservation_deposit_resolution: 'CUSTOMER_CREDIT' }))
  })

  it('WHEN the question is cancelled THEN nothing is saved, the sale waits and can ask again', async () => {
    render(<Sale car={vehicle()} />)
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.cancel }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(patch).not.toHaveBeenCalled()
    expect(screen.getByText('blocked')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: t.expiredSale.action }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(question)
  })

  it('WHEN the release is refused THEN the error shows and the reservation is read again', async () => {
    patch.mockRejectedValue(new Error('Reservierung geändert'))
    render(<Sale car={vehicle()} />)
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.expiredSale.action }))

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['vehicle-stock'] }))
    expect(toastError).toHaveBeenCalledOnce()
    expect(screen.getByTestId('expired-reservation-notice')).toBeInTheDocument()
  })

  it('WHEN the sale can no longer be edited THEN nothing is asked', () => {
    render(<Sale car={vehicle()} active={false} />)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.queryByTestId('expired-reservation-notice')).not.toBeInTheDocument()
  })
})
