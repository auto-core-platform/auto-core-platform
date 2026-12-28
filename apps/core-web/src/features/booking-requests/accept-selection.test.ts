import { describe, expect, it } from 'vitest'

import type { BookingRequestMatch } from '@/api/online-booking'
import { buildAcceptPayload, initialSelection, isSelectionComplete, offersPhoneSave } from './accept-selection'

const customer = { id: 'c-1', firstName: 'Max', lastName: 'Mustermann', companyName: null, email: null, phone: null, blockLevel: 'NONE' }
const vehicle = { id: 'v-1', plate: 'W 1 AB', label: null, customerId: 'c-1', ownerName: null }
const requester = { customerName: 'Max Mustermann', email: 'max@example.at' }

function match(overrides: Partial<BookingRequestMatch>): BookingRequestMatch {
  return { customerStatus: 'NEW', customer: null, candidates: [], vehicleStatus: 'NEW', vehicle: null, ...overrides }
}

describe('accept selection (AUT-1881)', () => {
  it('preselects an exact customer and a known vehicle and sends their ids', () => {
    const selection = initialSelection(match({ customerStatus: 'MATCHED', customer, vehicleStatus: 'KNOWN', vehicle }), requester)
    expect(isSelectionComplete(selection)).toBe(true)
    expect(buildAcceptPayload(selection, match({}))).toEqual({ customerId: 'c-1', vehicleId: 'v-1' })
  })

  it('leaves the matching to the server when the preview found nobody', () => {
    const selection = initialSelection(match({}), requester)
    expect(selection.customer).toEqual({ kind: 'new' })
    expect(buildAcceptPayload(selection, match({}))).toEqual({})
  })

  it.each([
    ['an e-mail match', match({ customerStatus: 'MATCHED', customer })],
    ['candidates', match({ customerStatus: 'CANDIDATES', candidates: [customer] })],
  ])('sends createCustomer when "new" is chosen next to %s', (_case, preview) => {
    expect(buildAcceptPayload({ customer: { kind: 'new' }, vehicle: null }, preview)).toEqual({ createCustomer: true })
  })

  it('marks a new customer as company only when chosen', () => {
    const selection = initialSelection(match({}), requester)
    expect(buildAcceptPayload({ ...selection, company: true }, match({}))).toEqual({ newCustomerCompany: true })
    expect(buildAcceptPayload({ ...initialSelection(match({ customerStatus: 'MATCHED', customer }), requester), company: true }, match({ customerStatus: 'MATCHED', customer }))).toEqual({ customerId: 'c-1' })
  })

  it('leaves candidates and a foreign-owner vehicle undecided', () => {
    const selection = initialSelection(
      match({ customerStatus: 'CANDIDATES', candidates: [customer], vehicleStatus: 'OTHER_OWNER', vehicle }),
      requester,
    )
    expect(selection).toEqual({ customer: null, vehicle: null })
    expect(isSelectionComplete(selection)).toBe(false)
    expect(buildAcceptPayload(selection, match({}))).toEqual({})
  })
})

describe('save the new number (AUT-3778)', () => {
  const stored = { ...customer, phone: '0664 1234567' }
  const matched = match({ customerStatus: 'MATCHED', customer: stored })
  const selection = initialSelection(matched, requester)

  it('is offered only for an existing customer who does not have the requested number', () => {
    expect(offersPhoneSave('+43 699 11122233', matched, selection)).toBe(true)
    expect(offersPhoneSave('+43 664 1234567', matched, selection)).toBe(false)
    expect(offersPhoneSave(null, matched, selection)).toBe(false)
    expect(offersPhoneSave('+43 699 11122233', match({}), initialSelection(match({}), requester))).toBe(false)
    // A searched customer's number is unknown here; the server writes only a differing one.
    expect(offersPhoneSave('+43 699 11122233', matched, { ...selection, customer: { kind: 'existing', id: 'c-9', name: 'Other' } })).toBe(true)
  })

  it('sends the flag only when offered and ticked', () => {
    expect(buildAcceptPayload(selection, matched, true)).not.toHaveProperty('savePhoneToCustomer')
    expect(buildAcceptPayload({ ...selection, savePhone: true }, matched, true)).toMatchObject({ savePhoneToCustomer: true })
    expect(buildAcceptPayload({ ...selection, savePhone: true }, matched, false)).not.toHaveProperty('savePhoneToCustomer')
  })
})

describe('another person on a known e-mail (AUT-3779)', () => {
  const max = { ...customer, email: 'max@example.at' }
  const petra = { customerName: 'Petra Mustermann', email: 'max@example.at' }
  const known = match({ customerStatus: 'MATCHED', customer: max, vehicleStatus: 'KNOWN', vehicle })

  it('preselects neither the customer nor their vehicle', () => {
    expect(initialSelection(known, petra)).toEqual({ customer: null, vehicle: null })
  })

  it('keeps an ownerless vehicle preselected', () => {
    const ownerless = match({ ...known, vehicle: { ...vehicle, customerId: null } })
    expect(initialSelection(ownerless, petra).vehicle).toEqual({ kind: 'existing', id: 'v-1', label: 'W 1 AB' })
  })

  it('treats the company name as the same person', () => {
    const company = match({ ...known, customer: { ...max, firstName: '', lastName: 'Bau GmbH', companyName: 'Bau GmbH' } })
    expect(initialSelection(company, { ...petra, customerName: 'bau gmbh' }).customer).toMatchObject({ id: 'c-1' })
  })
})
