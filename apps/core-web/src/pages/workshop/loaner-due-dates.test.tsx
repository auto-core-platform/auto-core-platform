import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { IntakeLoanerSection } from '@/components/workshop/IntakeLoanerSection'
import { insuranceState, loanPickerlWarning, pickerlState } from './loaner-due-dates'
import { LoanerPickerlNotice } from './LoanerPickerlNotice'

// Fixed days compared only with each other, never with the current date.
const pickerl = { dueMonth: '2024-01', latestValidUntil: '2024-05-31' }

describe('loaner due dates (AUT-3997)', () => {
  it('grades the sticker on a day', () => {
    expect(pickerlState(pickerl, '2023-12-31')).toBeNull()
    expect(pickerlState(pickerl, '2024-01-31')).toBe('due')
    expect(pickerlState(pickerl, '2024-02-01')).toBe('expired')
    expect(pickerlState(pickerl, '2024-05-31')).toBe('expired')
    expect(pickerlState(pickerl, '2024-06-01')).toBe('blocked')
    expect(pickerlState(null, '2024-06-01')).toBeNull()
  })

  it('reminds of the insurance 30 days ahead', () => {
    expect(insuranceState('2024-03-31', '2024-02-29')).toBeNull()
    expect(insuranceState('2024-03-31', '2024-03-01')).toBe('soon')
    expect(insuranceState('2024-03-31', '2024-03-31')).toBe('soon')
    expect(insuranceState('2024-03-31', '2024-04-01')).toBe('expired')
  })

  it('warns when the sticker expires during the loan', () => {
    expect(loanPickerlWarning(pickerl, '2024-01-10T08:00', '2024-01-12T08:00')).toBeNull()
    expect(loanPickerlWarning(pickerl, '2024-01-30T08:00', '2024-02-02T08:00')).toEqual({ expiredAtStart: false, handOver: null })
    expect(loanPickerlWarning(pickerl, '2024-05-30T08:00', '2024-06-02T08:00')).toEqual({ expiredAtStart: true, handOver: 'ends' })
  })

  it('WHEN the loan starts after the tolerance period THEN the booking says the hand-over is blocked', () => {
    render(<LoanerPickerlNotice pickerl={pickerl} from='2024-07-01T08:00' to='2024-07-02T08:00' />)
    expect(screen.getByRole('status')).toHaveTextContent('Pickerl abgelaufen 01/2024 · Übergabe gesperrt')
  })

  it('WHEN the chosen intake loaner has an expired Pickerl THEN the intake warns', () => {
    const loaner = {
      allowed: true,
      requested: true,
      periodValid: false,
      vehicleId: 'v1',
      range: { from: '2024-03-01T08:00', to: '2024-03-02T08:00' },
      setRequested: () => {},
      change: () => {},
      setFromTextInvalid: () => {},
      setToTextInvalid: () => {},
      availability: { data: { data: [{ vehicle: { id: 'v1', pickerl }, available: true }] } },
    }
    render(<IntakeLoanerSection loaner={loaner as never} />)
    expect(screen.getByTestId('loaner-pickerl-notice')).toHaveTextContent('Pickerl abgelaufen 01/2024')
  })
})
