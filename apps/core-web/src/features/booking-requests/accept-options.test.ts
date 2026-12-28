import { describe, expect, it } from 'vitest'

import type { BookingRequestMatch } from '@/api/online-booking'
import { customerOptions, NEW_KEY, selectedKey, vehicleOptions } from './accept-options'

const copy = { blocked: 'Gesperrt', ownerOther: 'Anderer Halter', createNew: 'Neu anlegen', nameDiffers: 'Name weicht ab: Petra Sorglos', holder: (plate: string, owner: string) => `Halter von ${plate}: ${owner}` }
const susiRequest = { customerName: 'Susi Sorglos', email: 's@x.at' }
const susi = { id: 'c-2', firstName: 'Susi', lastName: 'Sorglos', companyName: null, email: 's@x.at', phone: null, blockLevel: 'ALL' }
const base: BookingRequestMatch = {
  customerStatus: 'CANDIDATES',
  customer: null,
  candidates: [susi],
  vehicleStatus: 'OTHER_OWNER',
  vehicle: { id: 'v-1', plate: 'W 1 AB', label: 'VW Golf', customerId: 'c-9', ownerName: null },
}

describe('accept options (AUT-1881)', () => {
  it('lists candidates with links, flags blocked ones and always offers an explicit new customer', () => {
    const options = customerOptions(base, { customer: null, vehicle: null }, copy, susiRequest)
    expect(options.map((o) => o.key)).toEqual(['c-2', NEW_KEY])
    expect(options[0]).toMatchObject({ note: 'Gesperrt', href: '/customers/c-2' })
  })

  it.each([
    ['the same name', 'Susi Sorglos', 'Gesperrt'],
    ['the name the other way round', 'sorglos  SUSI', 'Gesperrt'],
    ['another name', 'Petra Sorglos', 'Gesperrt · Name weicht ab: Petra Sorglos'],
  ])('AUT-3779: offers a new customer next to an e-mail match with %s', (_case, customerName, note) => {
    const matched: BookingRequestMatch = { ...base, customerStatus: 'MATCHED', customer: susi, candidates: [] }
    const options = customerOptions(matched, { customer: null, vehicle: null }, copy, { customerName, email: 'S@x.at' })
    expect(options.map((o) => o.key)).toEqual(['c-2', NEW_KEY])
    expect(options[0].note).toBe(note)
  })

  it('AUT-3779: names no difference for a candidate with another e-mail', () => {
    const options = customerOptions(base, { customer: null, vehicle: null }, copy, { customerName: 'Petra Sorglos', email: 'p@x.at' })
    expect(options[0].note).toBe('Gesperrt')
  })

  it('adds a searched customer once and keeps it selectable', () => {
    const options = customerOptions(
      base,
      { customer: { kind: 'existing', id: 'c-7', name: 'Max Mustermann' }, vehicle: null },
      copy,
      susiRequest,
    )
    expect(options.map((o) => o.key)).toEqual(['c-2', 'c-7', NEW_KEY])
  })

  it('flags a vehicle of another owner and offers no new vehicle for a known plate', () => {
    const options = vehicleOptions(base, { customer: null, vehicle: null }, copy)
    expect(options).toEqual([expect.objectContaining({ key: 'v-1', note: 'Anderer Halter', href: '/vehicles/v-1' })])
  })

  it('AUT-3780: names the holder at the plate, before the vehicle model', () => {
    const match: BookingRequestMatch = { ...base, vehicle: { ...base.vehicle!, ownerName: 'Max Mustermann' } }
    const [option] = vehicleOptions(match, { customer: null, vehicle: null }, copy)
    expect(option.detail).toBe('Halter von W 1 AB: Max Mustermann · VW Golf')
  })

  it('offers a new vehicle only for an unknown plate', () => {
    const options = vehicleOptions({ ...base, vehicle: null, vehicleStatus: 'NEW' }, { customer: null, vehicle: null }, copy)
    expect(options.map((o) => o.key)).toEqual([NEW_KEY])
    expect(selectedKey({ kind: 'new' })).toBe(NEW_KEY)
    expect(selectedKey(null)).toBeNull()
  })
})

describe('accept options for companies (AUT-3687)', () => {
  it.each([
    ['with a contact person', { firstName: 'Karin', lastName: 'Leitner', companyName: 'Leitner Bau GmbH' }, 'Leitner Bau GmbH (Karin Leitner)'],
    // The API puts the company name into lastName when there is no contact person.
    ['without a contact person', { firstName: '', lastName: 'Taxi Blitz GmbH', companyName: 'Taxi Blitz GmbH' }, 'Taxi Blitz GmbH'],
    ['of a private customer', { firstName: 'Susi', lastName: 'Sorglos', companyName: null }, 'Susi Sorglos'],
  ])('labels a candidate %s', (_case, names, label) => {
    const match: BookingRequestMatch = { ...base, candidates: [{ ...susi, ...names }] }
    expect(customerOptions(match, { customer: null, vehicle: null }, copy, susiRequest)[0].label).toBe(label)
  })
})
