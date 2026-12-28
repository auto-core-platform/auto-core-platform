import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deVehicles from '../../../../../locales/de/vehicles.json'
import { VehicleDialog } from './VehicleDialog'

const create = vi.hoisted(() => vi.fn())

vi.mock('@/api/vehicles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/vehicles')>()),
  useCreateVehicle: () => ({ mutateAsync: create, isPending: false }),
}))

function fill(values: { vin: string; year: string }) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <VehicleDialog open />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
  type(deVehicles.dialog.make, 'Porsche')
  type(deVehicles.dialog.model, '911')
  type(deVehicles.dialog.year, values.year)
  type(deVehicles.dialog.vin, values.vin)
}

const submit = () => fireEvent.click(screen.getByRole('button', { name: deVehicles.dialog.create }))

describe('VehicleDialog short chassis number (AUT-3647)', () => {
  beforeEach(() => {
    create.mockReset().mockResolvedValue({ id: 'veh-1' })
  })

  it('saves 8113456 for build year 1968 and hints to check it', async () => {
    fill({ vin: '8113456', year: '1968' })
    expect(screen.getByTestId('vehicle-dialog-vin-short')).toHaveTextContent(deVehicles.dialog.vinShort)

    submit()

    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ vin: '8113456', year: 1968 })))
  })

  it('refuses 16 characters for build year 2019 and shows no hint', async () => {
    fill({ vin: 'WVWZZZ1KZ8W12345', year: '2019' })

    submit()

    expect(await screen.findByText(deVehicles.dialog.vinLength)).toBeInTheDocument()
    expect(screen.queryByTestId('vehicle-dialog-vin-short')).not.toBeInTheDocument()
    expect(create).not.toHaveBeenCalled()
  })

  it('clears the length error once the build year allows the short number', async () => {
    fill({ vin: '8113456', year: '2019' })
    submit()
    expect(await screen.findByText(deVehicles.dialog.vinLength)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(deVehicles.dialog.year), { target: { value: '1968' } })

    await waitFor(() => expect(screen.queryByText(deVehicles.dialog.vinLength)).not.toBeInTheDocument())
  })
})
