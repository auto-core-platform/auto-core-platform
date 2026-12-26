import type { InventoryItemDetail } from '@/api/inventory'

/** The fields of the edit dialog, as typed. */
export type EditItemValues = {
  sku: string
  name: string
  brandId: number | undefined
  unit: string
  cost: string
  retail: string
  revenueGroupId: number | null
  /** AUT-644: exchange part with its net core charge as typed, and starter battery. */
  exchangePart: boolean
  coreCharge: string
  starterBattery: boolean
}

export type EditItemField = keyof EditItemValues

export function editItemValues(item: InventoryItemDetail): EditItemValues {
  return {
    sku: item.sku,
    name: item.name,
    brandId: item.brand_id ?? undefined,
    unit: item.unit,
    cost: String(item.cost_price),
    retail: String(item.price),
    revenueGroupId: item.revenue_group_id ?? null,
    exchangePart: item.is_exchange_part === true,
    coreCharge: item.core_charge_net == null ? '' : String(item.core_charge_net),
    starterBattery: item.is_starter_battery === true,
  }
}

/**
 * Moves the typed values onto newer stored ones: untouched fields take the current value, typed ones stay.
 * `overwrites` lists the typed fields that someone else changed to something different.
 */
export function rebaseEditItemValues(base: EditItemValues, typed: EditItemValues, current: EditItemValues) {
  const fields = Object.keys(base) as EditItemField[]
  const untouched = fields.filter((field) => typed[field] === base[field])
  const values: EditItemValues = { ...typed, ...Object.fromEntries(untouched.map((field) => [field, current[field]])) }
  const overwrites = fields.filter((field) => current[field] !== base[field] && current[field] !== values[field])
  return { values, overwrites }
}
