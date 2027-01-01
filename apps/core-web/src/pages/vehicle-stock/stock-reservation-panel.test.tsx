import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { StockReservation } from './stock-reservation-panel'

vi.mock('@/api/usePostingLock', () => ({ useBookingLock: () => undefined }))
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
  reservation_deposit_method: 'BANK_TRANSFER',
  reservation_deposit_received_on: '2019-12-30',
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

  it.each([
    ['2026-01-31T23:30:00.000Z', '01.02.2026'],
    ['2026-06-30T22:30:00.000Z', '01.07.2026'],
  ])('WHEN a step happened at %s (00:30 local) THEN the history shows the local day %s (AUT-4469)', (occurredAt, day) => {
    const [entry] = reservedVehicle.reservation_history ?? []
    renderPanel({ ...reservedVehicle, reservation_history: [{ ...entry, occurred_at: occurredAt, reserved_until: '2026-12-12T00:00:00.000Z' }] })
    const history = screen.getByTestId('stock-reservation-history')
    expect(history).toHaveTextContent(day)
    expect(history).toHaveTextContent('12.12.2026')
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
    fireEvent.click(within(dialog).getByRole('radio', { name: t.methods.BANK_TRANSFER }))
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

describe('reservation deposit as received money (AUT-4444)', () => {
  const openChange = async () => {
    fireEvent.click(screen.getByRole('button', { name: t.change }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.confirm.change.action }))
    return screen.findByRole('dialog')
  }
  const save = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: t.save })

  it('WHEN a deposit has no payment type THEN saving is blocked with the reason, and the chosen type is sent', async () => {
    const reserve = renderPanel(base)
    fireEvent.click(screen.getByRole('button', { name: t.reserve }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('combobox'))
    fireEvent.click(await screen.findByText('Pilot Customer'))
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText(t.deposit), { target: { value: '300' } })
    expect(save(dialog)).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(t.blocked.method)

    fireEvent.click(within(dialog).getByRole('radio', { name: t.methods.CASH }))
    fireEvent.change(within(dialog).getByLabelText(t.receiptNumber), { target: { value: ' B-17 ' } })
    fireEvent.click(save(dialog))

    expect(reserve).toHaveBeenLastCalledWith(
      expect.objectContaining({
        reservation_deposit: 300,
        reservation_deposit_method: 'CASH',
        reservation_deposit_received_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        reservation_deposit_receipt_number: 'B-17',
      }),
      expect.any(Function),
    )
  })

  it('WHEN a reserved vehicle carries a deposit THEN the summary names type and day', () => {
    renderPanel(reservedVehicle)
    expect(screen.getByTestId('stock-reservation-summary')).toHaveTextContent(/Überweisung am 30\.12\.2019/)
  })

  it('WHEN the deposit was taken without a payment type THEN the summary says so', () => {
    renderPanel({ ...reservedVehicle, reservation_deposit_method: null })
    expect(screen.getByTestId('stock-reservation-summary')).toHaveTextContent(t.methodMissing)
  })

  it('WHEN the deposit moves off the customer THEN the dialog asks what happens with the money', async () => {
    const reserve = renderPanel(reservedVehicle)
    const dialog = await openChange()
    expect(within(dialog).queryByRole('radio', { name: t.resolutions.PAID_BACK })).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('combobox'))
    fireEvent.click(await screen.findByText('Pilot Customer'))
    expect(save(dialog)).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(t.blocked.resolution)

    fireEvent.click(within(dialog).getByRole('radio', { name: t.resolutions.PAID_BACK }))
    expect(save(dialog)).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(t.blocked.payBackMethod)
    fireEvent.click(within(dialog).getByRole('radio', { name: t.payBackMethods.BANK_TRANSFER }))
    fireEvent.click(save(dialog))

    expect(reserve).toHaveBeenLastCalledWith(
      expect.objectContaining({
        reservation_deposit: null,
        reservation_deposit_resolution: 'PAID_BACK',
        reservation_deposit_payback_method: 'BANK_TRANSFER',
      }),
      expect.any(Function),
    )
  })

  const reserveNew = async (vehicle: typeof base) => {
    const reserve = renderPanel(vehicle)
    fireEvent.click(screen.getByRole('button', { name: t.reserve }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('combobox'))
    fireEvent.click(await screen.findByText('Pilot Customer'))
    fireEvent.change(within(dialog).getByLabelText(t.deposit), { target: { value: '2000' } })
    return { dialog, reserve }
  }

  it('WHEN ACP is the register of the site THEN only bank transfer is offered and the dialog says why (AUT-4688)', async () => {
    const { dialog, reserve } = await reserveNew({ ...base, reservation_deposit_acp_register: true })
    expect(within(dialog).queryByRole('radio', { name: t.methods.CASH })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('radio', { name: t.methods.CARD })).not.toBeInTheDocument()
    expect(within(dialog).getByText(t.bankOnly)).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('radio', { name: t.methods.BANK_TRANSFER }))
    fireEvent.click(save(dialog))

    expect(reserve).toHaveBeenLastCalledWith(
      expect.objectContaining({ reservation_deposit: 2000, reservation_deposit_method: 'BANK_TRANSFER' }),
      expect.any(Function),
    )
  })

  it('WHEN a site has no ACP register THEN cash needs the receipt number of the register (AUT-4688)', async () => {
    const { dialog } = await reserveNew(base)
    fireEvent.click(within(dialog).getByRole('radio', { name: t.methods.CASH }))

    expect(save(dialog)).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(t.blocked.receipt)
    expect(within(dialog).getByLabelText(t.receiptNumber)).toHaveAttribute('aria-required', 'true')
    fireEvent.change(within(dialog).getByLabelText(t.receiptNumber), { target: { value: 'B-1' } })
    expect(save(dialog)).toBeEnabled()
  })

  it('WHEN a stored cash deposit sits on an ACP register site THEN it saves unchanged but takes no new amount (AUT-4688)', async () => {
    renderPanel({
      ...reservedVehicle,
      reservation_deposit_method: 'CASH',
      reservation_deposit_receipt_number: null,
      reservation_deposit_acp_register: true,
    })
    const dialog = await openChange()
    expect(within(dialog).getByRole('radio', { name: t.methods.CASH })).toBeChecked()
    expect(save(dialog)).toBeEnabled()

    fireEvent.change(within(dialog).getByLabelText(t.deposit), { target: { value: '5000' } })

    expect(save(dialog)).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(t.blocked.bankOnly)
  })

  it('WHEN a reservation with a deposit is lifted THEN the answer is required and sent', async () => {
    const reserve = renderPanel(reservedVehicle)
    fireEvent.click(screen.getByRole('button', { name: t.release }))
    const dialog = await screen.findByRole('alertdialog')
    const action = within(dialog).getByRole('button', { name: t.confirm.release.action })
    expect(action).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(t.blocked.resolution)

    fireEvent.click(within(dialog).getByRole('radio', { name: t.resolutions.CUSTOMER_CREDIT }))
    fireEvent.click(action)

    expect(reserve).toHaveBeenCalledWith(
      expect.objectContaining({ reserved_for_customer_id: null, reservation_deposit_resolution: 'CUSTOMER_CREDIT' }),
    )
  })

  it('WHEN a reservation without a deposit is lifted THEN nothing is asked about money', async () => {
    const reserve = renderPanel({ ...reservedVehicle, reservation_deposit: null })
    fireEvent.click(screen.getByRole('button', { name: t.release }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: t.confirm.release.action }))
    expect(reserve.mock.calls[0]?.[0]).not.toHaveProperty('reservation_deposit_resolution')
  })

  it('WHEN a step recorded what happened to the money THEN the history says it', () => {
    const [entry] = reservedVehicle.reservation_history!
    renderPanel({
      ...reservedVehicle,
      reservation_history: [{ ...entry, event: 'RESERVATION_RELEASED', deposit: null, previous_deposit: '500.00', deposit_resolution: 'PAID_BACK' }],
    })
    expect(screen.getByTestId('stock-reservation-history')).toHaveTextContent(t.resolved.PAID_BACK)
  })
})

describe('reservation validity (AUT-3596)', () => {
  it('WHEN the validity lies before today THEN the field says so and saving is blocked', async () => {
    const reserve = renderPanel(base)
    fireEvent.click(screen.getByRole('button', { name: t.reserve }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('combobox'))
    fireEvent.click(await screen.findByText('Pilot Customer'))
    const until = within(dialog).getByRole('textbox', { name: t.until })
    fireEvent.change(until, { target: { value: '01.01.2020' } })

    expect(within(dialog).getByRole('alert')).toHaveTextContent(t.blocked.untilPast)
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(t.blocked.untilPast)
    expect(within(dialog).getByRole('button', { name: t.save })).toBeDisabled()
    expect(reserve).not.toHaveBeenCalled()
  })
})

describe('re-reserving an expired reservation (AUT-3596)', () => {
  it('WHEN the stored validity has passed THEN the dialog suggests a new day and can save', async () => {
    const reserve = renderPanel(reservedVehicle)
    fireEvent.click(screen.getByRole('button', { name: t.change }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.confirm.change.action }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('textbox', { name: t.until })).not.toHaveValue('01.01.2020')
    fireEvent.click(within(dialog).getByRole('button', { name: t.save }))
    expect(reserve).toHaveBeenCalledOnce()
  })
})
