import type { InventoryItemDetail } from '@/api/inventory'
import type { SuccessorRef } from './item-numbers'
import { formatQuantityInput } from '@/lib/format'
import { storedUnitPriceText } from '@/lib/unit-price'

/** The fields of the edit dialog, as typed. */
export type EditItemValues = {
  sku: string
  name: string
  brandId: number | undefined
  unit: string
  cost: string
  retail: string
  revenueGroupId: number | null
  ean: string
  oemNumbers: string[]
  oemDraft: string
  successor: SuccessorRef | null
  /** AUT-644: exchange part with its net core charge as typed, and starter battery. */
  exchangePart: boolean
  coreCharge: string
  starterBattery: boolean
  /** AUT-3142: minimum stock and refill quantity at the active site, as typed. */
  minStock: string
  refillTo: string
}

export type EditItemField = keyof EditItemValues

export function editItemValues(item: InventoryItemDetail): EditItemValues {
  return {
    sku: item.sku,
    name: item.name,
    brandId: item.brand_id ?? undefined,
    unit: item.unit,
    cost: storedUnitPriceText(item.cost_price),
    retail: String(item.price),
    revenueGroupId: item.revenue_group_id ?? null,
    ean: item.ean ?? '',
    oemNumbers: item.oem_numbers ?? [],
    oemDraft: '',
    successor: item.superseded_by ? { id: item.superseded_by.id, sku: item.superseded_by.sku } : null,
    exchangePart: item.is_exchange_part === true,
    coreCharge: item.core_charge_net == null ? '' : String(item.core_charge_net),
    starterBattery: item.is_starter_battery === true,
    minStock: item.min_stock == null ? '' : formatQuantityInput(item.min_stock),
    refillTo: item.refill_to == null ? '' : formatQuantityInput(item.refill_to),
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Moves the typed values onto newer stored ones: untouched fields take the current value, typed ones stay.
 * `overwrites` lists the typed fields that someone else changed to something different.
 */
export function rebaseEditItemValues(base: EditItemValues, typed: EditItemValues, current: EditItemValues) {
  const fields = Object.keys(base) as EditItemField[]
  const untouched = fields.filter((field) => same(typed[field], base[field]))
  const values: EditItemValues = { ...typed, ...Object.fromEntries(untouched.map((field) => [field, current[field]])) }
  const overwrites = fields.filter((field) => !same(current[field], base[field]) && !same(current[field], values[field]))
  return { values, overwrites }
}
