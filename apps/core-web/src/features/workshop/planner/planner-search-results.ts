import type { Customer, Vehicle, WorkshopSearchResponse } from '@/api/types'

export type PlannerSearchVehicle = Vehicle & { customer: Customer | null }

export type PlannerSearchCustomerGroup = {
  customer: Customer
  vehicles: PlannerSearchVehicle[]
}

export type PlannerSearchResults = {
  customers: PlannerSearchCustomerGroup[]
  vehicles: PlannerSearchVehicle[]
}

/** Folds customer hits (with their vehicles) and vehicle hits into one selectable list. */
export function buildPlannerSearchResults(
  response: WorkshopSearchResponse | undefined,
): PlannerSearchResults {
  const customers = (response?.data?.customers ?? []).map((customer) => {
    const { vehicles, ...rest } = customer
    const owner = rest as unknown as Customer
    return {
      customer: owner,
      vehicles: (vehicles ?? []).map(
        (vehicle) => ({ ...vehicle, customer: owner }) as PlannerSearchVehicle,
      ),
    }
  })
  const listed = new Set(customers.flatMap((group) => group.vehicles.map((v) => v.id)))
  const vehicles = (response?.data?.vehicles ?? []).filter(
    (vehicle) => !listed.has(vehicle.id),
  ) as unknown as PlannerSearchVehicle[]
  return { customers, vehicles }
}

/** A single customer hit with exactly one vehicle and no other hits preselects that vehicle. */
export function pickAutoSelectVehicle(
  results: PlannerSearchResults,
): PlannerSearchVehicle | null {
  if (results.vehicles.length > 0 || results.customers.length !== 1) return null
  const [only] = results.customers
  return only.vehicles.length === 1 ? only.vehicles[0] : null
}

export function isPlannerSearchEmpty(results: PlannerSearchResults): boolean {
  return results.customers.length === 0 && results.vehicles.length === 0
}
