import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuickRegisterCustomerMatch } from './QuickRegisterCustomerMatch'
import { deWorkshop } from '@/test/de-workshop'

const match = deWorkshop.quickRegister.match
const candidate = { id: 'c-max', name: 'Max Mustermann', phone: '+43 664 1234567', emailMatch: true }

afterEach(cleanup)

function renderMatch(entered: { email?: string; phone?: string }, onChoose = vi.fn(), match = candidate) {
  render(<QuickRegisterCustomerMatch candidate={match} disabled={false} entered={entered} onChoose={onChoose} />)
  return onChoose
}

describe('QuickRegisterCustomerMatch', () => {
  it('uses the customer right away when the typed phone is the same', () => {
    const onChoose = renderMatch({ email: 'max@example.at', phone: '+43 664 123 4567' })
    fireEvent.click(screen.getByRole('button', { name: match.useExisting }))
    expect(onChoose).toHaveBeenCalledWith({ customerId: 'c-max' })
  })

  it('asks before saving a different phone and offers keeping the old one', () => {
    const onChoose = renderMatch({ phone: '0699 1111111' })
    fireEvent.click(screen.getByRole('button', { name: match.useExisting }))
    expect(onChoose).not.toHaveBeenCalled()
    expect(screen.getByTestId('customer-match-phone')).toHaveTextContent('Max Mustermann hat +43 664 1234567. 0699 1111111 als Telefon speichern?')
    fireEvent.click(screen.getByRole('button', { name: match.phoneKeep }))
    expect(onChoose).toHaveBeenCalledWith({ customerId: 'c-max' })
  })

  it('saves the different phone only after confirmation', () => {
    const onChoose = renderMatch({ phone: '0699 1111111' })
    fireEvent.click(screen.getByRole('button', { name: match.useExisting }))
    fireEvent.click(screen.getByRole('button', { name: match.phoneSave }))
    expect(onChoose).toHaveBeenCalledWith({ customerId: 'c-max', updatePhone: '0699 1111111' })
  })

  it('names the holder of a shared address and keeps the typed email for the new customer', () => {
    const onChoose = renderMatch({ email: 'max@example.at' })
    expect(screen.getByTestId('customer-match-shared-email')).toHaveTextContent('Adresse schon bei Max Mustermann')
    fireEvent.click(screen.getByRole('button', { name: match.createNew }))
    expect(onChoose).toHaveBeenCalledWith({ createNewCustomer: true })
  })

  it('does not claim the address is used when the match came from phone or name', () => {
    renderMatch({ email: 'susanne@example.at' }, vi.fn(), { ...candidate, emailMatch: false })
    expect(screen.queryByTestId('customer-match-shared-email')).toBeNull()
  })

  it('goes back to the choice from the phone step', () => {
    renderMatch({ phone: '0699 1111111' })
    fireEvent.click(screen.getByRole('button', { name: match.useExisting }))
    fireEvent.click(screen.getByRole('button', { name: match.back }))
    expect(screen.getByRole('button', { name: match.useExisting })).toBeInTheDocument()
  })

  it('keeps the planner flow: no typed email or phone chooses immediately', () => {
    const onChoose = renderMatch({})
    fireEvent.click(screen.getByRole('button', { name: match.createNew }))
    expect(onChoose).toHaveBeenCalledWith({ createNewCustomer: true })
  })
})
