import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'
import { PlannerSelectedVehicle } from './PlannerSelectedVehicle'

const vehicle = (customer: PlannerSearchVehicle['customer']) =>
  ({ id: 'veh-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-1', customer }) as PlannerSearchVehicle

describe('PlannerSelectedVehicle', () => {
  it('shows plate and owner', () => {
    render(<PlannerSelectedVehicle vehicle={vehicle({ id: 'c1', first_name: 'Max', last_name: 'Mustermann' } as PlannerSearchVehicle['customer'])} />)
    expect(screen.getByTestId('planner-selected-vehicle')).toHaveTextContent('W-1')
    expect(screen.getByTestId('planner-selected-vehicle')).toHaveTextContent('Max Mustermann')
  })

  it('hints when no customer is linked', () => {
    render(<PlannerSelectedVehicle vehicle={vehicle(null)} />)
    expect(screen.getByTestId('planner-selected-vehicle')).toHaveTextContent(/planner\.createSheet\.vehicleNoCustomer|Kein Kunde verknüpft/)
  })
})
