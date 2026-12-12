import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import deVehicles from '../../../../../locales/de/vehicles.json'
import type { Vehicle } from '@/api/types'
import { VehicleDialog } from './VehicleDialog'

function renderDraft(year: number, firstRegistration: string | null) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <VehicleDialog
          open
          draft={{
            payload: { make: 'VW', model: 'Golf', year, first_registration_date: firstRegistration },
            customer: null,
            error: new Error('refused'),
          }}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('VehicleDialog build year on a reopened refused create (AUT-1750)', () => {
  it('keeps the typed year although the restored first registration is later', async () => {
    renderDraft(2018, '2020-03-01')
    expect(await screen.findByLabelText(deVehicles.dialog.year)).toHaveValue(2018)
  })

  it('keeps the typed year without a first registration', async () => {
    renderDraft(2018, null)
    expect(await screen.findByLabelText(deVehicles.dialog.year)).toHaveValue(2018)
  })
})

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
