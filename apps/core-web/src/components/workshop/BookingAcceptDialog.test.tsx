import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { BookingRequestItem, BookingRequestMatch } from '@/api/online-booking'
import deWorkshop from '../../../../../locales/de/workshop.json'
import { BookingAcceptDialog } from './BookingAcceptDialog'

const match: BookingRequestMatch = { customerStatus: 'NEW', customer: null, candidates: [], vehicleStatus: 'NEW', vehicle: null }

vi.mock('@/api/online-booking', () => ({ useBookingRequestMatch: () => ({ data: match }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/access/access', () => ({ can: () => false }))
vi.mock('@/components/customers/BillToCustomerPicker', () => ({ BillToCustomerPicker: () => null }))
vi.mock('./BookingVehiclePicker', () => ({ BookingVehiclePicker: () => null }))

function acceptAs(customerName: string, toggle = false) {
  const onConfirm = vi.fn()
  render(
    <BookingAcceptDialog
      target={{ id: 'req-1', customerName, email: 'office@example.com', plate: 'W 1 AB', phone: null, openOrder: null } as BookingRequestItem}
      label={customerName}
      reschedule={false}
      slot={null}
      onSlot={vi.fn()}
      pending={false}
      ownerConflict={null}
      onUseVehicle={vi.fn()}
      onEdited={vi.fn()}
      onCancel={vi.fn()}
      onConfirm={onConfirm}
    />,
  )
  const checkbox = screen.getByRole('checkbox', { name: deWorkshop.bookingRequests.newCustomerCompany })
  if (toggle) fireEvent.click(checkbox)
  fireEvent.click(screen.getByRole('button', { name: deWorkshop.bookingRequests.acceptConfirm }))
  return { checkbox, payload: onConfirm.mock.calls[0]?.[0] }
}

describe('BookingAcceptDialog company preselection (AUT-3808)', () => {
  it('ticks "company" for a name with a legal form and sends it', () => {
    const { checkbox, payload } = acceptAs('Elektro Huber GmbH')
    expect(checkbox).toBeChecked()
    expect(payload).toEqual({ newCustomerCompany: true })
  })

  it('leaves "company" unticked for a person', () => {
    const { checkbox, payload } = acceptAs('Agnes Kager')
    expect(checkbox).not.toBeChecked()
    expect(payload).toEqual({})
  })

  it('lets staff untick the preselection', () => {
    const { checkbox, payload } = acceptAs('Elektro Huber GmbH', true)
    expect(checkbox).not.toBeChecked()
    expect(payload).toEqual({})
  })
})
