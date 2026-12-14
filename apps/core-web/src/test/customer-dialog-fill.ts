import { fireEvent, screen } from '@testing-library/react'
import { deCustomers } from '@/test/de-customers'

const D = deCustomers.dialog

/** AUT-2479: fills the required customer fields besides the last name (first name and Straße, PLZ, Ort). */
export function fillRequiredCustomerFields(skip: { firstName?: boolean } = {}) {
  if (!skip.firstName) fireEvent.change(screen.getByLabelText(D.firstName), { target: { value: 'Ada' } })
  fireEvent.change(screen.getByLabelText(D.street), { target: { value: 'Hauptstraße 1' } })
  fireEvent.change(screen.getByLabelText(D.zip), { target: { value: '1010' } })
  fireEvent.change(screen.getByLabelText(D.city), { target: { value: 'Wien' } })
}
