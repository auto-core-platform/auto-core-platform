import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { IntakeLoanerSection } from './IntakeLoanerSection'

const car = (id: string, plate: string | null) => ({
  vehicle: { id, displayName: 'VW Polo', vehicle: plate ? { plate } : undefined },
  available: true,
})

const loaner = {
  allowed: true,
  requested: true,
  periodValid: true,
  vehicleId: null,
  range: { from: '2099-01-02T08:00', to: '2099-01-02T17:00' },
  availability: { data: { data: [car('v1', 'W-ERS1UA'), car('v2', 'W-ERS2UA')] }, isLoading: false, isError: false },
  setRequested: vi.fn(),
  setVehicleId: vi.fn(),
  change: vi.fn(),
  setFromTextInvalid: vi.fn(),
  setToTextInvalid: vi.fn(),
}

describe('IntakeLoanerSection (AUT-4000)', () => {
  it('tells equal cars apart by their plate', () => {
    render(<IntakeLoanerSection loaner={loaner as never} />)

    expect(screen.getByRole('radio', { name: /W-ERS1UA · VW Polo/ })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /W-ERS2UA · VW Polo/ })).toBeInTheDocument()
  })
})
