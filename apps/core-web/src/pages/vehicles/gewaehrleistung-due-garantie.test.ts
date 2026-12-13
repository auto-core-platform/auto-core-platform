import { describe, expect, it } from 'vitest'
import type { VehicleGewaehrleistungDueRow } from '@/api/vehicle-stock'
import { filterAndSortRows, garantieEndsOn, mapDueRow } from './gewaehrleistung-due-rows'

describe('garantieEndsOn', () => {
  it.each<[string | null, number | null, string]>([
    ['2026-01-15', 12, '2027-01-15'],
    ['2026-08-31', 6, '2027-02-28'],
    ['2026-11-10', 3, '2027-02-10'],
    ['2026-01-31T00:00:00.000Z', 1, '2026-02-28'],
    [null, 12, ''],
    ['2026-01-15', null, ''],
    ['2026-01-15', 0, ''],
  ])('handover %s + %i months ends %s', (handedOver, months, expected) => {
    expect(garantieEndsOn(handedOver, months)).toBe(expected)
  })

})

describe('garantie sorting', () => {
  const base = {
    id: 'a',
    sale_number: 'V-1',
    vehicle_id: 'v',
    customer_id: 'c',
    vehicle: { id: 'v', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'W-1', vin: null },
    customer: { id: 'c', first_name: 'A', last_name: 'B', company_name: null, email: null, phone: null },
    handed_over_at: '2026-01-15T00:00:00.000Z',
    gewaehrleistung_ends_on: '2026-12-20T00:00:00.000Z',
    presumption_ends_on: null,
    gewaehrleistung_rule_version: null,
    phone_consent_allowed: true,
    follow_up: null,
    work_order: null,
  } as unknown as VehicleGewaehrleistungDueRow
  const rows = [
    mapDueRow({ ...base, id: 'none', garantie_months: null }, '—', 'n/a'),
    mapDueRow({ ...base, id: 'late', garantie_months: 24 }, '—', 'n/a'),
    mapDueRow({ ...base, id: 'months', handed_over_at: null, garantie_months: 6 }, '—', 'n/a'),
    mapDueRow({ ...base, id: 'early', garantie_months: 6 }, '—', 'n/a'),
  ]

  it.each([
    ['asc', ['early', 'late', 'months', 'none']],
    ['desc', ['none', 'months', 'late', 'early']],
  ] as const)('sorts %s by the guarantee column', (direction, expected) => {
    expect(filterAndSortRows(rows, undefined, 'garantieSortKey', direction).map((row) => row.id)).toEqual(expected)
  })
})
