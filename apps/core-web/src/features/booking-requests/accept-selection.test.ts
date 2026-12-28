import { describe, expect, it } from 'vitest'

import type { BookingRequestMatch } from '@/api/online-booking'
import { buildAcceptPayload, initialSelection, isSelectionComplete, offersPhoneSave } from './accept-selection'

const customer = { id: 'c-1', firstName: 'Max', lastName: 'Mustermann', companyName: null, email: null, phone: null, blockLevel: 'NONE' }
const vehicle = { id: 'v-1', plate: 'W 1 AB', label: null, customerId: 'c-1', ownerName: null }

function match(overrides: Partial<BookingRequestMatch>): BookingRequestMatch {
  return { customerStatus: 'NEW', customer: null, candidates: [], vehicleStatus: 'NEW', vehicle: null, ...overrides }
}

describe('accept selection (AUT-1881)', () => {
  it('preselects an exact customer and a known vehicle and sends their ids', () => {
    const selection = initialSelection(match({ customerStatus: 'MATCHED', customer, vehicleStatus: 'KNOWN', vehicle }))
    expect(isSelectionComplete(selection)).toBe(true)
    expect(buildAcceptPayload(selection)).toEqual({ customerId: 'c-1', vehicleId: 'v-1' })
  })

  it('creates a new customer only with the explicit flag and no vehicle id', () => {
    const selection = initialSelection(match({}))
    expect(buildAcceptPayload(selection)).toEqual({ createCustomer: true })
  })

  it('marks a new customer as company only when chosen', () => {
    const selection = initialSelection(match({}))
    expect(buildAcceptPayload({ ...selection, company: true })).toEqual({ createCustomer: true, newCustomerCompany: true })
    expect(buildAcceptPayload({ ...initialSelection(match({ customerStatus: 'MATCHED', customer })), company: true })).toEqual({ customerId: 'c-1' })
  })

  it('leaves candidates and a foreign-owner vehicle undecided', () => {
    const selection = initialSelection(
      match({ customerStatus: 'CANDIDATES', candidates: [customer], vehicleStatus: 'OTHER_OWNER', vehicle }),
    )
    expect(selection).toEqual({ customer: null, vehicle: null })
    expect(isSelectionComplete(selection)).toBe(false)
    expect(buildAcceptPayload(selection)).toEqual({})
  })
})

describe('save the new number (AUT-3778)', () => {
  const stored = { ...customer, phone: '0664 1234567' }
  const matched = match({ customerStatus: 'MATCHED', customer: stored })
  const selection = initialSelection(matched)

  it('is offered only for an existing customer who does not have the requested number', () => {
    expect(offersPhoneSave('+43 699 11122233', matched, selection)).toBe(true)
    expect(offersPhoneSave('+43 664 1234567', matched, selection)).toBe(false)
    expect(offersPhoneSave(null, matched, selection)).toBe(false)
    expect(offersPhoneSave('+43 699 11122233', match({}), initialSelection(match({})))).toBe(false)
    // A searched customer's number is unknown here; the server writes only a differing one.
    expect(offersPhoneSave('+43 699 11122233', matched, { ...selection, customer: { kind: 'existing', id: 'c-9', name: 'Other' } })).toBe(true)
  })

  it('sends the flag only when offered and ticked', () => {
    expect(buildAcceptPayload(selection, true)).not.toHaveProperty('savePhoneToCustomer')
    expect(buildAcceptPayload({ ...selection, savePhone: true }, true)).toMatchObject({ savePhoneToCustomer: true })
    expect(buildAcceptPayload({ ...selection, savePhone: true }, false)).not.toHaveProperty('savePhoneToCustomer')
  })
})
