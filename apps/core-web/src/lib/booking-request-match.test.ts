import { describe, expect, it } from 'vitest'

import type { BookingRequestItem } from '@/api/online-booking'
import { filterBookingRequests, matchesBookingRequest } from './booking-request-match'

const base: BookingRequestItem = {
  id: 'r1',
  customerName: 'Anna Alpin',
  email: 'Anna@Alpin.at',
  plate: 'IL-4WD1',
  phone: '+43 664 1234567',
  vehicleLabel: 'Subaru Forester',
  message: null,
  appointmentTypeName: 'Service',
  bayName: null,
  slotStartAt: '2026-12-10T09:00:00.000Z',
  slotEndAt: '2026-12-10T10:00:00.000Z',
  workMinutes: 60,
  holdExpiresAt: '2026-12-09T09:00:00.000Z',
  customerStatus: 'NEW',
  vehicleStatus: 'NEW',
  openOrder: null, plateHolderName: null,
}

describe('matchesBookingRequest', () => {
  it('matches on email case-insensitively, plate without separators and phone digits', () => {
    expect(matchesBookingRequest(base, { email: ' anna@alpin.at ' })).toBe(true)
    expect(matchesBookingRequest(base, { plate: 'il 4wd1' })).toBe(true)
    expect(matchesBookingRequest(base, { phone: '0043664 1234567' })).toBe(false)
    expect(matchesBookingRequest(base, { phone: '+43 (664) 123 45 67' })).toBe(true)
  })

  it('matches any number of the customer (AUT-4905)', () => {
    expect(matchesBookingRequest(base, { phones: ['0316 555123', '+43 664 1234567'] })).toBe(true)
    expect(matchesBookingRequest(base, { phones: ['0316 555123'] })).toBe(false)
    expect(matchesBookingRequest({ ...base, phone: null }, { phones: ['0316 555123'] })).toBe(false)
  })

  it('does not match other records, empty or too short values', () => {
    expect(matchesBookingRequest(base, { email: 'other@alpin.at', plate: 'W 1 A', phone: '12345' })).toBe(false)
    expect(matchesBookingRequest(base, { email: null, plate: '', phone: null })).toBe(false)
    expect(matchesBookingRequest({ ...base, phone: '12345' }, { phone: '12345' })).toBe(false)
  })
})

describe('filterBookingRequests', () => {
  const other = { ...base, id: 'r2', customerName: 'Moser Max', email: 'max@moser.at', plate: 'W 123 AB', phone: null, vehicleLabel: null }

  it('returns everything for a blank query', () => {
    expect(filterBookingRequests([base, other], '  ')).toEqual([base, other])
  })

  it('finds by name, email, normalized plate and phone digits', () => {
    expect(filterBookingRequests([base, other], 'alpin anna')).toEqual([base])
    expect(filterBookingRequests([base, other], 'max@moser')).toEqual([other])
    expect(filterBookingRequests([base, other], 'il4wd1')).toEqual([base])
    expect(filterBookingRequests([base, other], 'w123ab')).toEqual([other])
    expect(filterBookingRequests([base, other], '+43 664 1234567')).toEqual([base])
    expect(filterBookingRequests([base, other], 'forester')).toEqual([base])
  })

  it('returns nothing when no word matches', () => {
    expect(filterBookingRequests([base, other], 'zzz')).toEqual([])
  })
})
