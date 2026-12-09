import { describe, expect, it } from 'vitest'
import { applyLookupFields, findVehicleByVin, lookupFieldsFromVehicle, type LookupFields, type LookupVehicle } from './vehicle-lookup'

const fields: LookupFields = {
  vin: 'V1', make: 'VW', model: 'Golf', year: '2018', plate: 'W-1', firstRegistrationDate: '2018-05-04', mileage: '98000', color: 'Schwarz',
}

describe('applyLookupFields', () => {
  it.each([
    {
      name: 'all mode overwrites every field the form has',
      mode: 'all' as const,
      current: { vin: 'x', make: 'y', model: '', year: '', plate: '', mileage: '5', color: 'Rot' },
      expected: { vin: 'V1', make: 'VW', model: 'Golf', year: '2018', plate: 'W-1', mileage: '98000', color: 'Schwarz' },
    },
    {
      name: 'empty mode keeps typed values and fills blanks',
      mode: 'empty' as const,
      current: { vin: 'x', make: ' ', model: 'Typed', mileage: '', color: 'Rot' },
      expected: { vin: 'x', make: 'VW', model: 'Typed', mileage: '98000', color: 'Rot' },
    },
    {
      name: 'fields the form lacks are skipped',
      mode: 'all' as const,
      current: { vin: '' },
      expected: { vin: 'V1' },
    },
  ])('$name', ({ mode, current, expected }) => {
    expect(applyLookupFields(current as Record<string, string>, fields, mode)).toEqual(expected)
  })
})

describe('lookupFieldsFromVehicle', () => {
  it.each([
    {
      name: 'takes every fact incl. mileage and colour',
      vehicle: { id: 'a', vin: 'V1', make: 'VW', model: 'Golf', year: 2018, plate: 'W-1', first_registration_date: '2018-05-04', mileage: 98000, color: 'Schwarz' },
      expected: fields,
    },
    {
      name: 'missing optional facts become empty strings',
      vehicle: { id: 'a', make: 'VW', model: 'Golf', year: 2018, mileage: null, color: null },
      expected: { ...fields, vin: '', plate: '', firstRegistrationDate: '', mileage: '', color: '' },
    },
  ])('$name', ({ vehicle, expected }) => {
    expect(lookupFieldsFromVehicle(vehicle as LookupVehicle)).toEqual(expected)
  })
})

describe('findVehicleByVin', () => {
  it.each([
    ['wvwzzz1kz aw123456', 'a'],
    ['OTHER', undefined],
  ])('finds %s ignoring case and spaces', (typed, id) => {
    const rows = [{ id: 'a', vin: 'WVWZZZ1KZAW123456', make: 'VW', model: 'Golf', year: 2018 }]
    expect(findVehicleByVin(rows, typed)?.id).toBe(id)
  })
})
