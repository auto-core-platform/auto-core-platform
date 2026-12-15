import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import deVehicles from '../../../../../locales/de/vehicles.json'
import type { Vehicle } from '@/api/types'
import { VehicleDialog } from './VehicleDialog'

describe('VehicleDialog owner on edit (AUT-1755)', () => {
  it('shows the owner read-only as Halter instead of an editable customer search', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <VehicleDialog
            open
            vehicle={{
              id: 'veh-1', make: 'VW', model: 'Golf', year: 2018, vin: 'WVWZZZ1JZXW000001', plate: 'W-1',
              customer: { id: 'c1', type: 'PRIVATE', first_name: 'Andrea', last_name: 'Steiner' },
            } as unknown as Vehicle}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByText(deVehicles.dialog.customer)).toBeInTheDocument()
    expect(screen.getByTestId('vehicle-dialog-customer')).toHaveTextContent('Andrea Steiner')
    expect(screen.queryByText(deVehicles.dialog.customerOptional)).not.toBeInTheDocument()
  })
})
