import type { InventoryItemDetail } from '@/api/inventory'
import type { SuccessorRef } from './item-numbers'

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
    ean: item.ean ?? '',
    oemNumbers: item.oem_numbers ?? [],
    oemDraft: '',
    successor: item.superseded_by ? { id: item.superseded_by.id, sku: item.superseded_by.sku } : null,
  }
}

/**
 * Moves the typed values onto newer stored ones: untouched fields take the current value, typed ones stay.
 * `overwrites` lists the typed fields that someone else changed to something different.
 */
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function rebaseEditItemValues(base: EditItemValues, typed: EditItemValues, current: EditItemValues) {
  const fields = Object.keys(base) as EditItemField[]
  const untouched = fields.filter((field) => same(typed[field], base[field]))
  const values: EditItemValues = { ...typed, ...Object.fromEntries(untouched.map((field) => [field, current[field]])) }
  const overwrites = fields.filter((field) => !same(current[field], base[field]) && !same(current[field], values[field]))
  return { values, overwrites }
}
