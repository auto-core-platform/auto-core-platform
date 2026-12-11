import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LoanerBooking } from '@/api/loaner-vehicles'
import { LoanerOverdueCard } from './LoanerOverdueCard'

vi.mock('@/features/actions/RegistryActionButton', () => ({
  RegistryActionByIdButton: ({ label }: { label: string }) => <button type='button'>{label}</button>,
}))

const booking = {
  id: 'b1',
  customerId: 'c1',
  workshopOrderId: 'o1',
  plannedTo: '2026-12-05T16:00:00.000Z',
  notes: 'Kunde telefonisch nicht erreichbar',
  customer: { id: 'c1', firstName: 'Gerhard', lastName: 'Moser', companyName: null, phone: '+43 664 1234567' },
  loanerVehicle: { id: 'l1', siteId: 's1', displayName: 'Ersatz 1', vehicle: { make: 'VW', model: 'Polo', year: 2020, plate: 'W-ERS1UA', vin: null } },
} as LoanerBooking

function renderCard(rows: LoanerBooking[]) {
  return render(
    <MemoryRouter>
      <LoanerOverdueCard
        data={{ data: rows }}
        buttonProps={() => ({}) as never}
        now={new Date('2026-12-06T18:00:00.000Z')}
      />
    </MemoryRouter>,
  )
}

afterEach(cleanup)

describe('LoanerOverdueCard', () => {
  it('shows plate, customer link, tel link, duration, note and order link', () => {
    renderCard([booking])
    const row = screen.getByTestId('loaner-overdue-row')
    expect(within(row).getByText(/W-ERS1UA · VW Polo/)).toBeTruthy()
    expect(within(row).getByTestId('customer-name-link').getAttribute('href')).toBe('/customers/c1')
    expect(within(row).getByText('+43 664 1234567').getAttribute('href')).toBe('tel:+43 664 1234567')
    expect(within(row).getByText(/überfällig seit 1 Tag/)).toBeTruthy()
    expect(within(row).getByText(/Kunde telefonisch nicht erreichbar/)).toBeTruthy()
    expect(within(row).getByRole('link', { name: /Auftrag/ }).getAttribute('href')).toBe('/workshop/orders/o1')
  })

  it('shows a placeholder instead of a tel link without phone', () => {
    renderCard([{ ...booking, customer: { ...booking.customer!, phone: null } } as LoanerBooking])
    expect(screen.queryByRole('link', { name: /Anrufen/ })).toBeNull()
  })

  it('renders nothing for an empty list', () => {
    const { container } = renderCard([])
    expect(container.textContent).toBe('')
  })
})
