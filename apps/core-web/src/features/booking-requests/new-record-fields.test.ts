import { describe, expect, it } from 'vitest'

import { customerIssue, newRecordPayload, requestedValues, vehicleIssue } from './new-record-fields'

const requested = requestedValues({ customerName: ' Maria Anna  Huber ', phone: null, email: ' M@Example.AT ', plate: 'w  123 ab' })
const all = { customer: true, company: false, vehicle: true }

describe('values of a new customer and vehicle (AUT-3807)', () => {
  it('prefills what the server stores: name split, lower-case email, canonical plate', () => {
    expect(requested).toEqual({
      firstName: 'Maria Anna',
      lastName: 'Huber',
      companyName: 'Maria Anna  Huber',
      phone: '',
      email: 'm@example.at',
      plate: 'W 123 AB',
    })
  })

  it('sends only changed values of the records that are created', () => {
    expect(newRecordPayload(requested, {}, all)).toEqual({})
    expect(newRecordPayload(requested, { lastName: 'Huber', phone: '' }, all)).toEqual({})
    const edits = { lastName: ' Huber-Berger ', companyName: 'Berger GmbH', plate: 'G 1 XY' }
    expect(newRecordPayload(requested, edits, all)).toEqual({ newCustomer: { lastName: 'Huber-Berger' }, newVehicle: { plate: 'G 1 XY' } })
    expect(newRecordPayload(requested, edits, { customer: true, company: true, vehicle: false })).toEqual({
      newCustomer: { companyName: 'Berger GmbH' },
    })
    expect(newRecordPayload(requested, edits, { customer: false, company: false, vehicle: false })).toEqual({})
  })

  it('names the first invalid value', () => {
    const issue = (edits: Parameters<typeof customerIssue>[1], company = false) =>
      customerIssue({ ...requested, ...edits }, edits, company)
    expect(issue({})).toBeNull()
    expect(issue({ firstName: ' ', lastName: '' })).toBe('nameMissing')
    expect(issue({ lastName: '' })).toBeNull()
    expect(issue({ companyName: '' }, true)).toBe('companyMissing')
    expect(issue({ email: 'huber@' })).toBe('emailInvalid')
    expect(issue({ email: '' })).toBeNull()
    expect(issue({ phone: '12ab' })).toBe('phoneInvalid')
    expect(issue({ phone: '0664 1234567' })).toBeNull()
    expect(vehicleIssue({ plate: ' - ' })).toBe('plateInvalid')
    expect(vehicleIssue({ plate: 'W1' })).toBeNull()
    expect(vehicleIssue({})).toBeNull()
  })
})
