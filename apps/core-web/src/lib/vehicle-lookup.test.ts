import { describe, expect, it } from 'vitest'
import { applyLookupFields, customerSearchTerm, findVehicleByVin, type LookupFields } from './vehicle-lookup'
import type { Customer } from '@/api/types'
import type { VehicleListApiRow } from '@/api/vehicles'

const fields: LookupFields = {
  vin: 'V1', make: 'VW', model: 'Golf', year: '2018', plate: 'W-1', firstRegistrationDate: '2018-05-04',
}

describe('vehicle lookup helpers', () => {
  it('overwrites everything in all mode and only skips fields the form lacks', () => {
    expect(applyLookupFields({ vin: 'x', make: 'y', model: '', year: '', plate: '' }, fields, 'all')).toEqual({
      vin: 'V1', make: 'VW', model: 'Golf', year: '2018', plate: 'W-1',
    })
  })

  it('keeps typed values in empty mode', () => {
    expect(applyLookupFields({ vin: 'x', make: ' ', model: 'Typed' }, fields, 'empty')).toEqual({
      vin: 'x', make: 'VW', model: 'Typed',
    })
  })

  it('searches private customers by last name and companies by company name', () => {
    expect(customerSearchTerm({ type: 'PRIVATE', first_name: 'Max', last_name: ' Muster ' } as Customer)).toBe('Muster')
    expect(customerSearchTerm({ type: 'COMPANY', company_name: 'ACME' } as Customer)).toBe('ACME')
    expect(customerSearchTerm(null)).toBe('')
  })

  it('finds a VIN ignoring case and spaces', () => {
    const rows = [{ id: 'a', vin: 'WVWZZZ1KZAW123456' }] as VehicleListApiRow[]
    expect(findVehicleByVin(rows, 'wvwzzz1kz aw123456')?.id).toBe('a')
    expect(findVehicleByVin(rows, 'OTHER')).toBeNull()
  })
})
