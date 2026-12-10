import { fetchWithAuth } from './client'
import { normalizePlate } from '@/components/vehicles/vehicle-plate'

export type PlateConflict = {
  id: string
  make: string
  model: string
  plate: string
  customerName: string | null
}

type PlateSearchRow = {
  id: string
  make: string
  model: string
  plate?: string | null
  customer?: { type?: string; first_name?: string; last_name?: string; company_name?: string } | null
}

function customerNameOf(customer: PlateSearchRow['customer']): string | null {
  if (!customer) return null
  const name = customer.type === 'COMPANY'
    ? customer.company_name
    : [customer.first_name, customer.last_name].filter(Boolean).join(' ')
  return name?.trim() || null
}

/**
 * Another vehicle of the tenant that carries the same normalized plate. Advisory only: plates change hands,
 * so a hit never blocks. A failed lookup returns null so a network hiccup cannot stop a save.
 */
export async function findPlateConflict(plate: string, excludeVehicleId?: string): Promise<PlateConflict | null> {
  const key = normalizePlate(plate)
  if (!key) return null
  try {
    const response = await fetchWithAuth(`/api/vehicles?search=${encodeURIComponent(key)}&page=1&pageSize=50`)
    if (!response.ok) return null
    const body = (await response.json()) as { data?: PlateSearchRow[] }
    const hit = (body.data ?? []).find((row) => row.id !== excludeVehicleId && normalizePlate(row.plate) === key)
    if (!hit) return null
    return { id: hit.id, make: hit.make, model: hit.model, plate: hit.plate ?? plate, customerName: customerNameOf(hit.customer) }
  } catch {
    return null
  }
}
