// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  buildRegisterPayload,
  buildIntakeValuesPayload,
  canSubmitOrder,
  missingNewCustomerFields,
  conflictFromError,
  emptyCustomerForm,
  emptyVehicleForm,
  intakeSubmitReason,
  visibleConflict,
} from './intake-form'
import type { ExistingOrderConflict } from './intake-form'

const liveOrderError = {
  status: 409,
  data: {
    message: 'Vehicle already has active order WO-2026-0007',
    code: 'VEHICLE_HAS_ACTIVE_ORDER',
    orderId: 'wo-live',
    orderNumber: 'WO-2026-0007',
  },
}

describe('intake form helpers', () => {
  it('reads a live-order conflict only when the attempt has a vehicle', () => {
    expect(
      conflictFromError(liveOrderError, { vehicleId: 'v-1', tab: 'existing', formSignature: 'f' }),
    ).toMatchObject({ orderId: 'wo-live', orderNumber: 'WO-2026-0007', vehicleId: 'v-1', tab: 'existing' })
    expect(conflictFromError(liveOrderError, { tab: 'existing', formSignature: 'f' })).toBeNull()
    expect(
      conflictFromError({ status: 500 }, { vehicleId: 'v-1', tab: 'existing', formSignature: 'f' }),
    ).toBeNull()
  })

  it('keeps the form signature only for new-vehicle conflicts', () => {
    expect(
      conflictFromError(liveOrderError, { vehicleId: 'v-1', tab: 'new-vehicle', formSignature: 'form-a' })?.formSignature,
    ).toBe('form-a')
    expect(
      conflictFromError(liveOrderError, { vehicleId: 'v-1', tab: 'existing', formSignature: 'form-a' })?.formSignature,
    ).toBeUndefined()
  })

  it('shows a conflict only on its own tab, for its vehicle or its form', () => {
    const existing: ExistingOrderConflict = { message: 'm', orderId: 'o', confirmIds: ['o'], vehicleId: 'v-1', tab: 'existing' }
    expect(visibleConflict(existing, { tab: 'existing', selectedVehicleId: 'v-1', formSignature: 'x' })).toBe(existing)
    expect(visibleConflict(existing, { tab: 'existing', selectedVehicleId: 'v-2', formSignature: 'x' })).toBeNull()
    expect(visibleConflict(existing, { tab: 'new-vehicle', selectedVehicleId: 'v-1', formSignature: 'x' })).toBeNull()

    const registered: ExistingOrderConflict = {
      message: 'm',
      orderId: 'o',
      confirmIds: ['o'],
      vehicleId: 'v-9',
      tab: 'new-vehicle',
      formSignature: 'form-a',
    }
    expect(visibleConflict(registered, { tab: 'new-vehicle', formSignature: 'form-a' })).toBe(registered)
    expect(visibleConflict(registered, { tab: 'new-vehicle', formSignature: 'form-b' })).toBeNull()
  })

  it('names the first thing still missing, in the order the user fixes it', () => {
    const base = {
      tab: 'new-vehicle' as const,
      newVehicle: { ...emptyVehicleForm(), vin: 'VIN', plate: 'P', make: 'VW', model: 'Golf', year: '2018' },
      newCustomer: emptyCustomerForm(),
      customerMode: 'new' as const,
      odometer: '',
      fuelLevel: '',
    }
    expect(intakeSubmitReason({ ...base, tab: 'registration-document' })).toBe('registration')
    expect(intakeSubmitReason({ ...base, newVehicle: emptyVehicleForm() })).toBe('vehicleData')
    expect(intakeSubmitReason(base)).toBe('names')
    const onlyFirst = { ...base, newCustomer: { ...emptyCustomerForm(), firstName: 'Pilot' } }
    expect(intakeSubmitReason(onlyFirst)).toBe('names')
    const nameOnly = { ...base, newCustomer: { ...emptyCustomerForm(), firstName: 'Pilot', lastName: 'Customer' } }
    expect(intakeSubmitReason(nameOnly)).toBe('address')
    const named = { ...nameOnly, newCustomer: { ...nameOnly.newCustomer, addressStreet: 'Hauptstraße 1', addressZip: '1010', addressCity: 'Wien' } }
    expect(intakeSubmitReason(named)).toBe('odometer')
    expect(intakeSubmitReason({ ...named, odometer: '12000' })).toBe('fuel')
    expect(intakeSubmitReason({ ...named, odometer: '12000', fuelLevel: '50' })).toBeNull()
    expect(intakeSubmitReason({ ...named, pickerlMode: true })).toBeNull()
    expect(intakeSubmitReason({ ...base, customerMode: 'existing' })).toBe('customer')
    expect(intakeSubmitReason({ ...base, tab: 'existing' })).toBe('vehicle')
    // A picked vehicle without a customer is a different fix than "pick a vehicle": the customer is missing.
    expect(intakeSubmitReason({ ...base, tab: 'existing', selectedVehicleId: 'veh-1' })).toBe('noCustomer')
    expect(intakeSubmitReason({ ...base, tab: 'existing', selectedVehicleId: 'veh-1', selectedVehicleCustomerId: 'c-1', odometer: '1', fuelLevel: '50' })).toBeNull()
  })

  it('leaves km and fuel open for a planned order, but still refuses wrong ones (AUT-2836)', () => {
    const base = {
      tab: 'existing' as const,
      selectedVehicleId: 'veh-1',
      selectedVehicleCustomerId: 'c-1',
      newVehicle: emptyVehicleForm(),
      newCustomer: emptyCustomerForm(),
      customerMode: 'new' as const,
      odometer: '',
      fuelLevel: '',
      planned: true,
    }
    expect(intakeSubmitReason(base)).toBeNull()
    expect(intakeSubmitReason({ ...base, odometer: '-1' })).toBe('odometerInvalid')
    expect(intakeSubmitReason({ ...base, fuelLevel: '150' })).toBe('fuelRange')
    expect(intakeSubmitReason({ ...base, planned: false })).toBe('odometer')
  })

  it('needs a customer and a valid vehicle before a new-vehicle order can be submitted', () => {
    const base = {
      tab: 'new-vehicle' as const,
      newVehicle: { ...emptyVehicleForm(), vin: 'VIN', plate: 'P', make: 'VW', model: 'Golf', year: '2018' },
      newCustomer: emptyCustomerForm(),
      customerMode: 'existing' as const,
      odometer: '12000',
      fuelLevel: '50',
    }
    expect(canSubmitOrder({ ...base, selectedCustomerId: 'c-1' })).toBe(true)
    expect(canSubmitOrder({ ...base, odometer: '', selectedCustomerId: 'c-1' })).toBe(false)
    expect(canSubmitOrder({ ...base, fuelLevel: '', selectedCustomerId: 'c-1' })).toBe(false)
    expect(canSubmitOrder(base)).toBe(false)
    expect(
      canSubmitOrder({ ...base, newVehicle: { ...base.newVehicle, year: '1800' }, selectedCustomerId: 'c-1' }),
    ).toBe(false)
    // AUT-2836: the year may stay empty, and is then left out of the registration instead of being invented.
    expect(canSubmitOrder({ ...base, newVehicle: { ...base.newVehicle, year: '' }, selectedCustomerId: 'c-1' })).toBe(true)
    expect(buildRegisterPayload({ ...base.newVehicle, year: '' }, base.newCustomer, 'existing', 'c-1')).not.toHaveProperty('year')
    expect(canSubmitOrder({ ...base, newVehicle: { ...base.newVehicle, year: '2099' }, selectedCustomerId: 'c-1' })).toBe(false)
  })

  it.each([
    ['street', { addressStreet: '' }, ['addressStreet']],
    ['zip', { addressZip: ' ' }, ['addressZip']],
    ['city', { addressCity: '' }, ['addressCity']],
    ['first name', { firstName: '' }, ['firstName']],
    ['last name', { lastName: '' }, ['lastName']],
  ])('blocks a new quick-intake customer without %s (AUT-2479)', (_label, blank, missing) => {
    const complete = { ...emptyCustomerForm(), firstName: 'Max', lastName: 'M', addressStreet: 'Hauptstraße 1', addressZip: '1010', addressCity: 'Wien' }
    const base = {
      tab: 'new-vehicle' as const,
      newVehicle: { ...emptyVehicleForm(), plate: 'W-1', make: 'VW', model: 'Golf', year: '2018' },
      customerMode: 'new' as const,
      odometer: '12000',
      fuelLevel: '50',
    }
    expect(canSubmitOrder({ ...base, newCustomer: complete })).toBe(true)
    expect(canSubmitOrder({ ...base, newCustomer: { ...complete, ...blank } })).toBe(false)
    expect(missingNewCustomerFields({ ...complete, ...blank })).toEqual(missing)
  })

  it('blocks an existing customer that still lacks names or address until it is completed (AUT-2479)', () => {
    const base = {
      tab: 'existing' as const,
      newVehicle: emptyVehicleForm(),
      newCustomer: emptyCustomerForm(),
      customerMode: 'existing' as const,
      odometer: '12000',
      fuelLevel: '50',
      selectedVehicleId: 'veh-1',
      selectedVehicleCustomerId: 'c-1',
    }
    expect(canSubmitOrder({ ...base, customerIncomplete: true })).toBe(false)
    expect(canSubmitOrder({ ...base, customerIncomplete: false })).toBe(true)
  })

  it('builds the registration payload from the form', () => {
    const payload = buildRegisterPayload(
      { vin: ' VIN ', plate: ' P ', make: 'VW', model: 'Golf', year: '2019' },
      { ...emptyCustomerForm(), firstName: 'Max', lastName: 'M', email: ' ', phone: '', addressStreet: ' Hauptstraße 1 ', addressZip: '1010', addressCity: 'Wien' },
      'new',
    )
    expect(payload).toMatchObject({
      vin: 'VIN',
      plate: 'P',
      year: 2019,
      firstName: 'Max',
      lastName: 'M',
      addressStreet: 'Hauptstraße 1',
      addressZip: '1010',
      addressCity: 'Wien',
    })
    expect(payload.email).toBeUndefined()
    expect(payload.phone).toBeUndefined()
  })

  it('sends a company with its name and only the filled optional fields (AUT-3925)', () => {
    const company = { ...emptyCustomerForm(), type: 'COMPANY' as const, companyName: ' Muster GmbH ', lastName: ' Leitner ' }
    expect(missingNewCustomerFields(company)).toEqual(['addressStreet', 'addressZip', 'addressCity'])
    expect(missingNewCustomerFields({ ...company, companyName: ' ' })).toContain('companyName')
    const payload = buildRegisterPayload(emptyVehicleForm(), company, 'new')
    expect(payload).toMatchObject({ customerType: 'COMPANY', companyName: 'Muster GmbH', lastName: 'Leitner' })
    expect(payload).not.toHaveProperty('firstName')
    expect(payload).not.toHaveProperty('vatId')
  })

  it('accepts plate or VIN alone and leaves the blank one out of the payload (AUT-1948)', () => {
    const base = {
      tab: 'new-vehicle' as const,
      newVehicle: { ...emptyVehicleForm(), plate: 'W-1', make: 'VW', model: 'Golf', year: '2018' },
      newCustomer: emptyCustomerForm(),
      customerMode: 'existing' as const,
      odometer: '12000',
      fuelLevel: '50',
      selectedCustomerId: 'c-1',
    }
    expect(canSubmitOrder(base)).toBe(true)
    expect(canSubmitOrder({ ...base, newVehicle: { ...base.newVehicle, plate: '', vin: 'VIN' } })).toBe(true)
    expect(canSubmitOrder({ ...base, newVehicle: { ...base.newVehicle, plate: ' ' } })).toBe(false)
    const payload = buildRegisterPayload({ ...base.newVehicle, vin: ' ' }, emptyCustomerForm(), 'existing', 'c-1')
    expect(payload).not.toHaveProperty('vin')
    expect(payload.plate).toBe('W-1')
  })

  it('sends no km or fuel for a §57a create and never turns an empty field into 0', () => {
    expect(buildIntakeValuesPayload('', '', true)).toEqual({})
    expect(buildIntakeValuesPayload('55000', '75', true)).toEqual({})
    expect(buildIntakeValuesPayload('', '', false)).toEqual({})
    expect(buildIntakeValuesPayload('55000', '75', false)).toEqual({ odometer: 55000, fuelLevel: 75 })
    expect(buildIntakeValuesPayload('55000', '999', false)).toEqual({ odometer: 55000 })
    expect(buildIntakeValuesPayload('55000', '50.5', false)).toEqual({ odometer: 55000 })
  })

  it('lets a §57a create submit without km and fuel', () => {
    const input = {
      tab: 'existing' as const,
      selectedVehicleId: 'veh-1',
      selectedVehicleCustomerId: 'c-1',
      newVehicle: emptyVehicleForm(),
      newCustomer: emptyCustomerForm(),
      customerMode: 'existing' as const,
      odometer: '',
      fuelLevel: '',
    }
    expect(canSubmitOrder(input)).toBe(false)
    expect(canSubmitOrder({ ...input, pickerlMode: true })).toBe(true)
  })
  it('AUT-3912: "nicht ablesbar" sends the flag instead of a number and needs none', () => {
    const unreadable = { odometer: true, fuel: true }
    expect(buildIntakeValuesPayload('', '', false, unreadable)).toEqual({ odometerUnreadable: true, fuelLevelUnreadable: true })
    const input = {
      tab: 'existing' as const,
      selectedVehicleId: 'veh-1',
      selectedVehicleCustomerId: 'c-1',
      newVehicle: emptyVehicleForm(),
      newCustomer: emptyCustomerForm(),
      customerMode: 'existing' as const,
      odometer: '',
      fuelLevel: '',
    }
    expect(intakeSubmitReason({ ...input, unreadable })).toBeNull()
    expect(intakeSubmitReason({ ...input, unreadable: { odometer: true } })).toBe('fuel')
  })

})
