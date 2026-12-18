import type { Customer, Vehicle, WorkshopSearchResponse } from '@/api/types'
import { getCustomerListRowLabel } from '@/features/actions/customer-row-actions'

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

/** The results without the chosen vehicle (it is shown in the selected-vehicle card); a customer left without hits drops out. */
function withoutSelectedVehicle(
  results: PlannerSearchResults,
  selectedId: string | undefined,
): PlannerSearchResults {
  if (!selectedId) return results
  return {
    customers: results.customers
      .map((group) => ({ ...group, vehicles: group.vehicles.filter((vehicle) => vehicle.id !== selectedId) }))
      .filter((group, index) => group.vehicles.length > 0 || results.customers[index].vehicles.every((v) => v.id !== selectedId)),
    vehicles: results.vehicles.filter((vehicle) => vehicle.id !== selectedId),
  }
}

/** The list to render: without the chosen vehicle, or `null` when the chosen vehicle was the only hit. */
export function plannerListedResults(
  results: PlannerSearchResults,
  selected: PlannerSearchVehicle | null,
): PlannerSearchResults | null {
  if (!selected) return results
  const rest = withoutSelectedVehicle(results, selected.id)
  return isPlannerSearchEmpty(rest) ? null : rest
}

/** Customer list rule (company before person), then company name of a typeless hit, phone, e-mail, `fallback`; never empty. */
export function plannerCustomerDisplayName(customer: Customer, fallback: string): string {
  return (
    getCustomerListRowLabel(customer).trim() ||
    customer.company_name?.trim() ||
    customer.phone?.trim() ||
    customer.email?.trim() ||
    fallback
  )
}
