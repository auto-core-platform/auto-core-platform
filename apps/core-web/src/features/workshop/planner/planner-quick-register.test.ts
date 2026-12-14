import { describe, expect, it } from 'vitest'
import {
  quickRegisterReason,
  quickRegisterDuplicateQueries,
  quickRegisterPrefill,
} from './planner-quick-register'

describe('quickRegisterPrefill', () => {
  it('puts a 17-char VIN into the VIN field', () => {
    expect(quickRegisterPrefill('zfa31200000999001').vehicle.vin).toBe('ZFA31200000999001')
  })
  it('puts a term with a digit into the plate field', () => {
    const { vehicle, customer } = quickRegisterPrefill('w-neu2')
    expect(vehicle.plate).toBe('W-NEU2')
    expect(customer.lastName).toBe('')
  })
  it('puts a phone-like term into the phone field', () => {
    const { vehicle, customer } = quickRegisterPrefill('0699 1111111')
    expect(customer.phone).toBe('0699 1111111')
    expect(vehicle.plate).toBe('')
  })
  it('splits a name into first and last name', () => {
    expect(quickRegisterPrefill('Susanne Andere').customer).toMatchObject({ firstName: 'Susanne', lastName: 'Andere' })
    expect(quickRegisterPrefill('Andere').customer).toMatchObject({ firstName: '', lastName: 'Andere' })
  })
})

describe('quickRegisterReason', () => {
  const valid = () => {
    const form = quickRegisterPrefill('W-1')
    form.customer.firstName = 'A'
    form.customer.lastName = 'B'
    form.vehicle.make = 'VW'
    form.vehicle.model = 'Golf'
    form.vehicle.year = '2020'
    form.customer.addressStreet = 'Hauptstraße 1'
    form.customer.addressZip = '1010'
    form.customer.addressCity = 'Wien'
    return form
  }
  it('accepts a complete form', () => expect(quickRegisterReason(valid())).toBeNull())
  it('needs plate or VIN, name and a valid year', () => {
    const noPlate = valid()
    noPlate.vehicle.plate = ''
    expect(quickRegisterReason(noPlate)).toBe('vehicleData')
    const badYear = valid()
    badYear.vehicle.year = '1800'
    expect(quickRegisterReason(badYear)).toBe('vehicleData')
    const noName = valid()
    noName.customer.lastName = ' '
    expect(quickRegisterReason(noName)).toBe('names')
    const noFirst = valid()
    noFirst.customer.firstName = ''
    expect(quickRegisterReason(noFirst)).toBe('names')
    const noAddress = valid()
    noAddress.customer.addressCity = ' '
    expect(quickRegisterReason(noAddress)).toBe('address')
  })
})

describe('quickRegisterDuplicateQueries', () => {
  it('looks up a phone and a plate that was not searched yet', () => {
    const form = quickRegisterPrefill('W-1')
    form.customer.phone = '0699 1111111'
    expect(quickRegisterDuplicateQueries(form, 'W-1')).toEqual(['0699 1111111'])
    form.vehicle.plate = 'W-2'
    expect(quickRegisterDuplicateQueries(form, 'W-1')).toEqual(['0699 1111111', 'W-2'])
  })
  it('skips short phone numbers', () => {
    const form = quickRegisterPrefill('')
    form.customer.phone = '12'
    expect(quickRegisterDuplicateQueries(form, '')).toEqual([])
  })
})
