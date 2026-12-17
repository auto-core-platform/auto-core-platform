import { describe, expect, it } from 'vitest'
import type { WorkshopSearchResponse } from '@/api/types'
import {
  buildPlannerSearchResults,
  isPlannerSearchEmpty,
  plannerListedResults,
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

  it('hides the chosen vehicle from the list and drops a customer whose only hit it was', () => {
    const results = buildPlannerSearchResults(
      response([{ ...customer, vehicles: [golf, polo] }, { ...customer, id: 'c2', vehicles: [{ id: 'v3', plate: 'W-3' }] }], [{ id: 'v4', plate: 'W-4', customer }]),
    )
    const rest = plannerListedResults(results, { ...golf, customer } as never)!
    expect(rest.customers.map((g) => g.vehicles.map((v) => v.id))).toEqual([['v2'], ['v3']])
    const lone = plannerListedResults(results, { id: 'v3', plate: 'W-3' } as never)!
    expect(lone.customers.map((g) => g.customer.id)).toEqual(['c1'])
    expect(plannerListedResults(results, { id: 'v4' } as never)!.vehicles).toEqual([])
    expect(plannerListedResults(results, null)).toBe(results)
    expect(plannerListedResults(buildPlannerSearchResults(response([{ ...customer, vehicles: [golf] }])), { ...golf, customer } as never)).toBeNull()
  })
})
