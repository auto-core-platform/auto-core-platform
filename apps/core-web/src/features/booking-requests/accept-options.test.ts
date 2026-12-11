import { describe, expect, it } from 'vitest'

import type { BookingRequestMatch } from '@/api/online-booking'
import { customerOptions, NEW_KEY, selectedKey, vehicleOptions } from './accept-options'

const copy = { blocked: 'Gesperrt', ownerOther: 'Anderer Halter', createNew: 'Neu anlegen' }
const susi = { id: 'c-2', firstName: 'Susi', lastName: 'Sorglos', email: 's@x.at', phone: null, blockLevel: 'ALL' }
const base: BookingRequestMatch = {
  customerStatus: 'CANDIDATES',
  customer: null,
  candidates: [susi],
  vehicleStatus: 'OTHER_OWNER',
  vehicle: { id: 'v-1', plate: 'W 1 AB', label: 'VW Golf', customerId: 'c-9' },
}

describe('accept options (AUT-1881)', () => {
  it('lists candidates with links, flags blocked ones and always offers an explicit new customer', () => {
    const options = customerOptions(base, { customer: null, vehicle: null }, copy)
    expect(options.map((o) => o.key)).toEqual(['c-2', NEW_KEY])
    expect(options[0]).toMatchObject({ note: 'Gesperrt', href: '/customers/c-2' })
  })

  it('does not offer a new customer next to an exact match', () => {
    const matched: BookingRequestMatch = { ...base, customerStatus: 'MATCHED', customer: susi, candidates: [] }
    expect(customerOptions(matched, { customer: null, vehicle: null }, copy).map((o) => o.key)).toEqual(['c-2'])
  })

  it('adds a searched customer once and keeps it selectable', () => {
    const options = customerOptions(
      base,
      { customer: { kind: 'existing', id: 'c-7', name: 'Max Mustermann' }, vehicle: null },
      copy,
    )
    expect(options.map((o) => o.key)).toEqual(['c-2', 'c-7', NEW_KEY])
  })

  it('flags a vehicle of another owner and offers no new vehicle for a known plate', () => {
    const options = vehicleOptions(base, { customer: null, vehicle: null }, copy)
    expect(options).toEqual([expect.objectContaining({ key: 'v-1', note: 'Anderer Halter', href: '/vehicles/v-1' })])
  })

  it('offers a new vehicle only for an unknown plate', () => {
    const options = vehicleOptions({ ...base, vehicle: null, vehicleStatus: 'NEW' }, { customer: null, vehicle: null }, copy)
    expect(options.map((o) => o.key)).toEqual([NEW_KEY])
    expect(selectedKey({ kind: 'new' })).toBe(NEW_KEY)
    expect(selectedKey(null)).toBeNull()
  })
})
