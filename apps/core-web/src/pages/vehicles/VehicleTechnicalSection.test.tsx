import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import deVehicles from '../../../../../locales/de/vehicles.json'
import enVehicles from '../../../../../locales/en/vehicles.json'
import type { VehicleDetailResponse } from './vehicle-detail-model'
import { VehicleTechnicalSection } from './VehicleTechnicalSection'

registerGermanUiForTests()
afterEach(cleanup)

const vehicle = (over: Partial<VehicleDetailResponse> = {}) =>
  ({ id: 'v1', vehicle_type: 'CAR', fuel_type: 'ELECTRIC', power_kw: 150, color: 'Weiß', national_code: null, ...over }) as VehicleDetailResponse

describe('VehicleTechnicalSection (AUT-3639)', () => {
  it('shows the stored technical data', () => {
    render(<VehicleTechnicalSection vehicle={vehicle()} onSave={vi.fn()} />)
    expect(screen.getByLabelText(deVehicles.technical.vehicleType)).toHaveValue('CAR')
    expect(screen.getByLabelText(deVehicles.technical.fuelType)).toHaveValue('ELECTRIC')
    expect(screen.getByText('150')).toBeInTheDocument()
    expect(screen.getByText('Weiß')).toBeInTheDocument()
    expect(enVehicles.technical.fuelType).toBe('Fuel')
  })

  it('saves a chosen vehicle type and clears the fuel type with the empty option', () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<VehicleTechnicalSection vehicle={vehicle()} onSave={onSave} />)
    fireEvent.change(screen.getByLabelText(deVehicles.technical.vehicleType), { target: { value: 'MOTORCYCLE' } })
    fireEvent.change(screen.getByLabelText(deVehicles.technical.fuelType), { target: { value: '' } })
    expect(onSave.mock.calls).toEqual([[{ vehicle_type: 'MOTORCYCLE' }], [{ fuel_type: null }]])
  })

  it('saves a typed power value as a number', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<VehicleTechnicalSection vehicle={vehicle()} onSave={onSave} />)
    fireEvent.click(screen.getByText('150'))
    const input = screen.getByDisplayValue('150')
    fireEvent.change(input, { target: { value: '170' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ power_kw: 170 }))
  })

  it('keeps a stored free-text fuel type and hides motor data of a trailer', () => {
    const { rerender } = render(<VehicleTechnicalSection vehicle={vehicle({ fuel_type: 'Erdgas' })} onSave={vi.fn()} />)
    expect(screen.getByLabelText(deVehicles.technical.fuelType)).toHaveValue('Erdgas')
    rerender(<VehicleTechnicalSection vehicle={vehicle({ vehicle_type: 'TRAILER' })} onSave={vi.fn()} />)
    expect(screen.queryByLabelText(deVehicles.technical.fuelType)).not.toBeInTheDocument()
    expect(screen.queryByText(deVehicles.technical.powerKw)).not.toBeInTheDocument()
  })
})
