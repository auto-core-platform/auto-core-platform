import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import type { Vehicle } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import deCommon from '../../../../../locales/de/common.json'
import deVehicles from '../../../../../locales/de/vehicles.json'
import { EMPTY_REGULATORY, DEFAULT_VEHICLE } from './vehicle-dialog-values'
import { buildVehicleEdit, buildVehiclePayload } from './vehicle-edit-payload'
import { powertrainOf } from './vehicle-technical'
import { VehicleDialog } from './VehicleDialog'
import { VehicleKindBadges } from './VehicleKindBadges'

vi.mock('@/api/client', () => ({
  API_BASE_URL: 'http://127.0.0.1:3000',
  fetchWithAuth: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) })),
}))

registerGermanUiForTests()
afterEach(cleanup)

const stored = {
  id: 'veh-1', make: 'VW', model: 'ID.3', year: 2022, vin: '', plate: 'W-1', customer: null,
  vehicle_type: 'CAR', fuel_type: 'ELECTRIC', power_kw: 150, color: 'Weiß', national_code: '123456',
} as unknown as Vehicle

function renderDialog(vehicle?: Vehicle) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <VehicleDialog open vehicle={vehicle} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('VehicleKindBadges (AUT-3639)', () => {
  it.each([
    [{ fuel_type: 'ELECTRIC' }, [deCommon.powertrain.electric]],
    [{ fuel_type: 'PHEV' }, [deCommon.powertrain.hybrid]],
    [{ fuel_type: 'HYBRID', vehicle_type: 'LIGHT_TRUCK' }, [deCommon.vehicleType.LIGHT_TRUCK, deCommon.powertrain.hybrid]],
    [{ vehicle_type: 'MOTORCYCLE', fuel_type: 'PETROL' }, [deCommon.vehicleType.MOTORCYCLE]],
    [{ vehicle_type: 'TRAILER', fuel_type: 'ELECTRIC' }, [deCommon.vehicleType.TRAILER]],
  ])('marks %o with %o', (vehicle, labels) => {
    render(<VehicleKindBadges vehicle={vehicle} />)
    expect(screen.getByTestId('vehicle-kind-badges')).toHaveTextContent(labels.join(''))
  })

  it('shows nothing for a petrol car or a vehicle without the data', () => {
    render(<><VehicleKindBadges vehicle={{ vehicle_type: 'CAR', fuel_type: 'PETROL' }} /><VehicleKindBadges vehicle={{}} /></>)
    expect(screen.queryByTestId('vehicle-kind-badges')).not.toBeInTheDocument()
  })

  it.each([['Elektro', 'electric'], [' bev ', 'electric'], ['Mild-Hybrid', 'hybrid'], ['Diesel', null], [null, null]])(
    'reads the stored fuel type %s as %s',
    (fuel, expected) => expect(powertrainOf(fuel)).toBe(expected),
  )
})

describe('VehicleDialog technical fields (AUT-3639)', () => {
  it('opens a stored vehicle with its technical values readable under "Weitere Angaben"', () => {
    renderDialog(stored)
    expect(screen.getByLabelText(deVehicles.technical.vehicleType)).toHaveValue('CAR')
    expect(screen.getByLabelText(deVehicles.technical.fuelType)).toHaveValue('ELECTRIC')
    expect(screen.getByLabelText(deVehicles.technical.powerKw)).toHaveValue('150')
    expect(screen.getByLabelText(deVehicles.technical.color)).toHaveValue('Weiß')
    expect(screen.getByLabelText(deVehicles.technical.nationalCode)).toHaveValue('123456')
  })

  it('hides every motor field for a trailer', () => {
    renderDialog(stored)
    fireEvent.change(screen.getByLabelText(deVehicles.technical.vehicleType), { target: { value: 'TRAILER' } })
    expect(screen.queryByLabelText(deVehicles.technical.fuelType)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(deVehicles.technical.powerKw)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(deVehicles.dialog.engineCode)).not.toBeInTheDocument()
  })

  it('shows the range message for an invalid power value', async () => {
    renderDialog(stored)
    fireEvent.change(screen.getByLabelText(deVehicles.technical.powerKw), { target: { value: '12,5' } })
    fireEvent.click(screen.getByRole('button', { name: deVehicles.dialog.saveChanges }))
    await waitFor(() => expect(screen.getByText(deVehicles.technical.powerRange)).toBeInTheDocument())
  })
})

describe('VehicleDialog invalid power with "Weitere Angaben" closed (AUT-3639)', () => {
  it.each(['12,5', '110 PS'])('sends nothing for %s, opens the section and shows the range message', async (typed) => {
    renderDialog(stored)
    fireEvent.change(screen.getByLabelText(deVehicles.technical.powerKw), { target: { value: typed } })
    fireEvent.click(screen.getByTestId('vehicle-dialog-more-details'))
    expect(screen.queryByLabelText(deVehicles.technical.powerKw)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deVehicles.dialog.saveChanges }))

    await waitFor(() => expect(screen.getByText(deVehicles.technical.powerRange)).toBeInTheDocument())
    expect(screen.getByLabelText(deVehicles.technical.powerKw)).toHaveValue(typed)
    expect(fetchWithAuth).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ method: 'PATCH' }))
  })
})

describe('vehicle payload with technical fields (AUT-3639)', () => {
  const trailer = { ...DEFAULT_VEHICLE, make: 'Humbaur', model: 'HA 132513', vehicle_type: 'TRAILER', fuel_type: 'DIESEL', power_kw: '9' }

  it('creates a trailer without any motor data', () => {
    const body = JSON.parse(JSON.stringify(buildVehiclePayload(trailer, EMPTY_REGULATORY, null)))
    expect(body).toMatchObject({ vehicle_type: 'TRAILER' })
    expect(body).not.toHaveProperty('fuel_type')
    expect(body).not.toHaveProperty('power_kw')
    expect(body).not.toHaveProperty('engine_code')
  })

  it('sends only the changed technical fields with the values seen before', () => {
    const payload = buildVehiclePayload(
      { ...DEFAULT_VEHICLE, make: 'VW', model: 'ID.3', year: '2022', plate: 'W-1', vehicle_type: 'CAR', fuel_type: 'ELECTRIC', power_kw: '170', color: '', national_code: '123456' },
      { ...EMPTY_REGULATORY },
      null,
    )
    expect(buildVehicleEdit(payload, stored)).toEqual({
      power_kw: 170,
      color: null,
      expected_values: { power_kw: 150, color: 'Weiß' },
    })
  })
})
