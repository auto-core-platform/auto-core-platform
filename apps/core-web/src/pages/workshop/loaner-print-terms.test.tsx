import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { LoanerBooking } from '@/api/loaner-vehicles'
import { LoanerPrintTerms } from './loaner-print-sections'

/** The vehicle has since been raised to 99,00: the protocol must not use it. */
const booking = (dailyRateCents: number | null) =>
  ({ dailyRateCents, loanerVehicle: { dailyRateCents: 9900 } }) as unknown as LoanerBooking

describe('LoanerPrintTerms (AUT-3994)', () => {
  it('prints the agreed rate of the booking, not the rate of the vehicle', () => {
    render(<LoanerPrintTerms booking={booking(3900)} />)
    expect(screen.getByTestId('loaner-print-terms')).toHaveTextContent(/39,00/)
    expect(screen.getByTestId('loaner-print-terms')).not.toHaveTextContent(/99,00/)
  })

  it('prints a free loan as free', () => {
    render(<LoanerPrintTerms booking={booking(0)} />)
    expect(screen.getByText('kostenlos')).toBeInTheDocument()
  })

  it('prints a dash without an agreed rate', () => {
    render(<LoanerPrintTerms booking={booking(null)} />)
    expect(screen.getByTestId('loaner-print-terms')).not.toHaveTextContent(/99,00|kostenlos/)
  })
})
