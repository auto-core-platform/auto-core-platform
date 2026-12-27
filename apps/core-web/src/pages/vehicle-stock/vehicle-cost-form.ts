import type { CreateVehicleCostInput, VehicleCostCategory, VehicleLedgerEntry } from '@/api/vehicle-stock'

export const VEHICLE_COST_CATEGORIES: VehicleCostCategory[] = ['PAINT', 'TRANSPORT', 'INSPECTION', 'REPAIR', 'OTHER']

export type VehicleCostFormValues = {
  kind: 'COST' | 'CREDIT'
  amount: string
  category: VehicleCostCategory
  supplier: string
  documentReference: string
  postingDate: string
  notes: string
}

/** Net amount typed with "," or "."; null unless it is a positive EUR amount with at most two decimals. */
export function parseNetAmount(text: string): number | null {
  const normalized = text.trim().replace(',', '.')
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(normalized)) return null
  const amount = Number(normalized)
  return amount > 0 ? amount : null
}

export function toCostInput(values: VehicleCostFormValues): CreateVehicleCostInput | null {
  const amount = parseNetAmount(values.amount)
  if (amount === null) return null
  const optional = (text: string) => text.trim() || undefined
  return {
    kind: values.kind === 'CREDIT' ? 'CREDIT' : undefined,
    amount,
    category: values.category,
    supplier: optional(values.supplier),
    documentReference: optional(values.documentReference),
    postingDate: values.postingDate || undefined,
    notes: optional(values.notes),
  }
}

/** True for a booked external cost that no later entry has cancelled yet. */
export function isReversibleCost(entry: VehicleLedgerEntry, entries: VehicleLedgerEntry[]): boolean {
  return (
    entry.entry_type === 'ADJUSTMENT' &&
    !!entry.cost_category &&
    !entry.reversal_of_id &&
    !entries.some((other) => other.reversal_of_id === entry.id)
  )
}
