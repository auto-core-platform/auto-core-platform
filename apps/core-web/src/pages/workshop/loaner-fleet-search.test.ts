import { describe, expect, it } from 'vitest'
import type { FleetRow } from './loaner-fleet-rows'
import { filterFleetRows, sortFleetRows } from './loaner-fleet-search'

const row = (id: string, fields: string[], sort: Partial<FleetRow> = {}) =>
  ({ id, searchFields: fields, displayName: id, vehicleLabel: id, statusLabel: id, dailyRateCents: null, returnDueAt: null, ...sort }) as FleetRow

const rows = [
  row('a', ['Ersatz 1', 'VW', 'Polo', 'VW Polo', 'W-ERS1UA', '']),
  row('b', ['Ersatz 2', 'VW', 'Golf', 'VW Golf', 'W-ERS2UA', 'Moser Müller']),
  row('c', ['Ersatz 3', 'Renault', 'Captur', 'Renault Captur', 'W-ERS3UA', '']),
]
const found = (search: string) => filterFleetRows(rows, search).map(({ id }) => id)

describe('filterFleetRows', () => {
  it.each([
    ['W-ERS1UA', ['a']],
    ['wers1ua', ['a']],
    ['w ers 1ua', ['a']],
    ['Polo', ['a']],
    ['Moser', ['b']],
    ['muller', ['b']],
    ['Mueller', ['b']],
    ['Captur', ['c']],
    ['vw golf', ['b']],
    ['Captru', ['c']],
    ['Mosr', ['b']],
    ['W-ERS1UE', ['a']],
    ['Passat', []],
    ['xy', []],
  ])('%s finds %j', (search, ids) => expect(found(search)).toEqual(ids))

  it('keeps every row without a search text', () => {
    expect(filterFleetRows(rows, undefined)).toBe(rows)
    expect(filterFleetRows(rows, ' - ')).toBe(rows)
  })
})

describe('sortFleetRows', () => {
  const list = [
    row('Zoe', [], { dailyRateCents: 900, returnDueAt: 3 }),
    row('anna', [], { dailyRateCents: null, returnDueAt: null }),
    row('Bert', [], { dailyRateCents: 10000, returnDueAt: 1 }),
  ]
  const order = (field: string | undefined, direction?: 'asc' | 'desc') => sortFleetRows(list, field, direction).map(({ id }) => id)

  it.each(['displayName', 'vehicleLabel', 'status'])('orders %s by text in both directions', (field) => {
    expect(order(field)).toEqual(['anna', 'Bert', 'Zoe'])
    expect(order(field, 'desc')).toEqual(['Zoe', 'Bert', 'anna'])
  })

  it('orders the daily rate as a number and keeps rows without one last', () => {
    expect(order('dailyRate', 'asc')).toEqual(['Zoe', 'Bert', 'anna'])
    expect(order('dailyRate', 'desc')).toEqual(['Bert', 'Zoe', 'anna'])
  })

  it('orders the return date and keeps vehicles that are in the yard last', () => {
    expect(order('returnDue', 'asc')).toEqual(['Bert', 'Zoe', 'anna'])
    expect(order('returnDue', 'desc')).toEqual(['Zoe', 'Bert', 'anna'])
  })

  it('keeps the given order without a sort or for an unknown column', () => {
    expect(order(undefined)).toEqual(['Zoe', 'anna', 'Bert'])
    expect(order('customerName')).toEqual(['Zoe', 'anna', 'Bert'])
  })
})
