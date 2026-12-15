import { describe, expect, it } from 'vitest'
import type { VehicleSale } from '@/api/vehicle-stock'
import { vehicleFromSale } from './sale-vehicle'

const sale = {
  id: 's1',
  cost_basis_preview: '10000.00',
  vehicle: { id: 'v1', year: 2019, make: 'Skoda', model: 'Octavia', vin: 'VIN1', first_registration_date: '2019-05-01' },
} as unknown as VehicleSale

describe('vehicleFromSale', () => {
  it('shapes the sale vehicle like the stock detail', () => {
    expect(vehicleFromSale(sale)).toMatchObject({ id: 'v1', year: 2019, make: 'Skoda', model: 'Octavia', cost_basis: '10000.00' })
  })

  it('is undefined while the sale or its vehicle is missing', () => {
    expect(vehicleFromSale(undefined)).toBeUndefined()
    expect(vehicleFromSale({ id: 's1' } as unknown as VehicleSale)).toBeUndefined()
  })
})
