import { can, type Access } from '@/access/access'

import { readCategoryRate } from './category-rate'

/** AUT-4413: internal cost rates are only shown to, and sent by, members who may see costs. */
export function canSeeCostRates(access: Access): boolean {
  return can(access, 'vehicle_stock.cost.read')
}

/** Request part of a category's cost rate field; undefined while the text is unreadable. */
export function categoryCostRatePayload(
  text: string,
  visible: boolean,
  storedRate: number | null,
): { default_internal_cost_rate?: number | null } | undefined {
  if (!visible) return {}
  const rate = readCategoryRate(text)
  if (rate === undefined) return undefined
  return rate === null && storedRate === null ? {} : { default_internal_cost_rate: rate }
}
