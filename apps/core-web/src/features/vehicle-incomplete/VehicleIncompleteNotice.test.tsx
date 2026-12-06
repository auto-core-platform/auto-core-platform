import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { VehicleIncompleteNotice } from './VehicleIncompleteNotice'
import { formatVehicleLabel, isVehicleIncomplete } from './vehicle-incomplete'

describe('vehicle-incomplete', () => {
  it('flags booking-created vehicles with empty make/model and year 0', () => {
    expect(isVehicleIncomplete({ make: '', model: '', year: 0 })).toBe(true)
    expect(isVehicleIncomplete({ make: 'VW', model: '', year: 2018 })).toBe(true)
    expect(isVehicleIncomplete({ make: 'VW', model: 'Golf', year: 2018 })).toBe(false)
  })

  it('formats a label without placeholders', () => {
    expect(formatVehicleLabel({ make: '', model: '', year: 0 })).toBe('')
    expect(formatVehicleLabel({ make: 'VW', model: 'Golf', year: 2018 })).toBe('2018 VW Golf')
  })

  it('shows the notice with a link to complete the vehicle', () => {
    render(
      <MemoryRouter>
        <VehicleIncompleteNotice vehicle={{ id: 'v1', make: '', model: '', year: 0 }} />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('vehicle-incomplete-notice')).toBeInTheDocument()
    expect(screen.getByRole('link')).toHaveAttribute('href', '/vehicles/v1')
  })

  it('renders nothing for a complete vehicle', () => {
    const { container } = render(
      <MemoryRouter>
        <VehicleIncompleteNotice vehicle={{ id: 'v1', make: 'VW', model: 'Golf', year: 2018 }} />
      </MemoryRouter>,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
