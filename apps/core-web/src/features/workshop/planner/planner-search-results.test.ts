import { describe, expect, it } from 'vitest'
import type { WorkshopSearchResponse } from '@/api/types'
import {
  buildPlannerSearchResults,
  isPlannerSearchEmpty,
  pickAutoSelectVehicle,
} from './planner-search-results'

const customer = { id: 'c1', first_name: 'Max', last_name: 'Mustermann', phone: '+43 664 1234567' }
const golf = { id: 'v1', make: 'VW', model: 'Golf', plate: 'W-12345AB' }
const polo = { id: 'v2', make: 'VW', model: 'Polo', plate: 'W-99999' }

function response(customers: unknown[], vehicles: unknown[] = []) {
  return { data: { customers, vehicles }, meta: {} } as unknown as WorkshopSearchResponse
}

describe('planner search results', () => {
  it('attaches the customer to each of their vehicles', () => {
    const results = buildPlannerSearchResults(response([{ ...customer, vehicles: [golf] }]))
    expect(results.customers[0].vehicles[0].customer?.id).toBe('c1')
    expect(results.vehicles).toEqual([])
  })

  it('does not repeat a vehicle already listed under its customer', () => {
    const results = buildPlannerSearchResults(
      response([{ ...customer, vehicles: [golf] }], [{ ...golf, customer }, { ...polo, customer }]),
    )
    expect(results.vehicles.map((v) => v.id)).toEqual(['v2'])
  })

  it('lists a vehicle once even when it repeats within and across customers and the flat list', () => {
    const other = { ...customer, id: 'c2' }
    const results = buildPlannerSearchResults(
      response([{ ...customer, vehicles: [golf, golf] }, { ...other, vehicles: [golf] }], [{ ...polo, customer }, { ...polo, customer }]),
    )
    expect(results.customers.map((group) => group.vehicles.map((v) => v.id))).toEqual([['v1'], []])
    expect(results.vehicles.map((v) => v.id)).toEqual(['v2'])
  })

  it('preselects the only vehicle of a single customer hit', () => {
    const single = buildPlannerSearchResults(response([{ ...customer, vehicles: [golf] }]))
    expect(pickAutoSelectVehicle(single)?.id).toBe('v1')
    const two = buildPlannerSearchResults(response([{ ...customer, vehicles: [golf, polo] }]))
    expect(pickAutoSelectVehicle(two)).toBeNull()
  })

  it('reports an empty result', () => {
    expect(isPlannerSearchEmpty(buildPlannerSearchResults(response([])))).toBe(true)
    expect(isPlannerSearchEmpty(buildPlannerSearchResults(undefined))).toBe(true)
  })
})
