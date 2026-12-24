import { can, type Access } from '@/access/access'

import { readCategoryRate } from './category-rate'

/** AUT-4413: internal cost rates are only shown to, and sent by, members who may see costs. */
export function canSeeCostRates(access: Access): boolean {
  return can(access, 'vehicle_stock.cost.read')
}

type CostRatePart = { default_internal_cost_rate?: number | null }

/** Request part of a category's cost rate field; undefined while the text is unreadable. */
function categoryCostRatePayload(
  text: string,
  visible: boolean,
  storedRate: number | null,
): CostRatePart | undefined {
  if (!visible) return {}
  const rate = readCategoryRate(text)
  if (rate === undefined) return undefined
  return rate === null && storedRate === null ? {} : { default_internal_cost_rate: rate }
}

type CategoryRates =
  | { ok: true; rate: number | null; cost: CostRatePart }
  | { ok: false; invalid: 'rate' | 'cost-rate' }

/** Both rate fields of a category form; `invalid` names the first unreadable one. */
export function readCategoryRates(
  form: { default_hourly_rate: string; default_internal_cost_rate: string },
  costVisible: boolean,
  storedCostRate: number | null,
): CategoryRates {
  const rate = readCategoryRate(form.default_hourly_rate)
  if (rate === undefined) return { ok: false, invalid: 'rate' }
  const cost = categoryCostRatePayload(form.default_internal_cost_rate, costVisible, storedCostRate)
  return cost ? { ok: true, rate, cost } : { ok: false, invalid: 'cost-rate' }
}
